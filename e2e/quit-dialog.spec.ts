import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.52.1 退出确认（保存会话布局？）footer 多语言单行回归：
 * - 三按钮在七种语言下都必须同一行（德文最长，此前 360px 卡片下折成两行）
 * - 取消 = 中性描边钮（不再是无边框 ghost）、不保存 = 红色描边（破坏性语义）
 * - 键位提示移到按钮下方 10px 副行，且提示行本身不折行溢出卡片
 */
const LANGS = [
  { code: "zh", menu: "应用菜单", quit: "退出" },
  { code: "zh-Hant", menu: "應用程式選單", quit: "結束" },
  { code: "en", menu: "App menu", quit: "Quit" },
  { code: "de", menu: "App-Menü", quit: "Beenden" },
  { code: "es", menu: "Menú de la app", quit: "Salir" },
  { code: "ja", menu: "アプリメニュー", quit: "終了" },
  { code: "pt", menu: "Menu do app", quit: "Sair" },
];

async function openQuitDialog(page: Page, menu: string, quit: string) {
  await page.getByTitle(menu).click();
  await page.getByRole("menuitem", { name: quit, exact: true }).click();
  const dlg = page.locator("[data-quit-dialog]");
  await expect(dlg).toBeVisible();
  return dlg;
}

test("退出确认 footer：七语言单行、取消有描边、不保存红色、键位提示不溢出", async ({ page }) => {
  await installTauriMock(page);
  // 字号 15（根 zoom 1.1538）+ 常见 1200px 窗宽：当前布局最严苛的组合
  await page.addInitScript(() => {
    try {
      localStorage.setItem("rfm.ui-font", "15");
      localStorage.setItem("rfm.ui-font-migrated-v080", "1");
    } catch {
      /* ignore */
    }
  });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto("/");
  await expect(page.locator('[data-path="/mock/home/Notes.txt"]')).toBeVisible();
  await expect(page.locator('div[class*="z-[9999]"]')).toHaveCount(0, { timeout: 5000 });

  for (const lang of LANGS) {
    await page.evaluate((c) => localStorage.setItem("rfm.language", c), lang.code);
    await page.reload();
    await expect(page.locator('[data-path="/mock/home/Notes.txt"]')).toBeVisible();
    // 开屏 splash z-9999 覆盖层 1100ms（会吞掉菜单点击）
    await expect(page.locator('div[class*="z-[9999]"]')).toHaveCount(0, { timeout: 5000 });

    const dlg = await openQuitDialog(page, lang.menu, lang.quit);
    const m = await dlg.evaluate((el) => {
      const footer = el.querySelector(".mt-4.flex") as HTMLElement;
      const hint = footer.nextElementSibling as HTMLElement;
      const card = el.getBoundingClientRect();
      const padR = parseFloat(getComputedStyle(el).paddingRight);
      const btns = [...footer.querySelectorAll("button")].map((b) => {
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return {
          text: (b.textContent ?? "").trim(),
          top: r.top,
          right: r.right,
          border: parseFloat(cs.borderTopWidth),
          color: cs.color,
        };
      });
      return {
        cardInnerRight: card.right - padR,
        tops: btns.map((b) => b.top),
        rights: btns.map((b) => b.right),
        borders: btns.map((b) => b.border),
        colors: btns.map((b) => b.color),
        texts: btns.map((b) => b.text),
        hintFits: hint.scrollWidth <= hint.clientWidth + 1,
      };
    });
    expect(m.texts, `${lang.code}: 三个按钮`).toHaveLength(3);
    // 三钮同一行
    expect(Math.max(...m.tops) - Math.min(...m.tops), `${lang.code}: 按钮同行`).toBeLessThanOrEqual(1);
    // 取消/不保存都有描边（取消此前 ghost 无边框）
    expect(m.borders[0], `${lang.code}: 取消有描边`).toBeGreaterThan(0);
    expect(m.borders[1], `${lang.code}: 不保存有描边`).toBeGreaterThan(0);
    // 不保存为红色语义（与中性取消不同色）
    expect(m.colors[1], `${lang.code}: 不保存红色`).not.toBe(m.colors[0]);
    // 按钮不越出卡片内缘
    expect(Math.max(...m.rights), `${lang.code}: 按钮不溢出`).toBeLessThanOrEqual(m.cardInnerRight + 1);
    // 键位提示行完整可见
    expect(m.hintFits, `${lang.code}: 键位提示单行`).toBe(true);
  }
});
