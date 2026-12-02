import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.53 侧栏服务器分组收缩：点分组头折叠/展开（aria-expanded 翻转），
 * 服务器行卸载/恢复；折叠态跨重启保留（localStorage）。
 * mock 夹具：两台服务器同属「默认」组（生产机 / 测试机）。
 */

async function boot(page: Page) {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator("[data-path]").first()).toBeVisible();
}

test.describe("侧栏服务器分组收缩（v0.53）", () => {
  test("点击分组头折叠隐藏服务器行，再点展开恢复", async ({ page }) => {
    await boot(page);
    const head = page.locator('[data-server-group="默认"]');
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("生产机", { exact: true })).toBeVisible();
    await expect(page.getByText("测试机", { exact: true })).toBeVisible();

    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("生产机", { exact: true })).toHaveCount(0);
    await expect(page.getByText("测试机", { exact: true })).toHaveCount(0);

    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("生产机", { exact: true })).toBeVisible();
  });

  test("折叠状态持久化：折叠后刷新页面仍折叠", async ({ page }) => {
    await boot(page);
    const head = page.locator('[data-server-group="默认"]');
    await head.click();
    await expect(page.getByText("生产机", { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(page.locator("[data-path]").first()).toBeVisible();
    const head2 = page.locator('[data-server-group="默认"]');
    await expect(head2).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("生产机", { exact: true })).toHaveCount(0);

    await head2.click();
    await expect(page.getByText("生产机", { exact: true })).toBeVisible();
  });
});
