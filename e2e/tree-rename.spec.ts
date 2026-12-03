import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

const HOME = "/mock/home";

/**
 * fix/treeview 树形图改名刷新：childrenMap 缓存失效键 = 路径+mtime（此前只看根路径
 * 列表）——已展开子目录内改名不改根路径列表，缓存永不失效，旧名一直显示到切换视图
 * 重挂载（手动刷新也无效）。mock 的 rename_entry 现已 bump 父目录 mtime，
 * refreshPane 重 stat 后键变化 → 缓存作废重拉 → 新名立即可见。
 */

test("树形图：展开的子目录内重命名后新名立即可见，手动刷新后保持", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

  // 切树形 → 展开 Documents（缓存 readme.md 于 childrenMap）
  await page.locator('[data-view-mode="tree"]').click();
  await page.locator(`[role="row"][data-path="${HOME}/Documents"] [aria-label]`).click();
  const readme = page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"]`);
  await expect(readme).toBeVisible();

  // 行内重命名 readme.md → 改名笔记.md
  await readme.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("重命名");
  await menu.getByText("重命名").click();
  const input = page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"] input`);
  await expect(input).toBeVisible();
  await page.waitForTimeout(400);
  await expect(input).toBeFocused();
  await input.fill("改名笔记.md");
  await input.press("Enter");

  // 新行立即可见（refreshPane 重 stat → Documents mtime 变 → 缓存失效重拉）、旧行消失
  const renamed = page.locator(`[role="row"][data-path="${HOME}/Documents/改名笔记.md"]`);
  await expect(renamed).toBeVisible();
  await expect(page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"]`)).toHaveCount(0);

  // 手动刷新（工具条刷新按钮）后仍为新名——缓存键含 mtime，重拉不回退旧名
  await page.keyboard.press("F5");
  await expect(renamed).toBeVisible();
  await expect(page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"]`)).toHaveCount(0);
});

test("树形图：F2 对嵌套子项生效（选中项不在 pane.entries，stat_entry 兜底）", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

  // 切树形 → 展开 Documents → 选中嵌套文件 readme.md（不在 pane.entries）
  await page.locator('[data-view-mode="tree"]').click();
  await page.locator(`[role="row"][data-path="${HOME}/Documents"] [aria-label]`).click();
  const readme = page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"]`);
  await expect(readme).toBeVisible();
  await readme.click();

  // F2 → 行内改名输入框出现在该行（此前查根条目不中静默放弃，F2 无效）
  await page.keyboard.press("F2");
  const input = page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"] input`);
  await expect(input).toBeVisible();
  await page.waitForTimeout(400);
  await expect(input).toBeFocused();
  await input.fill("F2ed.md");
  await input.press("Enter");

  // 提交落地：新行可见、旧行消失
  await expect(page.locator(`[role="row"][data-path="${HOME}/Documents/F2ed.md"]`)).toBeVisible();
  await expect(page.locator(`[role="row"][data-path="${HOME}/Documents/readme.md"]`)).toHaveCount(0);
});
