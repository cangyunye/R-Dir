import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * feat/search-filetype 搜索按类型过滤：「类型」下拉 chip（全部/文件夹/文件/图片/视频/程序）。
 * - 当前层：前端 matchesSearchType 过滤；
 * - fd 递归 / 全盘索引：isDir + exts 白名单穿透到引擎，500 条截断前生效；
 * - mock 桩（tauri-mock find_files/index_search）与 Rust 端同语义。
 * 夹具（mock 家目录）：Documents/Projects/Pictures 目录 + Notes.txt + photo.png + link-to-docs。
 */

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const TYPE_CHIP = 'button[aria-label="搜索类型"]';
const FD_CHIP = 'button[title^="递归搜索子目录"]';
const IDX_CHIP = 'button[title^="全盘索引检索"]';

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

/** 选一个类型菜单项（Radix DropdownMenu 门户到 body；exact 防「文件」子串命中「文件夹」） */
async function pickType(page: Page, label: string) {
  await page.locator(TYPE_CHIP).click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}

test.describe("搜索类型过滤（feat/search-filetype）", () => {
  test("当前层：文件夹过滤只出目录，chip 高亮 + 状态行标注", async ({ page }) => {
    await boot(page);
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder("搜索当前层文件名…").click();
    await page.keyboard.type("o");
    // 默认「全部」：Documents/Projects（目录在前）+ photo.png + Notes.txt + link-to-docs
    await expect(page.locator('[data-search-path="/mock/home/photo.png"]')).toBeVisible();
    await expect(page.locator(TYPE_CHIP)).toHaveText("类型");
    await pickType(page, "文件夹");
    await expect(page.locator(TYPE_CHIP)).toHaveText("类型：文件夹");
    await expect(page.locator("[data-search-path]")).toHaveCount(2);
    await expect(page.locator('[data-search-path="/mock/home/Documents"]')).toBeVisible();
    await expect(page.locator('[data-search-path="/mock/home/Projects"]')).toBeVisible();
    await expect(page.locator('[data-search-path="/mock/home/photo.png"]')).toHaveCount(0);
    await expect(page.locator("p").filter({ hasText: "当前层匹配" })).toContainText("类型：文件夹");
    // 切回「全部」恢复
    await pickType(page, "全部");
    await expect(page.locator('[data-search-path="/mock/home/photo.png"]')).toBeVisible();
    await expect(page.locator("[data-search-path]")).toHaveCount(5);
  });

  test("当前层：文件=非文件夹；图片命中扩展名；程序过滤为空", async ({ page }) => {
    await boot(page);
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder("搜索当前层文件名…").click();
    await page.keyboard.type("o");
    await pickType(page, "文件");
    await expect(page.locator(TYPE_CHIP)).toHaveText("类型：文件");
    // 非目录三项：photo.png + Notes.txt + link-to-docs
    await expect(page.locator("[data-search-path]")).toHaveCount(3);
    await expect(page.locator('[data-search-path="/mock/home/photo.png"]')).toBeVisible();
    await pickType(page, "图片");
    await expect(page.locator(TYPE_CHIP)).toHaveText("类型：图片");
    await expect(page.locator('[data-search-path="/mock/home/photo.png"]')).toBeVisible();
    await expect(page.locator("[data-search-path]")).toHaveCount(1);
    await pickType(page, "程序");
    await expect(page.locator("[data-search-path]")).toHaveCount(0);
  });

  test("fd 递归：图片过滤贯通 find_files 引擎（截断前生效语义）", async ({ page }) => {
    await boot(page);
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.locator(FD_CHIP).click();
    await expect(page.locator(FD_CHIP)).toHaveAttribute("aria-pressed", "true");
    await page.getByPlaceholder("检索文件（fd 正则）…").click();
    await page.keyboard.type("png");
    // photo.png + Pictures/a.png + Pictures/b.png
    await expect(page.locator("[data-search-path]")).toHaveCount(3);
    await pickType(page, "图片");
    await expect(page.locator(TYPE_CHIP)).toHaveText("类型：图片");
    await expect(page.locator("[data-search-path]")).toHaveCount(3);
    await expect(page.locator('[data-search-path="/mock/home/Pictures/a.png"]')).toBeVisible();
    await expect(page.locator("p").filter({ hasText: "fd 递归中" })).toContainText("类型：图片");
    // 文件夹过滤：无目录叫 png，结果为空（引擎穿透生效，而非前端遮罩）
    await pickType(page, "文件夹");
    await expect(page.locator("[data-search-path]")).toHaveCount(0);
    await expect(page.locator("p").filter({ hasText: "fd 递归中" })).toContainText("类型：文件夹");
  });

  test("全盘索引：类型过滤贯通 index_search 引擎", async ({ page }) => {
    await boot(page, { "index-search": true });
    await page.keyboard.press(`${MOD}+KeyF`);
    await expect(page.locator(IDX_CHIP)).toHaveAttribute("aria-pressed", "true");
    await page.getByPlaceholder("全盘索引检索（输入文件名片段，瞬时返回）…").click();
    await page.keyboard.type("png");
    // v0.52.1 名称展示夹具新增 /mock/longnames/photo.png：全盘口径 png 共 4
    await expect(page.locator("[data-search-path]")).toHaveCount(4);
    await pickType(page, "图片");
    await expect(page.locator(TYPE_CHIP)).toHaveText("类型：图片");
    await expect(page.locator("[data-search-path]")).toHaveCount(4);
    await expect(page.locator('[data-search-path="/mock/home/photo.png"]')).toBeVisible();
    // 文件夹过滤为空；全盘索引中状态行带类型标注
    await pickType(page, "文件夹");
    await expect(page.locator("[data-search-path]")).toHaveCount(0);
    await expect(page.locator("p").filter({ hasText: "全盘索引中" })).toContainText("类型：文件夹");
  });
});
