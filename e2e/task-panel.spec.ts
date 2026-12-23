import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.54 任务面板 + 快捷键一览 E2E。
 * 任务面板经 __RDIR_E2E_EMIT__ 事件桥直接投递 transfer-progress 帧
 * （后端事件此前无 e2e 覆盖；真传输流在 mock 里不产生帧）。
 */

const HOME = "/mock/home";

/** 向前端投递一条 transfer-progress 帧（mock 事件桥，信封由桥补齐） */
const emitTask = (page: Page, payload: Record<string, unknown>) =>
  page.evaluate((p) => (window as unknown as Record<string, unknown>).__RDIR_E2E_EMIT__!("transfer-progress", p), payload);

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

test.describe("任务面板（左下角浮动卡片）", () => {
  test("K1 进行中：无元数据退化为「复制中：a.zip」+ 字节行 + 取消可点", async ({ page }) => {
    await emitTask(page, {
      phase: "copy", label: "a.zip", doneFiles: 0, totalFiles: 1,
      fileDone: 512, fileTotal: 1024, done: false, id: "t1",
    });
    const panel = page.locator("[data-task-panel]");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("1 个任务");
    const row = page.locator("[data-task-row]");
    await expect(row).toContainText("复制中：a.zip");
    await expect(row).toContainText("512B / 1.0K");
    // 取消点击不抛错（cancel_transfer 桩内吞掉）
    await page.locator("[data-task-cancel]").click();
  });

  test("K2 完成帧：绿色成功状态列 + 100% 进度条 + 副文案「复制完成」，2 秒后整面板自动消失", async ({ page }) => {
    await emitTask(page, {
      phase: "copy", label: "a.zip", doneFiles: 1, totalFiles: 1,
      fileDone: 1024, fileTotal: 1024, done: true, id: "t1",
    });
    const row = page.locator("[data-task-row]");
    await expect(row).toContainText("复制完成");
    // v0.65 成功态：状态列绿色荧光字体 + 进度条保持并填满 100%
    const status = page.locator('[data-task-status="success"]');
    await expect(status).toContainText("成功");
    await expect(status).toContainText("100%");
    await expect(row).toHaveAttribute("data-task-state", "success");
    const style = await status.evaluate((el) => {
      const s = getComputedStyle(el);
      return { textShadow: s.textShadow, color: s.color };
    });
    expect(style.textShadow).not.toBe("none");
    const fill = page.locator("[data-task-progress-fill]");
    await expect(fill).toBeVisible();
    expect(await fill.evaluate((el) => (el as HTMLElement).style.width)).toBe("100%");
    // 完成行停留 2s 后清除；面板无任务即卸载
    await expect(page.locator("[data-task-panel]")).toHaveCount(0, { timeout: 3500 });
  });

  test("K3 多任务并发 + 失败态：计数与「下载失败」红色行", async ({ page }) => {
    await emitTask(page, {
      phase: "copy", label: "a.zip", doneFiles: 0, totalFiles: 1,
      fileDone: 100, fileTotal: 1024, done: false, id: "t1",
    });
    await emitTask(page, {
      phase: "download", label: "b.iso", doneFiles: 0, totalFiles: 1,
      fileDone: 0, fileTotal: 4096, done: false, id: "http://x/b.iso",
    });
    const panel = page.locator("[data-task-panel]");
    await expect(panel).toContainText("2 个任务");
    await expect(panel).toContainText("复制中：a.zip");
    await expect(panel).toContainText("下载中：b.iso");
    await emitTask(page, {
      phase: "download", label: "传输失败", doneFiles: 0, totalFiles: 1,
      fileDone: 0, fileTotal: 0, done: true, id: "http://x/b.iso",
    });
    await expect(panel).toContainText("下载失败");
    // 失败行停留 4s，运行中的复制行不受影响（仍是 2 行）
    await expect(page.locator("[data-task-row]")).toHaveCount(2);
    await expect(panel).toContainText("复制中：a.zip");
  });

  test("K4 折叠/展开：收起为小药丸再点回", async ({ page }) => {
    await emitTask(page, {
      phase: "move", label: "c.txt", doneFiles: 0, totalFiles: 1,
      fileDone: 0, fileTotal: 0, done: false, id: "t3",
    });
    await page.locator("[data-task-collapse]").click();
    await expect(page.locator('[data-task-collapsed="true"]')).toBeVisible();
    await expect(page.locator("[data-task-row]")).toHaveCount(0);
    await page.locator('[data-task-collapsed="true"]').click();
    await expect(page.locator("[data-task-row]")).toHaveCount(1);
  });
});

test.describe("快捷键一览", () => {
  test("K5 F1 打开、Esc 关闭；键位行就位", async ({ page }) => {
    await page.keyboard.press("F1");
    await expect(page.getByRole("heading", { name: "快捷键一览" })).toBeVisible();
    await expect(page.locator("[data-shortcut-row]").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "快捷键一览" })).toBeHidden();
  });

  test("K6 ⋮ 菜单「快捷键一览」入口可开", async ({ page }) => {
    await page.getByTitle("应用菜单").click();
    await page.getByRole("menuitem", { name: "快捷键一览" }).click();
    await expect(page.getByRole("heading", { name: "快捷键一览" })).toBeVisible();
  });
});
