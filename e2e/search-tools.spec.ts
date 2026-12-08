import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.59 搜索工具补充：
 * - 大小 / 时间筛选（当前层前端 + fd 引擎透传）；
 * - fd / 全盘索引按目录分组；
 * - 空态最近搜索（关闭面板写入、点击回填）；
 * - 全屏右侧预览（选中即看，可关闭）。
 */

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const HOME = "/mock/home";
const FD_CHIP = 'button[title^="递归搜索子目录"]';
const GROUP_CHIP = 'button[title^="按目录分组"]';
const FILTER_CHIP = "[data-search-filter]";

async function boot(page: Page, plugins?: Record<string, boolean>) {
  await installTauriMock(page);
  if (plugins) {
    await page.addInitScript((kv) => {
      (window as unknown as { __RDIR_MOCK_PLUGINS__?: Record<string, boolean> }).__RDIR_MOCK_PLUGINS__ =
        kv;
    }, plugins);
  }
  await page.goto("/");
  await expect(page.locator("[data-path]").first()).toBeVisible();
}

async function openNameSearch(page: Page) {
  await page.keyboard.press(`${MOD}+KeyF`);
  await page.getByPlaceholder("搜索当前层文件名…").click();
}

async function pickFilter(page: Page, label: string) {
  await page.locator(FILTER_CHIP).click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}

test.describe("搜索筛选 / 分组 / 最近 / 预览（v0.59）", () => {
  test("当前层：大小筛选（空文件）只保留 0 字节文件，状态行标注", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("o");

    await pickFilter(page, "空文件");
    await expect(page.locator("[data-search-path]")).toHaveCount(1);
    await expect(page.locator(`[data-search-path="${HOME}/link-to-docs"]`)).toBeVisible();
    await expect(page.locator(`[data-search-path="${HOME}/photo.png"]`)).toHaveCount(0);
    await expect(page.locator("p").filter({ hasText: "当前层匹配" })).toContainText("筛选：空文件");

    // 清除筛选恢复 5 条
    await page.locator(FILTER_CHIP).click();
    await page.getByRole("menuitem", { name: "清除筛选", exact: true }).click();
    await expect(page.locator("[data-search-path]")).toHaveCount(5);
  });

  test("当前层：时间筛选（更早 / 今年）", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("o");

    // mock 文件时间固定为 2023（早于当前年份）
    await pickFilter(page, "更早");
    await expect(page.locator("[data-search-path]")).toHaveCount(5);
    await pickFilter(page, "今年");
    await expect(page.locator("[data-search-path]")).toHaveCount(0);
  });

  test("全盘索引：大小筛选在 500 条截断前生效（big + 小文件 = 0）", async ({ page }) => {
    await boot(page, { "index-search": true });
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder("全盘索引检索（输入文件名片段，瞬时返回）…").click();
    await page.keyboard.type("big");
    // /mock/playground/big.zip（20MB）+ /mock/playground/big（12MB）
    await expect(page.locator("[data-search-path]")).toHaveCount(2);

    await pickFilter(page, "小文件（≤ 1 MB）");
    await expect(page.locator("[data-search-path]")).toHaveCount(0);
    await pickFilter(page, "清除筛选");
    await expect(page.locator("[data-search-path]")).toHaveCount(2);
  });

  test("fd：按目录分组出组头，关闭后恢复逐行目录", async ({ page }) => {
    await boot(page);
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.locator(FD_CHIP).click();
    await page.getByPlaceholder("检索文件（fd 正则）…").click();
    await page.keyboard.type("png");
    await expect(page.locator(GROUP_CHIP)).toBeVisible();

    await page.locator(GROUP_CHIP).click();
    await expect(page.locator(GROUP_CHIP)).toHaveAttribute("aria-pressed", "true");
    const groups = page.locator("[data-search-group]");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toContainText("/mock/home");
    await expect(groups.nth(1)).toContainText("Pictures");
    // 分组时行内不再重复目录；关闭分组恢复
    await expect(page.locator(`[data-search-path="${HOME}/photo.png"]`)).toBeVisible();
    await page.locator(GROUP_CHIP).click();
    await expect(page.locator("[data-search-group]")).toHaveCount(0);
    await expect(page.locator(`[data-search-path="${HOME}/Pictures/a.png"]`)).toContainText("Pictures");
  });

  test("最近搜索：关闭面板后保留，点击回填查询", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("photo");
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("搜索当前层文件名…")).toHaveCount(0);

    await page.keyboard.press(`${MOD}+KeyF`);
    const recent = page.locator("[data-search-recent]");
    await expect(recent).toBeVisible();
    await expect(recent.getByRole("button", { name: "photo", exact: true })).toBeVisible();
    await recent.getByRole("button", { name: "photo", exact: true }).click();
    await expect(page.locator(`[data-search-path="${HOME}/photo.png"]`)).toBeVisible();
    await expect(page.getByPlaceholder("搜索当前层文件名…")).toBeFocused();
  });

  test("全屏预览：选中出右侧预览，可关闭", async ({ page }) => {
    await boot(page);
    await openNameSearch(page);
    await page.keyboard.type("photo");
    await page.keyboard.press(`${MOD}+Enter`);
    await page.keyboard.press("ArrowDown");

    const preview = page.locator("[data-search-preview]");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("photo.png");

    await preview.getByRole("button", { name: "关闭预览" }).click();
    await expect(page.locator("[data-search-preview]")).toHaveCount(0);
  });
});
