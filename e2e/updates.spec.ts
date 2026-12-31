import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.72 设置伪标签 + 关于内更新日志 端到端回归。
 * - 设置是标签栏里的伪标签：全屏占满标签栏下方内容区，切走再切回状态不丢，X 关闭；
 * - 关于 → 更新日志：内置最近 5 版、加载更多走缓存的完整 CHANGELOG.md、NEW 徽标已读持久化。
 */
const HOME = "/mock/home";
const SETTINGS_TAB = '[data-utility-tab="settings"]';
const SETTINGS_VIEW = "[data-settings-view]";

/** 让 web 版应用版本与实际发版一致（mock 默认 0.11.0 会把 0.72 版本当「未来版本」过滤掉） */
async function mockAppVersion(page: Page, version = "0.73.1") {
  await page.addInitScript((ver) => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => unknown };
    };
    const orig = w.__TAURI_INTERNALS__.invoke.bind(w.__TAURI_INTERNALS__);
    w.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "plugin:app|version") return Promise.resolve(ver);
      return orig(cmd, args);
    };
  }, version);
}

async function boot(page: Page) {
  await installTauriMock(page);
  await mockAppVersion(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  await expect(page.locator('div[class*="z-[9999]"]')).toHaveCount(0, { timeout: 5000 });
}

test.describe("v0.72 设置伪标签", () => {
  test("设置全屏打开、占满标签栏下方，切标签保活，可关闭", async ({ page }) => {
    await boot(page);
    await page.getByTitle("设置（快捷键录制）").click();
    const view = page.locator(SETTINGS_VIEW);
    await expect(view).toBeVisible();
    await expect(page.locator(SETTINGS_TAB)).toHaveAttribute("data-tab-active", "true");

    // 占满标签栏下方整个内容区（不再有 720×600 弹窗与遮罩）
    const tabBar = await page.locator("[data-utility-tab]").evaluate((el) => {
      const bar = el.closest("div.relative.flex") as HTMLElement;
      return { bottom: bar.getBoundingClientRect().bottom, height: bar.getBoundingClientRect().height };
    });
    const box = (await view.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.y).toBeGreaterThanOrEqual(tabBar.bottom - 1);
    expect(box.y).toBeLessThanOrEqual(tabBar.bottom + 2);
    expect(box.height).toBeGreaterThan(vp.height - tabBar.bottom - 4);
    expect(box.width).toBeGreaterThanOrEqual(vp.width - 2);
    // 文件工作区被隐藏（不是卸载：DOM 仍在，只是 display:none）
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeHidden();

    // 选中一个设置分区后切到真实标签，再切回来：分区高亮状态保持
    await page.getByRole("button", { name: "预览", exact: true }).click();
    await page.locator('[data-tab-idx="0"]').click();
    await expect(view).toBeHidden();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator(SETTINGS_TAB)).not.toHaveAttribute("data-tab-active", "true");

    await page.locator(SETTINGS_TAB).click();
    await expect(view).toBeVisible();
    await expect(
      page.locator(SETTINGS_VIEW).getByRole("button", { name: "预览", exact: true }),
    ).toHaveClass(/bg-accent/);

    // Esc 不再关闭设置
    await page.keyboard.press("Escape");
    await expect(view).toBeVisible();

    // 标签上的 X 关闭设置，回到文件视图；设置标签从栏中消失
    await page.locator("[data-utility-tab-close]").click();
    await expect(page.locator(SETTINGS_TAB)).toHaveCount(0);
    await expect(view).toHaveCount(0);
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  });

  test("设置标签激活时文件操作类快捷键不作用于后台窗格", async ({ page }) => {
    await boot(page);
    // 先选中文件
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.getByTitle("设置（快捷键录制）").click();
    await expect(page.locator(SETTINGS_VIEW)).toBeVisible();
    await page.keyboard.press("Delete");
    await expect(page.locator("[data-app-confirm], [data-confirm-delete]")).toHaveCount(0);
    // 切回文件标签后 Delete 仍可用（设置伪标签留在栏里）
    await page.locator('[data-tab-idx="0"]').click();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator(SETTINGS_TAB)).toBeVisible();
  });
});

test.describe("v0.72 关于 → 更新日志", () => {
  const REMOTE_MD = `# 更新日志

## v0.99.0 (2027-01-01)

> 尚未发布的未来版本不应出现在当前版本列表中。

- **新增：未来功能**：x。

## v0.67.0 (2026-12-28)

> 第六个版本（远程加载）。

### 新增
- **远程条目**：来自完整 CHANGELOG 缓存。

### 修复
- **远程修复**：已修复。

## v0.66.0 (2026-12-27)

> 第七个版本。

### 优化
- **远程优化**：更快。
`;

  test("内置最近 5 版；加载更多走缓存、每次 5 个，过滤未来版本", async ({ page }) => {
    await boot(page);
    let requests = 0;
    await page.route("**/CHANGELOG.md", async (route) => {
      requests += 1;
      await route.fulfill({
        status: 200,
        contentType: "text/plain; charset=utf-8",
        body: REMOTE_MD,
      });
    });

    await page.getByTitle("设置（快捷键录制）").click();
    await page.getByRole("button", { name: "关于", exact: true }).click();
    const view = page.locator(SETTINGS_VIEW);
    await expect(view.getByText("更新日志", { exact: true })).toBeVisible();
    for (const v of ["0.73.1", "0.73.0", "0.72.0", "0.71.0", "0.70.0"]) {
      await expect(view.locator(`[data-changelog-version="${v}"]`)).toBeVisible();
    }
    await expect(view.locator('[data-changelog-version="0.69.0"]')).toHaveCount(0);
    // 最新版本默认展开，可见摘要/分类
    await expect(view.locator('[data-changelog-version="0.73.1"]')).toContainText("滚轮翻页");

    await view.getByRole("button", { name: /加载更多/ }).click();
    await expect(view.locator('[data-changelog-version="0.67.0"]')).toBeVisible();
    await expect(view.locator('[data-changelog-version="0.66.0"]')).toBeVisible();
    // 未来版本（0.99.0）被过滤
    await expect(view.locator('[data-changelog-version="0.99.0"]')).toHaveCount(0);
    expect(requests).toBe(1);
    // 写入本地缓存（原始 markdown）
    const cached = await page.evaluate(() => localStorage.getItem("rfm.changelog-remote-v1"));
    expect(cached).toContain("v0.67.0");
    // 全部加载完隐藏加载更多
    await expect(view.getByRole("button", { name: /加载更多/ })).toHaveCount(0);
    await expect(view.getByText("已显示全部版本")).toBeVisible();

    // 关闭再打开设置：再次点加载更多直接命中缓存，不再发网络请求
    await page.locator("[data-utility-tab-close]").click();
    await page.getByTitle("设置（快捷键录制）").click();
    await page.getByRole("button", { name: "关于", exact: true }).click();
    await view.getByRole("button", { name: /加载更多/ }).click();
    await expect(view.locator('[data-changelog-version="0.67.0"]')).toBeVisible();
    expect(requests).toBe(1);
  });

  test("NEW 徽标：晚于上次已读版本的新版本标 NEW，打开关于后记为已读", async ({ page }) => {
    await boot(page);
    // 模拟「上次已读到 0.72.0」：在首次打开设置（ChangelogList 挂载）之前写入
    await page.evaluate(() => localStorage.setItem("rfm.changelog-seen-version", "0.72.0"));

    await page.getByTitle("设置（快捷键录制）").click();
    await page.getByRole("button", { name: "关于", exact: true }).click();
    const view = page.locator(SETTINGS_VIEW);
    const badge = (v: string) =>
      view.locator(`[data-changelog-version="${v}"] [data-changelog-new="true"]`);
    await expect(badge("0.73.1")).toHaveCount(1);
    await expect(badge("0.73.0")).toHaveCount(1);
    await expect(badge("0.72.0")).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("rfm.changelog-seen-version")))
      .toBe("0.73.1");

    // 重新加载后：0.73.1 不再标 NEW
    await page.reload();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator('div[class*="z-[9999]"]')).toHaveCount(0, { timeout: 5000 });
    await page.getByTitle("设置（快捷键录制）").click();
    await page.getByRole("button", { name: "关于", exact: true }).click();
    await expect(badge("0.73.1")).toHaveCount(0);
  });
});
