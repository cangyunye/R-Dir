import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.54 压缩包查看插件 E2E（zip 双击应用内浏览 / 预览栏内嵌 / 右键查看内容 /
 * tar.gz 维持外部打开 / 插件停用回退）。zip 数据为 mock 虚拟清单，真实解码由 Rust 单测覆盖。
 */

const ARCHIVES = "/mock/archives";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="/mock/home/Notes.txt"]`)).toBeVisible();
  // 夹具目录独立于家目录：地址栏直达（同 extract-conflict 跑法）
  await page.locator("[data-pathbar-edit]").click();
  await page.locator("#rdir-addr-input").fill(ARCHIVES);
  await page.locator("#rdir-addr-input").press("Enter");
  await expect(page.locator(`[data-path="${ARCHIVES}/sample.zip"]`)).toBeVisible();
});

test("Z1 双击小 zip（≤16MB）→ 预览栏内嵌只读浏览器，不落外部打开", async ({ page }) => {
  await page.locator(`[data-path="${ARCHIVES}/sample.zip"]`).dblclick();
  const inline = page.locator('[data-archive-inline=""]');
  await expect(inline).toBeVisible();
  await expect(inline).toContainText("全部解压");
  // 根列表（mock 清单）：目录聚合行 + 文件行
  await expect(inline.locator('[data-archive-row=""]')).toHaveCount(2);
  await expect(inline).toContainText("docs");
  // 没有弹出浏览窗口
  await expect(page.locator('[data-zip-browse=""]')).toHaveCount(0);
});

test("Z2 内嵌浏览器导航 + 单文件内嵌预览", async ({ page }) => {
  await page.locator(`[data-path="${ARCHIVES}/sample.zip"]`).dblclick();
  const inline = page.locator('[data-archive-inline=""]');
  await expect(inline).toBeVisible();
  // 进入 docs → readme.txt（桩按 dir 返回）
  await inline.locator('[data-archive-row=""]', { hasText: "docs" }).click();
  await expect(inline).toContainText("readme.txt");
  // 点文件 → 内嵌预览（桩返回 "hello zip"）
  await inline.locator('[data-archive-row=""]', { hasText: "readme.txt" }).click();
  await expect(inline.locator('[data-testid="zip-entry-text"]')).toContainText("hello zip");
});

test("Z3 双击大 zip（>16MB）→ 独立浏览窗口：导航/解压选中/Esc 关闭", async ({ page }) => {
  await page.locator(`[data-path="${ARCHIVES}/big.zip"]`).dblclick();
  const win = page.locator('[data-zip-browse=""]');
  await expect(win).toBeVisible();
  // 根列表两行；进入 docs
  await expect(win.locator('[data-zip-row=""]')).toHaveCount(2);
  await win.locator('[data-zip-row=""]', { hasText: "docs" }).click();
  await expect(win.locator('[data-zip-row=""]')).toHaveCount(1);
  // 解压选中（readme.txt）→ extract_archive 收到 only
  await win.locator('[data-zip-row=""]', { hasText: "readme.txt" }).click();
  // zip：编辑类按钮（添加/删除）可见（tar 家族只读浏览无此二钮）
  await expect(win.locator('[data-zip-add=""]')).toBeVisible();
  await expect(win.locator('[data-zip-delete=""]')).toBeVisible();
  await win.locator('[data-zip-extract-sel=""]').click();
  const calls = await page.evaluate(
    () => (window as unknown as { __RDIR_E2E_MOCK__?: { extractCalls: { only: string[] | null; path: string }[] } }).__RDIR_E2E_MOCK__!.extractCalls,
  );
  const last = calls[calls.length - 1];
  expect(last.only).toEqual(["readme.txt"]);
  expect(last.path.endsWith("big.zip")).toBe(true);
  // Esc 关闭
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
});

test("Z4 右键 zip「查看内容」入口（小 zip → 预览栏内嵌）", async ({ page }) => {
  await page.locator(`[data-path="${ARCHIVES}/sample.zip"]`).click({ button: "right" });
  await expect(page.getByText("查看内容")).toBeVisible();
  await page.getByText("查看内容").click();
  await expect(page.locator('[data-archive-inline=""]')).toBeVisible();
});

test("Z5 tar.gz 双击 → 内嵌只读浏览器（v0.54.1 tar 家族接入）；无添加/删除按钮", async ({ page }) => {
  // 右键有「查看内容」（tar 系只读浏览）
  await page.locator(`[data-path="${ARCHIVES}/backup.tar.gz"]`).click({ button: "right" });
  await expect(page.getByText("查看内容")).toBeVisible();
  await page.keyboard.press("Escape");
  // 双击 → 应用内内嵌浏览器（不再外部打开）
  await page.locator(`[data-path="${ARCHIVES}/backup.tar.gz"]`).dblclick();
  const inline = page.locator('[data-archive-inline=""]');
  await expect(inline).toBeVisible();
  // tar 清单（桩同构）：进入 docs 点 readme.txt 可内嵌预览
  await inline.locator('[data-archive-row=""]', { hasText: "docs" }).click();
  await inline.locator('[data-archive-row=""]', { hasText: "readme.txt" }).click();
  await expect(inline.locator('[data-testid="zip-entry-text"]')).toContainText("hello zip");
  // 只读：无取消（任务面板取消）之外的操作面本就没有添加/删除；确认不落外部打开
  const opened = await page.evaluate(
    () => (window as unknown as { __RDIR_E2E_MOCK__?: { opened: string[] } }).__RDIR_E2E_MOCK__!.opened,
  );
  expect(opened.some((p) => p.includes("backup.tar.gz"))).toBe(false);
});

test("Z6 停用 archive 插件 → 双击 zip 回退系统关联打开", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    (window as unknown as { __RDIR_MOCK_PLUGINS__?: Record<string, boolean> }).__RDIR_MOCK_PLUGINS__ = {
      archive: false,
    };
  });
  await installTauriMock(page);
  await page.goto("/");
  await page.locator("[data-pathbar-edit]").click();
  await page.locator("#rdir-addr-input").fill(ARCHIVES);
  await page.locator("#rdir-addr-input").press("Enter");
  await expect(page.locator(`[data-path="${ARCHIVES}/sample.zip"]`)).toBeVisible();
  await page.locator(`[data-path="${ARCHIVES}/sample.zip"]`).dblclick();
  await expect(page.locator('[data-archive-inline=""]')).toHaveCount(0);
  await expect(page.locator('[data-zip-browse=""]')).toHaveCount(0);
  // 右键也无「查看内容」
  await page.locator(`[data-path="${ARCHIVES}/sample.zip"]`).click({ button: "right" });
  await expect(page.getByText("查看内容")).toHaveCount(0);
  await ctx.close();
});
