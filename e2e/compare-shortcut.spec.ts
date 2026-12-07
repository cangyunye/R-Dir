import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 「比较所选两个文件」快捷键（Ctrl+Shift+D / ⌘⇧D）回归（v0.56）。
 *
 * 背景：v0.47 起快捷键只认活动窗格「恰好两个文件」，数量不符 / 含目录 / 跨窗格各选一个
 * 时静默返回，用户会以为快捷键失效。v0.56 支持跨窗格两选，并对不满足条件给出提示。
 */

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

const diff = (page: Page) => page.locator("[data-text-diff]");
const toast = (page: Page) => page.locator("[data-toast]");

test("同目录选中两个文件 → 直接打开文本比较（v0.47 语义不回归）", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.locator(`[data-path="${HOME}/photo.png"]`).click({ modifiers: [MOD] });
  await page.keyboard.press(`${MOD}+Shift+D`);
  await expect(diff(page)).toBeVisible();
  await expect(diff(page)).toContainText("Notes.txt");
});

test("IME / WebView2 把字母报成 Process 时仍能命中快捷键（物理键位兜底）", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.locator(`[data-path="${HOME}/photo.png"]`).click({ modifiers: [MOD] });
  await page.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Process",
        code: "KeyD",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
      }),
    );
  });
  await expect(diff(page)).toBeVisible();
});

test("只选中一个文件 → 提示需要两个文件（不再静默）", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+Shift+D`);
  await expect(diff(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("比较需要两个文件（当前窗格选中 1 个）");
});

test("选中三个条目 → 提示当前数量，不打开比对", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.locator(`[data-path="${HOME}/photo.png"]`).click({ modifiers: [MOD] });
  await page.locator(`[data-path="${HOME}/Documents"]`).click({ modifiers: [MOD] });
  await page.keyboard.press(`${MOD}+Shift+D`);
  await expect(diff(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("比较需要两个文件（当前窗格选中 3 个）");
});

test("选中文件 + 文件夹 → 提示文件夹不能参与文件比较", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.locator(`[data-path="${HOME}/Documents"]`).click({ modifiers: [MOD] });
  await page.keyboard.press(`${MOD}+Shift+D`);
  await expect(diff(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("文件夹不能参与文件比较，请选择两个文件");
});

test("左右分屏各选一个文件 → 跨窗格比较可用", async ({ page }) => {
  await page.keyboard.press(`${MOD}+Backslash`);
  const pane2 = page.locator('[data-pane-id="2"]');
  await expect(pane2).toBeVisible();
  // 右窗格导航到 Documents 并选 readme.md（点条目激活窗格，再走地址栏）
  await pane2.locator(`[data-path="${HOME}/Documents"]`).click();
  await page.locator("[data-pathbar-edit]").click();
  await page.locator("#rdir-addr-input").fill(`${HOME}/Documents`);
  await page.locator("#rdir-addr-input").press("Enter");
  await expect(pane2.locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
  await pane2.locator(`[data-path="${HOME}/Documents/readme.md"]`).click();
  // 回到左窗格选 Notes.txt：两窗格各保持一个选中，按快捷键应跨窗格比较
  await page.locator(`[data-pane-id="1"] [data-path="${HOME}/Notes.txt"]`).click();
  await expect(diff(page)).toHaveCount(0);
  await page.keyboard.press(`${MOD}+Shift+D`);
  await expect(diff(page)).toBeVisible();
  await expect(diff(page)).toContainText("readme.md");
});
