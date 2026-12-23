import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 中央操作气泡卡片（App.tsx clipboardTip，data-toast-card）回归。
 *
 * 背景：v0.53「操作气泡 iOS 卡片化」（7fec1c1）带出三处回退——
 * 1. 写死 min-w-56：短文案（已复制）右侧大片留白，而 info 变体反而丢了 max-w；
 * 2. 图标槽写死 Tailwind 色板（blue/amber/emerald）、边框改中性灰：换主题/转调色盘不跟随
 *    （改版前边框是 border-primary/25）；
 * 3. shadow-xl 换成主题阴影 --shadow（下偏 12px 的大模糊）：白卡浮在浅色界面轮廓几乎不可见。
 * 现状：宽度贴合内容、长文案到 max-w 折行；配色取主题 token；贴边阴影恒在 + 主题阴影垫底。
 */

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

const toastRoot = (page: Page) => page.locator("[data-toast]");
const card = (page: Page) => page.locator("[data-toast-card]");
/** 圆形图标槽（卡片首个子元素） */
const iconSlot = (page: Page) => card(page).locator(":scope > span").first();

/** 选中一个条目按复制 → 「已复制」气泡（kind=copy） */
async function copyToast(page: Page) {
  await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
  await page.keyboard.press(`${MOD}+c`);
  await expect(toastRoot(page)).toContainText("已复制");
}

/** 卡片的宽度上限（px）：max-w-[min(70vw,36rem)] 按当前视口与根字号折算 */
async function widthCapPx(page: Page): Promise<number> {
  return page.evaluate(() => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return Math.min(window.innerWidth * 0.7, 36 * rem);
  });
}

test.describe("操作气泡卡片", () => {
  test("短文案贴合内容：不再有最小宽度（「已复制」右侧不再留白）", async ({ page }) => {
    await copyToast(page);
    const box = (await card(page).boundingBox())!;
    // 旧实现 min-w-56 ≈ 210–224px（zoom 折算后更宽）；「已复制」3 字 + 图标的贴合宽度远小于此
    expect(box.width).toBeLessThan(190);
    // 且未折行（单行高度）
    const text = card(page).locator(":scope > span").last();
    const lineHeight = await text.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await text.boundingBox())!.height).toBeLessThan(lineHeight * 1.6);
  });

  test("长文案到上限折行：不撑满窗口、不截断（仅保存的长显示名）", async ({ page }) => {
    const longName = "很长的服务器显示名称用于验证提示气泡的宽度上限与自动折行".repeat(4);
    await page.getByRole("button", { name: "测试机" }).click();
    await expect(page.getByText("SFTP 连接", { exact: true })).toBeVisible();
    await page.locator('input[placeholder*="user@host"]').first().fill(longName);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(toastRoot(page)).toContainText("已保存");

    const box = (await card(page).boundingBox())!;
    const vw = await page.evaluate(() => window.innerWidth);
    // 应用有根 zoom（默认字号 > 16px 基准），bounding box 是视觉尺寸、与 CSS 上限差一个
    // 折算系数——按行为断言：明显宽于短文案（顶到上限附近）、但远不撑满窗口
    expect(box.width).toBeGreaterThan(400);
    expect(box.width).toBeLessThan(vw * 0.8);
    // 文字换行：文本块高度明显超过单行
    const text = card(page).locator(":scope > span").last();
    const lineHeight = await text.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await text.boundingBox())!.height).toBeGreaterThan(lineHeight * 2);
    // 全文在 DOM 里完整存在（折行而非截断）
    await expect(card(page)).toContainText(longName);
  });

  test("调色盘同步：图标槽取主题 token（v0.54 起卡片无边框），改 token 即跟随", async ({ page }) => {
    const setVar = (name: string, value: string) =>
      page.evaluate(([n, v]) => document.documentElement.style.setProperty(n, v), [name, value]);
    const readSlot = () =>
      page.evaluate(() => {
        const slot = document.querySelector("[data-toast-card] > span") as HTMLElement;
        return getComputedStyle(slot).color;
      });

    // copy → 主色：把主色改成红色，图标槽文字色跟着变
    await copyToast(page);
    await setVar("--primary", "oklch(0.7 0.19 25)");
    expect(await readSlot()).toBe("oklch(0.7 0.19 25)");
    // v0.54 去边框回归：卡片不得再出现边缘线（此前 info 蓝边 border-primary/25）
    expect(
      await page.evaluate(
        () =>
          getComputedStyle(
            document.querySelector("[data-toast-card]") as HTMLElement,
          ).borderTopWidth,
      ),
    ).toBe("0px");

    // cut → 文件夹色 --folder：只认自己的 token（主色恢复默认蓝，文件夹色改成绿色）
    await setVar("--primary", "oklch(0.55 0.14 235)");
    await setVar("--folder", "oklch(0.8 0.15 120)");
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await page.keyboard.press(`${MOD}+x`);
    await expect(toastRoot(page)).toContainText("已剪切");
    expect(await iconSlot(page).evaluate((el) => getComputedStyle(el).color)).toBe("oklch(0.8 0.15 120)");

    // paste → 成功色 --ok：复制文件粘进 Documents（无同名，不弹冲突），气泡走 ok 槽
    await setVar("--ok", "oklch(0.75 0.16 200)");
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press(`${MOD}+c`);
    await expect(toastRoot(page)).toContainText("已复制");
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`, { timeout: 10_000 });
    await page.keyboard.press(`${MOD}+v`);
    await expect(toastRoot(page)).toContainText("已粘贴");
    expect(await iconSlot(page).evaluate((el) => getComputedStyle(el).color)).toBe("oklch(0.75 0.16 200)");
  });

  test("粘贴接入进度帧：成功态由左下角任务面板承担，不再另弹「已粘贴」气泡", async ({ page }) => {
    await page.evaluate(() => sessionStorage.setItem("rdir-e2e-transfer-progress", "1"));
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press(`${MOD}+c`);
    await expect(toastRoot(page)).toContainText("已复制");
    // 等「已复制」气泡消失，避免与粘贴后的断言混淆
    await expect(toastRoot(page)).toHaveCount(0, { timeout: 2000 });
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`, { timeout: 10_000 });
    await page.keyboard.press(`${MOD}+v`);

    const panel = page.locator("[data-task-panel]");
    await expect(panel).toBeVisible();
    const status = panel.locator('[data-task-status="success"]');
    await expect(status).toContainText("成功");
    await expect(status).toContainText("100%");
    await expect(panel).toContainText("复制完成");
    // 成功反馈已并入进度面板：不再同时弹出「已粘贴」气泡
    await expect(toastRoot(page)).toHaveCount(0);
  });

  test("边缘阴影：贴边阴影恒在，主题阴影垫底且随调色盘预设（含 none）", async ({ page }) => {
    await copyToast(page);
    const shadows = () =>
      page.evaluate(() => {
        const c = document.querySelector("[data-toast-card]") as HTMLElement;
        return {
          edge: getComputedStyle(c).boxShadow,
          theme: getComputedStyle(c, "::before").boxShadow,
        };
      });
    const s1 = await shadows();
    // 卡片自身三层贴边投影（1px / 4px / 14px）
    expect(s1.edge).not.toBe("none");
    expect(s1.edge.split("rgb").length - 1).toBeGreaterThanOrEqual(3);
    // 默认主题阴影「轻」：rgba(15, 23, 42, 0.16) 0 12px 32px
    expect(s1.theme).toContain("12px 32px");

    // 调色盘阴影预设改为「无」：主题阴影层消失，但贴边阴影必须还在
    // （--shadow: none 若与边缘层同写一条 box-shadow 会整条失效——这正是分层的原因）
    await page.evaluate(() => document.documentElement.style.setProperty("--shadow", "none"));
    const s2 = await shadows();
    expect(s2.theme).toBe("none");
    expect(s2.edge).toBe(s1.edge);

    // 改回主题阴影（换一个预设）→ 垫底层跟随
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--shadow", "0 16px 40px rgba(0, 0, 0, 0.35)"),
    );
    const s3 = await shadows();
    expect(s3.theme).toContain("16px 40px");
    expect(s3.edge).toBe(s1.edge);
  });
});
