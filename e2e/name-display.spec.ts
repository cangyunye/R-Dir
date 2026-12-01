import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.52.1 名称展示优化回归：
 * 1) 详情/树形列表：名称被省略号截断时，悬停 1 秒在**同一行**浮出完整名
 *    （fixed 浮层坐标按根 zoom × 窗格 zoom 折算，默认字号 15px 即 1.15385×）；
 * 2) 大图标：重命名框向右扩出格子后压在其他图标文件名之上（项 z-30 + 不透明底）；
 * 3) 详情/树形：重命名框按内容扩宽到行尾，长名完整可见并盖住大小/修改时间列。
 */
const DIR = "/mock/longnames";
const CN_NAME = "超长文件名悬停与重命名完整展示测试".repeat(3) + ".txt";
const CN_PATH = `${DIR}/${CN_NAME}`;
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const ASCII_NAME = "A".repeat(96) + ".txt";
const ASCII_PATH = `${DIR}/${ASCII_NAME}`;
const TREE_NAME = "B".repeat(130) + ".txt";
const TREE_PATH = `${DIR}/${TREE_NAME}`;

/** 开屏 splash（z-9999，1100ms 后卸载）会吞掉 hover/mousedown，交互前必须等它消失 */
async function waitSplashGone(page: Page) {
  await expect(page.locator('div[class*="z-[9999]"]')).toHaveCount(0, { timeout: 5000 });
}

async function gotoLongNames(page: Page) {
  await page.locator("[data-pathbar-edit]").first().click();
  const addr = page.locator("#rdir-addr-input");
  await addr.fill(DIR);
  await addr.press("Enter");
  await expect(page.locator(`[data-path="${CN_PATH}"]`)).toBeVisible();
}

/** 背景是否不透明（基础 Input 是 bg-transparent / dark:bg-input/30，扩宽后必须盖住底下列） */
async function bgOpaque(locator: import("@playwright/test").Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const bg = getComputedStyle(el).backgroundColor;
    return bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)";
  });
}

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator("[data-path]").first()).toBeVisible();
  await waitSplashGone(page);
  await gotoLongNames(page);
});

test("详情列表：截断名悬停在同一行浮出完整名", async ({ page }) => {
  const row = page.locator(`[data-path="${CN_PATH}"]`).first();
  const name = row.locator("span", { hasText: CN_NAME }).first();
  await expect(name).toBeVisible();
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

  const nb = (await name.boundingBox())!;
  await page.mouse.move(nb.x + 20, nb.y + nb.height / 2);
  const tip = page.locator("[data-name-tip]");
  await expect(tip).toBeVisible({ timeout: 3000 });
  await expect(tip).toHaveText(CN_NAME);

  const tb = (await tip.boundingBox())!;
  expect(Math.abs(tb.x - nb.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(tb.y - nb.y)).toBeLessThanOrEqual(3);

  await page.mouse.move(5, 5);
  await expect(tip).toHaveCount(0);
});

test("详情列表：根 zoom × 窗格 zoom（右窗格 1.2×）悬停仍落在同一行", async ({ page }) => {
  // 用户实测场景：字号 16（根 zoom 1.23）× 右窗格 Ctrl+滚轮 1.2 → 有效 1.48。
  // v0.52.0 的 nameTip 把视觉坐标直写 fixed left/top，被再放大一次后偏到下一行。
  await page.setViewportSize({ width: 2560, height: 900 });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("rfm.ui-font", "16");
      localStorage.setItem("rfm.ui-font-migrated-v080", "1");
    } catch {
      /* ignore */
    }
  });
  await page.reload();
  await expect(page.locator('[data-path="/mock/home/Notes.txt"]')).toBeVisible();
  await waitSplashGone(page);
  await gotoLongNames(page);

  await page.keyboard.press(`${MOD}+Backslash`);
  await page.keyboard.press(`${MOD}+Shift+Backslash`);
  await page.waitForTimeout(500);
  const panes = page.locator("[data-pane-id]");
  const boxes = [];
  for (let i = 0; i < (await panes.count()); i++) boxes.push(await panes.nth(i).boundingBox());
  let right = 0;
  for (let i = 1; i < boxes.length; i++) if ((boxes[i]?.x ?? 0) > (boxes[right]?.x ?? 0)) right = i;
  const pane = panes.nth(right);
  const body = pane.locator("[data-filelist-body]");
  const lb = (await body.boundingBox())!;
  await page.mouse.move(lb.x + lb.width / 2, lb.y + 40);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await page.waitForTimeout(400);

  const row = pane.locator(`[data-path="${CN_PATH}"]`).first();
  await expect(row).toContainText(CN_NAME.slice(0, 6));
  const ratio = await row.evaluate((el) => {
    const r = el as HTMLElement;
    return r.getBoundingClientRect().width / r.offsetWidth;
  });
  expect(ratio).toBeGreaterThan(1.3); // 确认根 zoom × 窗格 zoom 已叠加
  const name = row.locator("span.truncate").first();
  const nb = (await name.boundingBox())!;
  await page.mouse.move(nb.x + 20, nb.y + nb.height / 2);
  const tip = page.locator("[data-name-tip]");
  await expect(tip).toBeVisible({ timeout: 3000 });
  const tb = (await tip.boundingBox())!;
  expect(Math.abs(tb.x - nb.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(tb.y - nb.y)).toBeLessThanOrEqual(3);
});

test("详情列表：重命名框按内容扩宽、完整显示并盖住大小/时间列", async ({ page }) => {
  const row = page.locator(`[data-path="${CN_PATH}"]`).first();
  await row.click();
  await page.keyboard.press("F2");
  const input = row.locator("input");
  await expect(input).toBeVisible();
  await page.waitForTimeout(300); // 等 useLayoutEffect 量宽落位

  const m = await input.evaluate((el) => {
    const rowEl = el.closest("[data-path]") as HTMLElement;
    const cell = el.parentElement as HTMLElement;
    const ir = el.getBoundingClientRect();
    const rr = rowEl.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    const body = el.closest("[data-filelist-body]") as HTMLElement;
    return {
      inputW: ir.width,
      cellW: cr.width,
      rowW: rr.width,
      inputRight: ir.right,
      rowRight: rr.right,
      overflow: el.scrollWidth - el.clientWidth,
      zIndex: getComputedStyle(el).zIndex,
      bodyOverflowX: body.scrollWidth - body.clientWidth,
    };
  });
  // 名称完整可见：不再有框内横向溢出
  expect(m.overflow).toBeLessThanOrEqual(1);
  // 框越过名称列（盖住大小/修改时间），但不顶出行横向滚动
  expect(m.inputW).toBeGreaterThan(m.cellW + 40);
  expect(m.inputRight).toBeLessThanOrEqual(m.rowRight + 1);
  expect(m.bodyOverflowX).toBeLessThanOrEqual(1);
  expect(m.zIndex).toBe("20");
  expect(await bgOpaque(input)).toBe(true);
});

test("树形列表：悬停同排完整名 + 重命名框撑满行且压住右侧内容", async ({ page }) => {
  await page.keyboard.press("Alt+3");
  // 树形行没有大小/时间列，名称可用的横向空间就是整行；用超过行宽的 B 长名
  // 验证「截断 → 悬停同排完整名」。重命名框能扩到行尾（树形已无更多可盖的列）。
  const row = page.locator(`[data-path="${TREE_PATH}"]`).first();
  await expect(row).toBeVisible();

  const name = row.locator("span", { hasText: TREE_NAME }).first();
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const nb = (await name.boundingBox())!;
  await page.mouse.move(nb.x + 20, nb.y + nb.height / 2);
  const tip = page.locator("[data-name-tip]");
  await expect(tip).toBeVisible({ timeout: 3000 });
  await expect(tip).toHaveText(TREE_NAME);
  const tb = (await tip.boundingBox())!;
  expect(Math.abs(tb.x - nb.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(tb.y - nb.y)).toBeLessThanOrEqual(3);
  await page.mouse.move(5, 5);
  await expect(tip).toHaveCount(0);

  await row.click();
  await page.keyboard.press("F2");
  const input = row.locator("input");
  await expect(input).toBeVisible();
  await page.waitForTimeout(300);
  const m = await input.evaluate((el) => {
    const rowEl = el.closest("[data-path]") as HTMLElement;
    const ir = el.getBoundingClientRect();
    const rr = rowEl.getBoundingClientRect();
    const body = el.closest("[data-filelist-body]") as HTMLElement | null;
    return {
      value: el.value,
      inputW: ir.width,
      inputLeft: ir.left,
      inputRight: ir.right,
      rowRight: rr.right,
      zIndex: getComputedStyle(el).zIndex,
      bodyOverflowX: body ? body.scrollWidth - body.clientWidth : 0,
    };
  });
  expect(m.value).toBe(TREE_NAME);
  // 框撑到行尾（只剩 ~6px 余量），不产生横向滚动，并处于覆盖层级
  expect(m.inputRight).toBeLessThanOrEqual(m.rowRight + 1);
  expect(m.rowRight - m.inputRight).toBeLessThanOrEqual(14);
  expect(m.inputW).toBeGreaterThan(500);
  expect(m.bodyOverflowX).toBeLessThanOrEqual(1);
  expect(m.zIndex).toBe("20");
  expect(await bgOpaque(input)).toBe(true);
});

test("大图标：重命名框压在其他图标文件名之上", async ({ page }) => {
  await page.keyboard.press("Alt+2");
  const item = page.locator(`[data-grid-item][data-path="${ASCII_PATH}"]`).first();
  await expect(item).toBeVisible();
  // 慢速双击（单击选中，450ms~3s 内再次单击）进入重命名
  await item.click();
  await page.waitForTimeout(600);
  await item.click();
  const input = item.locator("input");
  await expect(input).toBeVisible();
  await page.waitForTimeout(300);

  // 取 DOM 顺序在后面的同排图标：其文件名与扩宽后的输入框重叠，
  // 命中测试必须落到输入框（此前后绘制的图标文件名会盖住输入框）。
  const hit = await input.evaluate((el) => {
    const itemEl = el.closest("[data-grid-item]") as HTMLElement;
    const ir = el.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    const all = [...document.querySelectorAll("[data-grid-item]")] as HTMLElement[];
    const later = all.slice(all.indexOf(itemEl) + 1).filter((n) => {
      const r = n.getBoundingClientRect();
      return r.left > itemRect.left && r.left < ir.right && r.top === itemRect.top;
    });
    const next = later[0];
    if (!next) return null;
    const label = (next.querySelector("span[title]") ?? next) as HTMLElement;
    const lr = label.getBoundingClientRect();
    const x = Math.max(lr.left + 2, Math.min(ir.right - 2, lr.left + lr.width / 2));
    const y = lr.top + lr.height / 2;
    const top = document.elementFromPoint(x, y) as HTMLElement | null;
    return {
      itemZ: getComputedStyle(itemEl).zIndex,
      topIsInput: top === el,
      topTag: top?.tagName ?? null,
    };
  });
  expect(hit).not.toBeNull();
  expect(hit!.itemZ).toBe("30");
  expect(hit!.topIsInput).toBe(true);
  expect(await bgOpaque(input)).toBe(true);
});
