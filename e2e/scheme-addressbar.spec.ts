import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.39 地址栏 scheme 输入回归：smb://、nfs:// 此前未进 Toolbar 提交的 scheme
 * 白名单（只有 sftp/http/tags），输入被 resolvePath 当相对路径拼进当前目录
 * 且 // 被归一成 \（用户实测截图：`F:\…\smb:\172.20.214.44`）。
 * 修复后 scheme 输入直通导航；mock 后端对未知虚拟路径抛 `ENOENT: <原始路径>`，
 * 状态栏错误文本保留 scheme 原样即证明未被拼接。
 */
test.describe("地址栏 scheme 输入（v0.39 回归）", () => {
  test.beforeEach(async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await expect(page.locator("[data-path]").first()).toBeVisible();
  });

  async function typeAddress(page: import("@playwright/test").Page, text: string) {
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill(text);
    await addr.press("Enter");
  }

  test("smb:// 输入不被拼进当前目录", async ({ page }) => {
    await typeAddress(page, "smb://172.20.214.44");
    const bar = page.locator("[data-statusbar]");
    await expect(bar.getByText(/smb:\/\/172\.20\.214\.44/)).toBeVisible();
    // 反向断言：拼接后的坏路径形态（smb:\）绝不可见
    await expect(page.getByText(/smb:\\/)).toHaveCount(0);
  });

  test("nfs:// 输入不被拼进当前目录", async ({ page }) => {
    await typeAddress(page, "nfs://192.0.2.1/srv/nfs");
    const bar = page.locator("[data-statusbar]");
    await expect(bar.getByText(/nfs:\/\/192\.0\.2\.1\/srv\/nfs/)).toBeVisible();
    await expect(page.getByText(/nfs:\\/)).toHaveCount(0);
  });
});

/**
 * v0.66 回归：Ctrl/⌘+L 聚焦地址栏。输入框挂在编辑前 hidden 的 form 里，聚焦原先挂在
 * rAF 里，App 整树重渲染较长时会落在 React 提交之前——focus() 对 hidden 元素是空操作，
 * 地址栏展开了却打不了字。退出编辑后焦点还会在输入框上多留一帧（浏览器对刚
 * display:none 的聚焦元素的焦点修正要等下一帧），紧跟着的 Ctrl/⌘+L 被全局快捷键当成
 * 「正在输入」而忽略，地址栏再也叫不出来。
 * locator.fill 自己会聚焦元素、证明不了快捷键生效，这里只断言 document.activeElement。
 */
test.describe("地址栏 Ctrl/⌘+L 聚焦（v0.66 回归）", () => {
  const MOD = process.platform === "darwin" ? "Meta" : "Control";
  const addrFocused = (page: import("@playwright/test").Page) =>
    page.evaluate(() => document.activeElement?.id === "rdir-addr-input");

  test.beforeEach(async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await expect(page.locator("[data-path]").first()).toBeVisible();
  });

  test("连按 Ctrl/⌘+L、Esc 退出：每次都拿到焦点，退出即移走", async ({ page }) => {
    const input = page.locator("#rdir-addr-input");
    await expect(input).toBeHidden();
    for (let round = 0; round < 4; round++) {
      await page.keyboard.press(`${MOD}+l`);
      await expect.poll(() => addrFocused(page)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(input).toBeHidden();
      await expect.poll(() => addrFocused(page)).toBe(false);
    }
  });

  test("回车导航退出后，Ctrl/⌘+L 再次聚焦且能直接改写", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    await expect.poll(() => addrFocused(page)).toBe(true);
    await page.keyboard.type("/mock/home/Documents");
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-path="/mock/home/Documents/readme.md"]')).toBeVisible();
    await expect.poll(() => addrFocused(page)).toBe(false);

    await page.keyboard.press(`${MOD}+l`);
    await expect.poll(() => addrFocused(page)).toBe(true);
    // 快捷键聚焦后全选：直接输入即替换整条路径
    await page.keyboard.type("/mock/home");
    await expect(page.locator("#rdir-addr-input")).toHaveValue("/mock/home");
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-path="/mock/home/Notes.txt"]')).toBeVisible();
  });
});
