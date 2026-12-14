import { test, expect, type Page } from "@playwright/test";
import { disablePreview, installTauriMock } from "./tauri-mock";

/**
 * v0.64.1 系统剪贴板互操作回归（前端 dev server + Tauri IPC 桩）：
 * 应用内剪贴板与系统剪贴板是两份数据，粘贴时「谁更新用谁」。
 *
 * 此前应用内剪贴板非空就完全不读系统剪贴板：在 R-Dir 里复制过一次之后，资源管理器
 * 里再复制/剪切的内容粘不进来，粘出来的一直是应用内上次记录的旧内容；系统剪贴板
 * 里没有文件时又是静默返回，用户只看到「按了没反应」。
 *
 * 桩内的 sysClipboard 充当系统剪贴板：用例改写它 = 模拟用户切到资源管理器复制/剪切。
 */

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
/** 「资源管理器里的一批文件」：只在桩的虚拟 FS 里，不经应用内复制进入剪贴板 */
const EXPLORER_DIR = "/mock/explorer";
const EXPLORER_FILE = `${EXPLORER_DIR}/report.txt`;

interface Mock {
  FS: Record<string, { name: string; dir?: boolean; size?: number }[]>;
  copyPlans: { paths: string[]; dest: string }[];
  movePlans: { paths: string[]; dest: string }[];
  sysClipboard: { paths: string[]; cut: boolean | null };
  clipboardClears: unknown[];
}

type MockWindow = Window & { __RDIR_E2E_MOCK__: Mock };
const mockOf = (page: Page) => page.evaluate(() => (window as unknown as MockWindow).__RDIR_E2E_MOCK__);

/** 模拟用户切到资源管理器复制（cut=false）/ 剪切（cut=true）了一批文件 */
async function explorerCopies(page: Page, paths: string[], cut = false) {
  await page.evaluate(
    ([p, c]) => {
      const m = (window as unknown as MockWindow).__RDIR_E2E_MOCK__;
      m.sysClipboard.paths = p;
      m.sysClipboard.cut = c;
    },
    [paths, cut] as const,
  );
}

/** 地址栏进入目录，并点一个条目把焦点交还列表（粘贴快捷键作用于活动窗格） */
async function enterDir(page: Page, dir: string, focusOn: string) {
  await page.keyboard.press(`${MOD}+KeyL`);
  await page.locator("#rdir-addr-input").fill(dir);
  await page.keyboard.press("Enter");
  const entry = page.locator(`[data-path="${focusOn}"]`).first();
  await expect(entry).toBeVisible();
  await entry.click();
}

test.beforeEach(async ({ page }) => {
  await disablePreview(page);
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  await page.evaluate((dir) => {
    (window as unknown as MockWindow).__RDIR_E2E_MOCK__.FS[dir] = [{ name: "report.txt", size: 10 }];
  }, EXPLORER_DIR);
});

test("应用内复制过 Notes.txt，资源管理器随后复制别的文件 → 粘贴的是资源管理器那份", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+KeyC`);
  await enterDir(page, `${HOME}/Documents`, `${HOME}/Documents/readme.md`);
  await explorerCopies(page, [EXPLORER_FILE]);
  await page.keyboard.press(`${MOD}+KeyV`);

  // 资源管理器那份被粘进来；应用内记录的 Notes.txt 没有被粘
  await expect(page.locator(`[data-path="${HOME}/Documents/report.txt"]`)).toBeVisible();
  await expect(page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`)).toHaveCount(0);
  const m = await mockOf(page);
  expect(m.copyPlans.at(-1)?.paths).toEqual([EXPLORER_FILE]);
  expect(m.copyPlans.at(-1)?.dest).toBe(`${HOME}/Documents`);
});

test("应用内剪切过 Notes.txt（置灰），资源管理器随后剪切别的文件 → 按移动粘贴并清空系统剪贴板", async ({ page }) => {
  const notes = page.locator(`[data-path="${HOME}/Notes.txt"]`);
  await notes.click();
  await page.keyboard.press(`${MOD}+KeyX`);
  await expect(notes).toHaveCSS("opacity", "0.5");

  await enterDir(page, `${HOME}/Documents`, `${HOME}/Documents/readme.md`);
  await explorerCopies(page, [EXPLORER_FILE], true);
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(page.locator(`[data-path="${HOME}/Documents/report.txt"]`)).toBeVisible();
  const m = await mockOf(page);
  expect(m.movePlans.at(-1)?.paths).toEqual([EXPLORER_FILE]);
  // 剪切只粘一次：源已移走，系统剪贴板随之清空（资源管理器语义）
  expect(m.clipboardClears).toHaveLength(1);
  expect(m.sysClipboard.paths).toEqual([]);
  // 源目录里的 report.txt 已被移走
  expect(m.FS[EXPLORER_DIR].map((f) => f.name)).toEqual([]);
});

test("应用内剪切 → 应用内粘贴：移动完成后同样清空系统剪贴板里的这批文件", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+KeyX`);
  await enterDir(page, `${HOME}/Documents`, `${HOME}/Documents/readme.md`);
  // 等复制/剪切后的系统剪贴板快照落地（写入 + 回读两轮 IPC）
  await expect
    .poll(async () => (await mockOf(page)).sysClipboard.paths)
    .toEqual([`${HOME}/Notes.txt`]);
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`)).toBeVisible();
  const m = await mockOf(page);
  expect(m.movePlans.at(-1)?.paths).toEqual([`${HOME}/Notes.txt`]);
  expect(m.clipboardClears).toHaveLength(1);
});

test("应用内复制之后系统剪贴板被文本覆盖（无文件列表）→ 仍粘贴应用内那份", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+KeyC`);
  await expect
    .poll(async () => (await mockOf(page)).sysClipboard.paths)
    .toEqual([`${HOME}/Notes.txt`]);
  await enterDir(page, `${HOME}/Documents`, `${HOME}/Documents/readme.md`);
  await explorerCopies(page, []);
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`)).toBeVisible();
  const m = await mockOf(page);
  expect(m.copyPlans.at(-1)?.paths).toEqual([`${HOME}/Notes.txt`]);
});

test("macOS 系统剪贴板不表达剪切（cut=null）：同一批文件仍按应用内的剪切语义移动", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+KeyX`);
  await enterDir(page, `${HOME}/Documents`, `${HOME}/Documents/readme.md`);
  await explorerCopies(page, [`${HOME}/Notes.txt`], false);
  // Finder 没有「剪切」：同一批路径但系统侧不带剪切标志
  await page.evaluate(() => {
    (window as unknown as MockWindow).__RDIR_E2E_MOCK__.sysClipboard.cut = null;
  });
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`)).toBeVisible();
  const m = await mockOf(page);
  expect(m.movePlans.at(-1)?.paths).toEqual([`${HOME}/Notes.txt`]);
});

test("系统剪贴板不可用（web 模式）→ 退回应用内剪贴板", async ({ page }) => {
  // 让三个剪贴板命令都像 web 桥一样拒绝
  await page.evaluate(() => {
    const internals = (
      window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }
    ).__TAURI_INTERNALS__;
    const orig = internals.invoke.bind(internals);
    internals.invoke = (cmd, args) =>
      cmd.startsWith("clipboard_") ? Promise.reject(new Error("WEB_UNKNOWN_CMD")) : orig(cmd, args);
  });
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+KeyX`);
  await enterDir(page, `${HOME}/Documents`, `${HOME}/Documents/readme.md`);
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`)).toBeVisible();
  const m = await mockOf(page);
  expect(m.movePlans.at(-1)?.paths).toEqual([`${HOME}/Notes.txt`]);
});

test("剪贴板里没有文件时粘贴 → 提示而非静默无反应，且不发起传输", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Documents"]`).click();
  await page.keyboard.press(`${MOD}+KeyV`);
  await expect(page.locator("[data-toast-card]")).toContainText("剪贴板中没有可粘贴的文件");
  const m = await mockOf(page);
  expect(m.copyPlans).toHaveLength(0);
  expect(m.movePlans).toHaveLength(0);
});
