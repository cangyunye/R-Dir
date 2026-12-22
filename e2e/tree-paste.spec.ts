import { test, expect, type Page } from "@playwright/test";
import { disablePreview, installTauriMock } from "./tauri-mock";

/**
 * 树形列表粘贴落点回归（v0.65.x）：
 * 此前树形列表的粘贴只认 pane.path（根目录），已展开的嵌套子目录没有粘贴入口，
 * 选中目录后 Ctrl+V 也会粘回根目录。现在：
 * - 目录行右键菜单提供「粘贴」→ 落该目录（含多层已展开子目录）；
 * - 树形列表选中单个目录时 Ctrl+V / 菜单粘贴 → 落该目录；
 * - 空白处右键粘贴 / 未选目录的快捷键 → 仍落窗格当前目录。
 * 嵌套子目录内粘贴后根条目 mtime 不变，refreshKey 一并作废树子目录缓存才能立即
 * 看到新行（e2e mock 的 copy_entries_plan 也不改目录 mtime）。
 */

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const PROBE_FILE = "/mock/probe/payload";

interface Mock {
  FS: Record<string, { name: string; dir?: boolean; size?: number }[]>;
  copyPlans: { paths: string[]; dest: string }[];
  sysClipboard: { paths: string[]; cut: boolean | null };
}

type MockWindow = Window & { __RDIR_E2E_MOCK__: Mock };
const mockOf = (page: Page) => page.evaluate(() => (window as unknown as MockWindow).__RDIR_E2E_MOCK__);

async function explorerCopies(page: Page, paths: string[]) {
  await page.evaluate((p) => {
    const m = (window as unknown as MockWindow).__RDIR_E2E_MOCK__;
    m.sysClipboard.paths = p;
    m.sysClipboard.cut = false;
  }, paths);
}

/** 切树形并展开两层子目录 Documents/configs */
async function openExpandedTree(page: Page) {
  await page.locator('[data-view-mode="tree"]').click();
  await page.locator(`[role="row"][data-path="${HOME}/Documents"] [aria-label]`).click();
  await expect(
    page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"]`),
  ).toBeVisible();
  await page.locator(`[role="row"][data-path="${HOME}/Documents/configs"] [aria-label]`).click();
  await expect(
    page.locator(`[role="row"][data-path="${HOME}/Documents/configs/app.ini"]`),
  ).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await disablePreview(page);
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

test("树形列表：已展开嵌套子目录右键「粘贴」落到该目录并立即显示新行", async ({ page }) => {
  await openExpandedTree(page);
  await explorerCopies(page, [PROBE_FILE]);

  const configsRow = page.locator(`[role="row"][data-path="${HOME}/Documents/configs"]`);
  await configsRow.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("粘贴");
  await menu.getByText("粘贴", { exact: true }).click();

  const pasted = page.locator(`[role="row"][data-path="${HOME}/Documents/configs/payload"]`);
  await expect(pasted).toBeVisible();
  // 错误旧行为会粘到根目录
  await expect(page.locator(`[role="row"][data-path="${HOME}/payload"]`)).toHaveCount(0);
  const m = await mockOf(page);
  expect(m.copyPlans.at(-1)?.paths).toEqual([PROBE_FILE]);
  expect(m.copyPlans.at(-1)?.dest).toBe(`${HOME}/Documents/configs`);
});

test("树形列表：选中已展开子目录后 Ctrl+V 落到该目录", async ({ page }) => {
  // 应用内从另一处复制 Notes.txt
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+KeyC`);
  await expect
    .poll(async () => (await mockOf(page)).sysClipboard.paths)
    .toEqual([`${HOME}/Notes.txt`]);

  await openExpandedTree(page);
  const configsRow = page.locator(`[role="row"][data-path="${HOME}/Documents/configs"]`);
  await configsRow.click();
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(
    page.locator(`[role="row"][data-path="${HOME}/Documents/configs/Notes.txt"]`),
  ).toBeVisible();
  // 根目录里仍是原来的那一个 Notes.txt（没有被重复粘贴一份）
  await expect(page.locator(`[role="row"][data-path="${HOME}/Notes.txt"]`)).toHaveCount(1);
  const m = await mockOf(page);
  expect(m.copyPlans.at(-1)?.paths).toEqual([`${HOME}/Notes.txt`]);
  expect(m.copyPlans.at(-1)?.dest).toBe(`${HOME}/Documents/configs`);
});

test("树形列表：未选目录时 Ctrl+V 仍落到窗格当前目录", async ({ page }) => {
  await page.locator('[data-view-mode="tree"]').click();
  await expect(page.locator(`[role="row"][data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  await explorerCopies(page, [PROBE_FILE]);

  await page.locator(`[role="row"][data-path="${HOME}/Notes.txt"]`).click();
  // 选中文件（非目录）不改变粘贴落点
  await page.keyboard.press(`${MOD}+KeyV`);

  await expect(page.locator(`[role="row"][data-path="${HOME}/payload"]`)).toBeVisible();
  const m = await mockOf(page);
  expect(m.copyPlans.at(-1)?.dest).toBe(HOME);
});
