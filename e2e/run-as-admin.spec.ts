import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.63 右键「以管理员身份运行」：
 * - 前提是 R-Dir 自身以管理员启动（app_is_elevated）；未提权时隐藏该项；
 * - 仅本地可执行文件（exe/bat/cmd/com/msi）出现，普通文本不出现。
 * 提权状态由 mock 读取 localStorage `rdir-e2e-elevated` 模拟。
 */
test.describe("右键以管理员身份运行（v0.63）", () => {
  const TOOLS = "/mock/tools";
  const menu = (page: import("@playwright/test").Page) =>
    page.locator('[data-slot="context-menu-content"]');

  async function gotoTools(page: import("@playwright/test").Page) {
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill(TOOLS);
    await addr.press("Enter");
    await expect(page.locator(`[data-path="${TOOLS}/app.exe"]`)).toBeVisible();
  }

  test("E1 未提权：可执行文件右键不出现该项", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await expect(page.locator('[data-path="/mock/home/Notes.txt"]')).toBeVisible();
    await gotoTools(page);
    await page.locator(`[data-path="${TOOLS}/app.exe"]`).click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByText("以管理员身份运行")).toHaveCount(0);
  });

  test("E2 已提权：exe 出现该项；普通文本不出现", async ({ page }) => {
    await installTauriMock(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem("rdir-e2e-elevated", "1");
      } catch {
        /* ignore */
      }
    });
    await page.goto("/");
    await expect(page.locator('[data-path="/mock/home/Notes.txt"]')).toBeVisible();
    await gotoTools(page);

    await page.locator(`[data-path="${TOOLS}/app.exe"]`).click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    const item = menu(page).getByText("以管理员身份运行", { exact: true });
    await expect(item).toBeVisible();
    // 点击不报错（mock open_as_admin 成功）
    await item.click();
    await expect(menu(page)).toBeHidden();
    await expect(page.locator("[data-toast]")).toHaveCount(0);

    await page.locator(`[data-path="${TOOLS}/notes.txt"]`).click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByText("以管理员身份运行")).toHaveCount(0);
  });
});
