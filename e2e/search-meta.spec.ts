import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.59 搜索结果信息密度：
 * - 结果行右端展示大小 + 修改时间（当前层 / fd / 全盘索引三种引擎同源）；
 * - 排序下拉（路径 / 名称 / 大小 / 修改时间 + 升降序），目录始终在前；
 * - 状态行右侧结果计数（异步引擎附耗时）；
 * - 键盘导航：↑↓ 选择、Enter 打开/进入、Alt+Enter 定位，焦点留在输入框。
 */

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const HOME = "/mock/home";
const FD_CHIP = 'button[title^="递归搜索子目录"]';

async function boot(page: Page) {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator("[data-path]").first()).toBeVisible();
}

async function openNameSearch(page: Page) {
  await page.keyboard.press(`${MOD}+KeyF`);
  await page.getByPlaceholder("搜索当前层文件名…").click();
}

test.describe("搜索结果元数据与排序（v0.59）", () => {
  test("当前层：大小/修改时间列 + 结果计数", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("o");

    // 5 项：Documents / Projects / Notes.txt / photo.png / link-to-docs
    await expect(page.locator('[data-search-count="name"]')).toHaveText("找到 5 条");

    const photo = page.locator(`[data-search-path="${HOME}/photo.png"]`);
    await expect(photo).toContainText("200K");
    // 时间列复用 formatTime：跨年显示 YYYY-MM-DD（mock NOW = 2023）
    await expect(photo).toContainText(/\d{4}-\d{2}-\d{2}/);

    // 目录大小不做递归统计 → 占位 —
    await expect(page.locator(`[data-search-path="${HOME}/Documents"]`)).toContainText("—");
  });

  test("排序：大小升降序，目录始终在前", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("o");

    const paths = page.locator("[data-search-path]");
    await page.locator("[data-search-sort]").click();
    await page.getByRole("menuitem", { name: "大小", exact: true }).click();

    // 升序：目录在前（Documents / Projects），文件 0B → 1.2K → 200K
    await expect(paths).toHaveCount(5);
    await expect(paths.nth(0)).toHaveAttribute("data-search-path", `${HOME}/Documents`);
    await expect(paths.nth(1)).toHaveAttribute("data-search-path", `${HOME}/Projects`);
    await expect(paths.nth(2)).toHaveAttribute("data-search-path", `${HOME}/link-to-docs`);
    await expect(paths.nth(4)).toHaveAttribute("data-search-path", `${HOME}/photo.png`);

    await page.locator("[data-search-sort]").click();
    await page.getByRole("menuitem", { name: "降序", exact: true }).click();
    // 降序：目录仍在前，文件 200K → 1.2K → 0B
    await expect(paths.nth(0)).toHaveAttribute("data-search-path", `${HOME}/Documents`);
    await expect(paths.nth(2)).toHaveAttribute("data-search-path", `${HOME}/photo.png`);
    await expect(paths.nth(4)).toHaveAttribute("data-search-path", `${HOME}/link-to-docs`);
    // chip 回显当前排序
    await expect(page.locator("[data-search-sort]")).toContainText("排序：大小");
  });

  test("键盘：↑↓ 选择、Enter 打开，焦点留在输入框", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("photo");

    const photo = page.locator(`[data-search-path="${HOME}/photo.png"]`);
    await page.keyboard.press("ArrowDown");
    await expect(photo).toHaveClass(/bg-selected/);
    // 焦点仍在搜索框（后续输入继续过滤）
    await expect(page.getByPlaceholder("搜索当前层文件名…")).toBeFocused();

    await page.keyboard.press("Enter");
    const opened = await page.evaluate(
      () => (window as unknown as { __RDIR_E2E_MOCK__: { opened: string[] } }).__RDIR_E2E_MOCK__.opened,
    );
    expect(opened).toContain(`${HOME}/photo.png`);
  });

  test("fd 递归：结果行同样带大小/修改时间", async ({ page }) => {
    await boot(page);
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.locator(FD_CHIP).click();
    await expect(page.locator(FD_CHIP)).toHaveAttribute("aria-pressed", "true");
    await page.getByPlaceholder("检索文件（fd 正则）…").click();
    await page.keyboard.type("png");

    const photo = page.locator(`[data-search-path="${HOME}/photo.png"]`);
    await expect(photo).toContainText("200K");
    await expect(photo).toContainText(/\d{4}-\d{2}-\d{2}/);
    // 小文件 a.png = 100B
    await expect(page.locator(`[data-search-path="${HOME}/Pictures/a.png"]`)).toContainText("100B");
    // 状态行计数（mock 即时应答，耗时为整数毫秒）
    await expect(page.locator('[data-search-count="name"]')).toHaveText(/找到 3 条 · 耗时 \d+ ms/);
  });
});
