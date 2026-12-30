import { test, expect, type Page } from "@playwright/test";
import { disablePreview, installTauriMock } from "./tauri-mock";

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const tagRow = (page: Page, id: string) => page.locator(`[data-tag-drop-id="${id}"]`);
const readTags = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("rfm.tags") ?? "{}") as Record<string, string[]>);

/** 合成 HTML5 dragstart → window dragover → window drop → dragend（同 smoke 的拖放用例链路） */
async function dragToTag(page: Page, srcSelector: string, tagId: string): Promise<boolean> {
  return page.evaluate(
    async ({ srcSelector, tagId }) => {
      const src = document.querySelector(srcSelector);
      const dst = document.querySelector(`[data-tag-drop-id="${tagId}"]`);
      if (!src || !dst) throw new Error(`drag source/target missing: ${srcSelector} -> ${tagId}`);
      const dt = new DataTransfer();
      src.dispatchEvent(
        new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
      const r = dst.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
      };
      window.dispatchEvent(new DragEvent("dragover", init));
      // 等 React 提交原生 window 监听里 setState 的渲染，再读高亮属性
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const highlighted = dst.hasAttribute("data-tag-drop-active");
      window.dispatchEvent(new DragEvent("drop", init));
      src.dispatchEvent(new DragEvent("dragend", init));
      return highlighted;
    },
    { srcSelector, tagId },
  );
}

test.beforeEach(async ({ page }) => {
  await disablePreview(page);
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  // 启动闪屏 fixed inset-0，存在时会挡住 document.elementFromPoint 命中标签
  await expect(page.locator('[class*="z-[9999]"]')).toHaveCount(0);
});

test.describe("左侧标签拖拽添加", () => {
  test("文件拖到标签：悬停高亮、计数/提示/持久化/标签视图更新，源文件仍在", async ({ page }) => {
    const highlighted = await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "red");
    expect(highlighted).toBe(true);

    await expect(tagRow(page, "red")).toContainText("1");
    await expect(tagRow(page, "red")).toHaveAttribute("title", /（1 项）/);
    await expect(page.locator("[data-toast]")).toContainText("已添加 1 项到「红色」");
    expect(await readTags(page)).toEqual({ [`${HOME}/Notes.txt`]: ["red"] });
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    await tagRow(page, "red").click();
    await expect(page.locator(`[data-tag-path="${HOME}/Notes.txt"]`)).toBeVisible();
  });

  test("多选文件夹+文件拖到标签；重复投放幂等", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ modifiers: [MOD] });
    await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "orange");
    await expect(tagRow(page, "orange")).toContainText("2");
    await expect(page.locator("[data-toast]")).toContainText("已添加 2 项到「橙色」");

    const expected = {
      [`${HOME}/Documents`]: ["orange"],
      [`${HOME}/Notes.txt`]: ["orange"],
    };
    expect(await readTags(page)).toEqual(expected);

    await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "orange");
    await expect(page.locator("[data-toast]")).toContainText("所选项目已在「橙色」中");
    await expect(tagRow(page, "orange")).toContainText("2");
    expect(await readTags(page)).toEqual(expected);
  });

  test("收起侧栏为图标栏后圆点仍可投放，并保留已有标签", async ({ page }) => {
    await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "red");
    await expect(page.locator("[data-toast]")).toContainText("已添加 1 项到「红色」");
    await page.getByTestId("sidebar-collapse-toggle").click();
    await expect(page.locator('[data-sidebar]')).toHaveAttribute("data-collapsed", "");
    // 等宽度过渡（200ms）动画真正结束再取圆点坐标投放，避免过渡中段坐标漂移导致 CI 偶发
    await page.locator('[data-sidebar]').evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))),
    );
    const highlighted = await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "blue");
    expect(highlighted).toBe(true);
    await expect(page.locator("[data-toast]")).toContainText("已添加 1 项到「蓝色」");
    expect(await readTags(page)).toEqual({ [`${HOME}/Notes.txt`]: ["red", "blue"] });
  });
});
