import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.67 大图标（含画廊缩略图）+ 图片查看器 E2E。
 *
 * 覆盖：切到大图标（图片自动出缩略图）；双击图片在应用内打开大图查看器；
 * 查看器只收录图片（doc.pdf / skip.zip 不参与）；←/→ 切换同步计数与选中；
 * Esc 退出回到大图标网格，选中停在当前图片。
 */
const HOME = "/mock/home";
const PICTURES = `${HOME}/Pictures`;

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

test("G1 大图标双击图片内部打开查看器（仅图片清单），方向键切换，Esc 回网格", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
  await expect(page.locator(`[data-path="${PICTURES}/a.png"]`)).toBeVisible();

  // 切到大图标：网格出现（不再有独立画廊模式）
  await expect(page.locator('[data-view-switch] button[data-view-mode="gallery"]')).toHaveCount(0);
  await page.locator('[data-view-switch] button[data-view-mode="icons"]').click();
  await expect(page.locator('[data-view-switch] button[data-view-mode="icons"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("[data-grid-item]")).toHaveCount(5);

  // 双击图片 → 应用内查看器（不再直接外部打开）
  await page.locator(`[data-grid-item][data-path="${PICTURES}/a.png"]`).dblclick();
  const viewer = page.getByTestId("browse-mode");
  await expect(viewer).toBeVisible();
  // 只收录图片：a.png / b.png / c.jpg 共 3 项（doc.pdf 与 skip.zip 排除）
  await expect(page.getByTestId("browse-counter")).toHaveText("1 / 3");
  await expect(viewer.locator('button[title="doc.pdf"]')).toHaveCount(0);
  await expect(viewer.locator('button[title="a.png"]')).toHaveCount(1);

  // → 切到 b.png
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("browse-counter")).toHaveText("2 / 3");
  await expect(viewer).toContainText("b.png");

  // Esc 关闭查看器，回到大图标网格且选中留在当前图片
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(page.locator("[data-grid-item]")).toHaveCount(5);
  await expect(page.locator(`[data-grid-item][data-path="${PICTURES}/b.png"]`)).toHaveClass(
    /bg-selected/,
  );
});

test("G2 大图标 Enter 打开当前图片", async ({ page }) => {
  await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
  await page.locator('[data-view-switch] button[data-view-mode="icons"]').click();
  const img = page.locator(`[data-grid-item][data-path="${PICTURES}/c.jpg"]`);
  await img.click();
  await page.keyboard.press("Enter");
  const viewer = page.getByTestId("browse-mode");
  await expect(viewer).toBeVisible();
  await expect(page.getByTestId("browse-counter")).toHaveText("3 / 3");
});
