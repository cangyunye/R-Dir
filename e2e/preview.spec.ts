import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * v0.28.0 预览栏 + 图文浏览模式 E2E（v0.41 一键开关）。
 *
 * 覆盖：启动一律不自动展开预览（忽略上次退出状态）、标题栏预览按钮一键全开/全关、
 * 空格拉出/收起、拉门头部「收起」/贴边把手、按类型预览
 * （图片原图 / 文本 / 文档首页卡 / 不支持类型信息卡）、浏览模式进出与导航选中同步。
 * 桩：preview_data 返回 1x1 PNG（e2e/tauri-mock.ts）。
 */

const HOME = "/mock/home";
const PICTURES = `${HOME}/Pictures`;
const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

/** 一键开启预览（标题栏按钮）：点击后拉门直接展开，无需二次操作 */
async function openPreview(page: import("@playwright/test").Page) {
  await page.getByTestId("preview-app-toggle").click();
  await expect(page.getByTestId("preview-drawer")).toHaveClass(/translate-x-0/);
}

/**
 * v0.64 表格调色盘断言工具。custom property 的 computed value 可能仍是 var() / color-mix() / oklch()，
 * 先经探针元素的 color 取到，再交给 canvas 2D 解析成 sRGB 8 位（fillStyle 自带色域映射），
 * 得到稳定可比的 "r,g,b,a"。
 */
async function srgbOf(page: import("@playwright/test").Page, cssColor: string): Promise<string> {
  return page.evaluate((c) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return `${r},${g},${b},${a}`;
  }, cssColor);
}

/** 探针取色：挂在 base 下读任意 CSS 颜色表达式的 computed color，读完即摘 */
async function probeCss(
  page: import("@playwright/test").Page,
  base: import("@playwright/test").Locator,
  cssColor: string,
): Promise<string> {
  const color = await base.evaluate((node, c) => {
    const probe = document.createElement("span");
    probe.style.color = c;
    node.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    return computed;
  }, cssColor);
  return srgbOf(page, color);
}

/** base 作用域内 var(--name) 解析后的 sRGB */
function probeVar(
  page: import("@playwright/test").Page,
  base: import("@playwright/test").Locator,
  name: string,
): Promise<string> {
  return probeCss(page, base, `var(${name})`);
}

/** 适配档浅色侧强调色的派生式（与 index.css ③ 一致）：主色压深 6%，保文字级对比度 */
const ADAPT_LIGHT_ACCENT = "color-mix(in oklab, var(--primary) 94%, black)";

/** WCAG 对比度；入参为 srgbOf 的输出 */
function contrast(a: string, b: string): number {
  const lum = (s: string) => {
    const [r, g, bl] = s.split(",").slice(0, 3).map(Number);
    const f = (v: number) => {
      const u = v / 255;
      return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(bl);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test.describe("预览栏（右侧拉门）", () => {
  test("P1 启动一律不自动展开预览；点标题栏按钮一键开启，点文件即预览", async ({ page }) => {
    // 无论上次退出时的状态如何，开屏不出现拉门/把手，按钮未激活
    await expect(page.getByTestId("preview-drawer")).toHaveCount(0);
    await expect(page.getByTestId("preview-handle")).toHaveCount(0);
    const toggle = page.getByTestId("preview-app-toggle");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    // 一键开启：拉门直接展开，选中文件立即预览
    await toggle.click();
    await expect(page.getByTestId("preview-drawer")).toHaveClass(/translate-x-0/);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await page.locator(`[data-path="${HOME}/photo.png"]`).click();
    await expect(page.getByTestId("preview-image").locator("img")).toHaveAttribute(
      "src",
      /data:image\/png;base64/,
    );
  });

  test("P1b 标题栏预览按钮一键全开/全关：窗体级，空格可直接重新拉起，跨标签保持", async ({ page }) => {
    await openPreview(page);
    const toggle = page.getByTestId("preview-app-toggle");
    // 关：拉门与把手整体消失
    await toggle.click();
    await expect(page.getByTestId("preview-drawer")).toHaveCount(0);
    await expect(page.getByTestId("preview-handle")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    // 关闭后空格 = 直接重新开启预览栏（不再是选中语义），选中保持不变
    await page.locator(`[data-path="${HOME}/photo.png"]`).click();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("preview-drawer")).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(`[data-path="${HOME}/photo.png"]`)).toHaveClass(/bg-selected/);
    // 一键全关再一键全开（无「再按空格」中间步骤）
    await toggle.click();
    await expect(page.getByTestId("preview-drawer")).toHaveCount(0);
    await toggle.click();
    await expect(page.getByTestId("preview-drawer")).toHaveClass(/translate-x-0/);
    // 窗体级状态：切到新标签后保持（不会「切换后又要打开」）
    await page.getByTitle("新建标签页").click();
    await expect(page.getByTestId("preview-drawer")).toBeVisible();
  });

  test("P1c 预览从未开启时按空格 = 直接开启预览栏并预览选中项（不再是选中语义）", async ({ page }) => {
    // 启动默认预览关闭（P1 已断言），选中文件后直接按空格：不经过任何按钮
    await page.locator(`[data-path="${HOME}/photo.png"]`).click();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("preview-drawer")).toBeVisible();
    // 预览跟随选中：photo.png 即时预览
    await expect(page.getByTestId("preview-image").locator("img")).toHaveAttribute(
      "src",
      /data:image\/png;base64/,
    );
    // 再按空格收起为贴边把手
    await page.keyboard.press("Space");
    await expect(page.getByTestId("preview-drawer")).toHaveClass(/translate-x-full/);
    await expect(page.getByTestId("preview-handle")).toBeVisible();
  });

  test("P2 空格 = 收起为贴边把手/拉出；头部「收起」与把手等效", async ({ page }) => {
    await openPreview(page);
    const drawer = page.getByTestId("preview-drawer");
    await page.locator(`[data-path="${HOME}/photo.png"]`).click();
    // 空格（行内放行 → 全局 togglePreview）= 收起为把手，选中保持不变
    await page.keyboard.press("Space");
    await expect(drawer).toHaveClass(/translate-x-full/);
    await expect(page.getByTestId("preview-handle")).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/photo.png"]`)).toHaveClass(/bg-selected/);
    // 空格不作为首字母拉起 QuickJump 搜索浮层（与预览键冲突的回归点）
    await expect(page.locator("[data-quickjump]")).toHaveCount(0);
    // 再按空格拉出；头部「收起」同样收起，点把手拉出
    await page.keyboard.press("Space");
    await expect(drawer).toHaveClass(/translate-x-0/);
    await drawer.getByTitle("收起（空格）").click();
    await expect(drawer).toHaveClass(/translate-x-full/);
    await page.getByTestId("preview-handle").click();
    await expect(drawer).toHaveClass(/translate-x-0/);
  });

  test("P3 选中图片 → 原图预览；选中文本 → 文本内容；未选中 → 占位", async ({ page }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/photo.png"]`).click();
    await expect(page.getByTestId("preview-image").locator("img")).toHaveAttribute(
      "src",
      /data:image\/png;base64/,
    );
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await expect(page.getByTestId("preview-text")).toContainText("R-Dir");
    // Notes.txt 桩内容来自虚拟 FS；断言文本区已渲染非空内容即可
    const drawer = page.getByTestId("preview-drawer");
    await expect(drawer).toContainText("Notes.txt");
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await expect(page.getByTestId("preview-placeholder")).toBeVisible();
  });

  test("P3c Esc 退出图片 / YAML / 表格预览：收起预览面板，不残留空白预览窗", async ({
    page,
  }) => {
    const drawer = page.getByTestId("preview-drawer");
    // 图片
    await openPreview(page);
    const photo = page.locator(`[data-path="${HOME}/photo.png"]`);
    await photo.click();
    await expect(page.getByTestId("preview-image")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/translate-x-full/);
    await expect(photo).not.toHaveClass(/bg-selected/);

    // YAML
    await page.getByTestId("preview-handle").click();
    await expect(drawer).toHaveClass(/translate-x-0/);
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/config");
    await addr.press("Enter");
    await page.locator('[data-path="/mock/config/app.yaml"]').click();
    await expect(page.getByTestId("preview-yaml")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/translate-x-full/);
    await expect(page.locator('[data-path="/mock/config/app.yaml"]')).not.toHaveClass(/bg-selected/);

    // 表格
    await page.getByTestId("preview-handle").click();
    await expect(drawer).toHaveClass(/translate-x-0/);
    await page.locator("[data-pathbar-edit]").first().click();
    await addr.fill("/mock/sheets");
    await addr.press("Enter");
    const xlsx = page.locator('[data-path="/mock/sheets/销售数据.xlsx"]');
    await xlsx.click();
    await expect(page.getByTestId("preview-sheet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/translate-x-full/);
    await expect(xlsx).not.toHaveClass(/bg-selected/);
  });

  test("P3b 预览文本可选中复制：右键应用内菜单（复制/全选），复制选区写入剪贴板", async ({ page }) => {
    // 授权剪贴板读取，断言右键「复制」落盘的是选区文本
    await openPreview(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    const pre = page.getByTestId("preview-text").locator("pre");
    await expect(pre).toContainText("R-Dir");
    // 拖拽选中开头一段文本（起点避开首字符边界，x+4 会让 caret 塌缩在边界上不扩选）
    const box = (await pre.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 10, { steps: 5 });
    await page.mouse.up();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    expect(selected.length).toBeGreaterThan(0);
    // 右键（落在选区内，Chromium 右键选区外会清空选区）→ 应用内菜单（非系统菜单）→ 复制选区
    await pre.click({ button: "right", position: { x: 30, y: 10 } });
    await page.getByRole("menuitem", { name: "复制" }).click();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toBe(selected);
    // 「全选」把整段文本挂进选区，再复制得到全文
    await pre.click({ button: "right" });
    await page.getByRole("menuitem", { name: "全选" }).click();
    const all = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    expect(all.length).toBeGreaterThan(selected.length);
  });

  test("P4 zip 预览 → 压缩包查看内嵌浏览器（v0.54 插件，小体积不再走信息卡）", async ({ page }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
    await expect(page.locator(`[data-path="${PICTURES}/skip.zip"]`)).toBeVisible();
    await page.locator(`[data-path="${PICTURES}/skip.zip"]`).click();
    // v0.54 压缩包查看插件：zip → 内嵌只读浏览器（mock 虚拟清单）
    await expect(page.locator('[data-archive-inline=""]')).toBeVisible();
    await expect(page.getByTestId("preview-info")).toHaveCount(0);
  });

  test("P4b 未知类型试探（v0.42）：无扩展名文本按纯文本预览带试探横幅，无扩展名二进制回退疑似二进制信息卡", async ({
    page,
  }) => {
    await openPreview(page);
    // 地址栏导航到独立夹具目录（家目录项数被 smoke 固定断言）
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/probe");
    await addr.press("Enter");
    await expect(page.locator('[data-path="/mock/probe/payload"]')).toBeVisible();
    // 无扩展名文本：试探成功 → 文本视图 + 试探横幅
    await page.locator('[data-path="/mock/probe/payload"]').click();
    await expect(page.getByTestId("preview-text")).toContainText("payload probe line");
    await expect(page.getByTestId("preview-probe-banner")).toContainText("未知类型");
    // 无扩展名二进制：后端 NOT_TEXT 码 → 回退「疑似二进制」信息卡（不出失败占位）
    await page.locator('[data-path="/mock/probe/blob"]').click();
    await expect(page.getByTestId("preview-info")).toContainText("疑似二进制文件");
    await expect(page.getByTestId("preview-text")).toHaveCount(0);
    // 已知二进制类型不试探：zip 走压缩包查看内嵌浏览器（v0.54），无文本视图
    await page.locator("[data-pathbar-edit]").first().click();
    await addr.fill("/mock/archives");
    await addr.press("Enter");
    await expect(page.locator('[data-path="/mock/archives/sample.zip"]')).toBeVisible();
    await page.locator('[data-path="/mock/archives/sample.zip"]').click();
    await expect(page.locator('[data-archive-inline=""]')).toBeVisible();
    await expect(page.getByTestId("preview-text")).toHaveCount(0);
  });

  test("P4c v0.42 嗅探路由：无扩展名图片出原图；浏览模式懒收录嗅探命中的图片", async ({
    page,
  }) => {
    await openPreview(page);
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/probe");
    await addr.press("Enter");
    await expect(page.locator('[data-path="/mock/probe/photo"]')).toBeVisible();
    // 嗅探判图片 → 原图查看器（preview_data 嗅探兜底回 data URL）
    await page.locator('[data-path="/mock/probe/photo"]').click();
    await expect(page.getByTestId("preview-image").locator("img")).toHaveAttribute(
      "src",
      /data:image\/png;base64/,
    );
    // 浏览按钮被懒收录点亮（photo 嗅探命中图片；文本/二进制/超大不收录）→ 计数 1/1
    await expect(page.getByTestId("preview-browse-btn")).toBeEnabled();
    await page.getByTestId("preview-browse-btn").click();
    await expect(page.getByTestId("browse-counter")).toContainText("1 / 1");
    await expect(page.locator('[data-testid="browse-mode"] button[title="photo"]')).toBeVisible();
    await page.keyboard.press("Escape");
    // 超大未知文件（12MB）：探测判超大 → 默认信息卡
    await page.locator('[data-path="/mock/probe/big"]').click();
    await expect(page.getByTestId("preview-info")).toContainText("此类型暂不支持预览");
  });

  test("P5 浏览按钮：无可预览条目时禁用", async ({ page }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Projects"]`).dblclick();
    await expect(page.getByTestId("preview-browse-btn")).toBeDisabled();
  });

  test("P9 代码文件语法高亮（v0.41/v0.58）：纯文本无 hljs；JSON 原文态出 .jv-* span 且不破坏选区", async ({
    page,
  }) => {
    await openPreview(page);
    // 纯文本（无语法映射）：始终无高亮 span（HOME 下直接可见，先测免回退导航）
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    const notesPre = page.getByTestId("preview-text").locator("pre");
    await expect(notesPre).toContainText("R-Dir");
    await expect(notesPre.locator("span[class*='hljs-']")).toHaveCount(0);
    // json：默认树形；切到原文后是格式化 JSON + .jv-* 着色 span，原文保留
    const CONFIGS = `${HOME}/Documents/configs`;
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await page.locator(`[data-path="${CONFIGS}"]`).dblclick();
    await page.locator(`[data-path="${CONFIGS}/settings.json"]`).click();
    const panel = page.getByTestId("preview-json");
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: "原文" }).click();
    const pre = panel.locator("[data-json-source] pre");
    await expect(pre.locator("span[class*='jv-']").first()).toBeVisible();
    await expect(pre).toContainText('"name"');
    // 高亮 span 不改变字符与折行：三击选行仍可用（P3b 的完整复制链路在纯文本上已覆盖；
    // 首行仅一个 { 拖不出选区，选第二行长内容）
    const box = (await pre.boundingBox())!;
    await page.mouse.click(box.x + 60, box.y + 28, { clickCount: 3 });
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    expect(selected).toContain('"name": "r-dir"');
  });

  test("P10 预览选中文字时 ctrl/cmd+C 复制文字而不是文件；再选文件后恢复文件复制", async ({
    page,
  }) => {
    await openPreview(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    const pre = page.getByTestId("preview-text").locator("pre");
    await expect(pre).toContainText("R-Dir");
    const box = (await pre.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 10, { steps: 5 });
    await page.mouse.up();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    expect(selected.length).toBeGreaterThan(0);
    // 有文本选区时 mod+C 走原生复制：剪贴板是选中文字，且不弹「已复制（文件）」提示
    await page.keyboard.press(`${MOD}+c`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(selected);
    // 负向断言不能等：toHaveCount(0) 会重试到提示自然消失（900ms）才通过，改一次性取值
    await page.waitForTimeout(300);
    expect(await page.locator("[data-toast]").count()).toBe(0);
    // 再选文件（点行会清掉文本选区）→ mod+C 恢复为复制文件
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await page.keyboard.press(`${MOD}+c`);
    await expect(page.locator("[data-toast]")).toContainText("已复制");
  });

  test("P11 预览里 Ctrl/Cmd+A 全选预览文本；点文件后恢复全选文件", async ({ page }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    const pre = page.getByTestId("preview-text").locator("pre");
    await expect(pre).toContainText("R-Dir");
    // 点进预览文字（caret 落在 <pre> 内）→ mod+A 全选预览文本
    await pre.click();
    await page.keyboard.press(`${MOD}+a`);
    const all = await pre.evaluate((el) => el.textContent ?? "");
    expect(all.length).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(all);
    // 没有退化成「全选文件」：没点过的行仍未选中
    await expect(page.locator(`[data-path="${HOME}/Documents"]`)).not.toHaveClass(/bg-selected/);
    // 再点文件（选区离开预览）→ mod+A 恢复全选文件
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await page.keyboard.press(`${MOD}+a`);
    await expect(page.locator(`[data-path="${HOME}/Documents"]`)).toHaveClass(/bg-selected/);
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toHaveClass(/bg-selected/);
  });

  test("P12 预览只读：光标在预览文字里时 Ctrl/Cmd+X 不剪切文件；点文件后恢复剪切", async ({
    page,
  }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    const pre = page.getByTestId("preview-text").locator("pre");
    await expect(pre).toContainText("R-Dir");
    const box = (await pre.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 10, { steps: 5 });
    await page.mouse.up();
    // 预览只读：剪切被吞掉，不弹「已剪切」（toHaveCount(0) 会等提示自然消失才通过，必须一次性取值）
    await page.keyboard.press(`${MOD}+x`);
    await page.waitForTimeout(300);
    expect(await page.locator("[data-toast]").count()).toBe(0);
    // 点文件（选区离开预览）→ mod+X 仍是剪切文件
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await page.keyboard.press(`${MOD}+x`);
    await expect(page.locator("[data-toast]")).toContainText("已剪切");
  });

  test("P8 简单文本格式全覆盖（v0.30）：ini / json / 点文件 / Makefile / .env.* 出文本，bin 出信息卡", async ({
    page,
  }) => {
    await openPreview(page);
    const CONFIGS = `${HOME}/Documents/configs`;
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await page.locator(`[data-path="${CONFIGS}"]`).dblclick();
    await expect(page.locator(`[data-path="${CONFIGS}/app.ini"]`)).toBeVisible();
    // 点文件默认被「隐藏文件」过滤：先聚焦列表再 mod+shift+. 显示隐藏文件
    await page.locator(`[data-path="${CONFIGS}/app.ini"]`).click();
    await page.keyboard.press(`${MOD}+Shift+Period`);
    await expect(page.locator(`[data-path="${CONFIGS}/.gitignore"]`)).toBeVisible();

    const cases: [string, string][] = [
      ["app.ini", "[app]"],
      [".gitignore", "node_modules"],
      ["Makefile", "echo built"],
      [".env.local", "RDIR_MODE"],
    ];
    for (const [name, snippet] of cases) {
      await page.locator(`[data-path="${CONFIGS}/${name}"]`).click();
      await expect(page.getByTestId("preview-text"), name).toContainText(snippet);
    }
    // v0.58 JSON 走树形预览，不再进 TextView
    await page.locator(`[data-path="${CONFIGS}/settings.json"]`).click();
    await expect(page.getByTestId("preview-json")).toContainText("name");
    // 二进制内容探测（v0.42）：bin 扩展名走试探 → 后端 NOT_TEXT → 回退疑似二进制信息卡
    await page.locator(`[data-path="${CONFIGS}/build.bin"]`).click();
    await expect(page.getByTestId("preview-info")).toContainText("疑似二进制文件");
    // 图文浏览只收录可预览项：5 个文本 + 0 图片（起始选中同步已由 P6 覆盖）
    await page.locator(`[data-path="${CONFIGS}/app.ini"]`).click();
    await page.getByTestId("preview-browse-btn").click();
    await expect(page.getByTestId("browse-counter")).toContainText("/ 5");
    await page.keyboard.press("Escape");
  });

  test("P13 JSON 树形预览（v0.58）：默认树形、搜索过滤保留祖先链、原文高亮", async ({ page }) => {
    await openPreview(page);
    const CONFIGS = `${HOME}/Documents/configs`;
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await page.locator(`[data-path="${CONFIGS}"]`).dblclick();
    await page.locator(`[data-path="${CONFIGS}/settings.json"]`).click();

    const panel = page.getByTestId("preview-json");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("server");
    await expect(panel).toContainText("users");
    // 默认全展开：users 数组里的用户对象直接摊开，不用逐层点开
    await expect(panel).toContainText("guest");

    // 过滤模式：只保留 deploy 命中值与祖先链，guest 分支隐藏
    const search = panel.getByLabel("搜索键或值");
    await search.fill("deploy");
    await expect(panel).toContainText("deploy");
    await expect(panel).toContainText("server");
    await expect(panel).toContainText("命中 1/1");
    await expect(panel).not.toContainText("guest");
    await expect(panel.locator("mark").first()).toBeVisible();

    // 全树高亮：过滤时藏掉的 [0] 分支回来，命中仍在
    await panel.getByRole("button", { name: "全树高亮" }).click();
    await expect(panel).toContainText("[0]");
    await expect(panel).toContainText("guest");
    await expect(panel).toContainText("deploy");

    // 树内方向键不穿透到文件列表：焦点在树上时 ArrowDown 只移动节点选中
    await panel.locator('[role="treeitem"]').first().click();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(`[data-path="${CONFIGS}/settings.json"]`)).toHaveClass(/bg-selected/);

    // 原文态：格式化 JSON + 语法色
    await panel.getByRole("button", { name: "原文" }).click();
    const pre = panel.locator("[data-json-source] pre");
    await expect(pre.locator("span[class*='jv-']").first()).toBeVisible();
    await expect(pre).toContainText('"name": "r-dir"');
  });
});

test.describe("YAML / TOML 树形预览（v0.61）", () => {
  const CONFIG = "/mock/config";

  /** 地址栏导航到夹具目录（独立顶层目录，不动家目录 smoke 断言） */
  async function gotoConfig(page: import("@playwright/test").Page) {
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill(CONFIG);
    await addr.press("Enter");
    await expect(page.locator(`[data-path="${CONFIG}/app.yaml"]`)).toBeVisible();
  }

  test("P14 YAML / TOML 复用树形折叠、搜索过滤与原文", async ({ page }) => {
    await openPreview(page);
    await gotoConfig(page);

    // YAML：默认全展开，users 数组里的元素直接可见
    await page.locator(`[data-path="${CONFIG}/app.yaml"]`).click();
    const yamlPanel = page.getByTestId("preview-yaml");
    await expect(yamlPanel).toBeVisible();
    await expect(yamlPanel).toContainText("server");
    await expect(yamlPanel).toContainText("users");
    await expect(yamlPanel).toContainText("deploy");

    // 搜索过滤：deploy 命中 + 祖先链，guest 分支隐藏
    await yamlPanel.getByLabel("搜索键或值").fill("deploy");
    await expect(yamlPanel).toContainText("deploy");
    await expect(yamlPanel).toContainText("命中 1/1");
    await expect(yamlPanel).not.toContainText("guest");
    await expect(yamlPanel.locator("mark").first()).toBeVisible();

    // 原文态：YAML 源文本 + 复制原文入口
    await yamlPanel.getByRole("button", { name: "原文", exact: true }).click();
    await expect(yamlPanel.locator('[data-source-lang="yaml"]')).toContainText("name: r-dir");
    await expect(yamlPanel.getByRole("button", { name: "复制原文" })).toBeVisible();

    // TOML：表 / 数组表 + 搜索过滤
    await page.locator(`[data-path="${CONFIG}/Cargo.toml"]`).click();
    const tomlPanel = page.getByTestId("preview-toml");
    await expect(tomlPanel).toBeVisible();
    await expect(tomlPanel).toContainText("server");
    await expect(tomlPanel).toContainText("users");
    await tomlPanel.getByLabel("搜索键或值").fill("guest");
    await expect(tomlPanel).toContainText("guest");
    await expect(tomlPanel).not.toContainText("deploy");
  });

  test("P15 结构化预览全屏：铺满窗口、搜索词保留、Esc 还原", async ({ page }) => {
    await openPreview(page);
    await gotoConfig(page);
    await page.locator(`[data-path="${CONFIG}/app.yaml"]`).click();
    const yamlPanel = page.getByTestId("preview-yaml");
    await expect(yamlPanel).toBeVisible();
    await yamlPanel.getByLabel("搜索键或值").fill("deploy");
    await expect(yamlPanel).toContainText("命中 1/1");

    const drawer = page.getByTestId("preview-drawer");
    await expect(drawer).toHaveClass(/absolute/);
    await yamlPanel.getByRole("button", { name: /全屏/ }).click();
    await expect(drawer).toHaveClass(/fixed/);
    await expect(drawer).toHaveClass(/z-\[48\]/);
    // 铺满窗口（fixed inset-0；允许 2px 舍入）
    const box = await drawer.boundingBox();
    const vp = page.viewportSize()!;
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(vp.width - 2);
    expect(box!.height).toBeGreaterThanOrEqual(vp.height - 2);
    // 同一实例不卸载：搜索词与命中计数保留
    await expect(yamlPanel).toContainText("命中 1/1");

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/absolute/);
    await expect(yamlPanel).toBeVisible();
    await expect(yamlPanel).toContainText("命中 1/1");

    // v0.63 快捷键全局生效：焦点在文件列表（面板外）也能 Ctrl+Enter 全屏
    await page.locator(`[data-path="${CONFIG}/app.yaml"]`).click();
    await page.keyboard.press("Control+Enter");
    await expect(drawer).toHaveClass(/fixed/);
    await page.keyboard.press("Control+Enter");
    await expect(drawer).toHaveClass(/absolute/);
    // 点过树内容后（焦点在面板内）同样可用
    await yamlPanel.getByText("server").first().click();
    await page.keyboard.press("Control+Enter");
    await expect(drawer).toHaveClass(/fixed/);
    // Esc 先清搜索词（面板内既有语义），再按一次才退出全屏
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/fixed/);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/absolute/);
  });
});

test.describe("表格预览与原生图标（v0.55）", () => {
  const SHEETS = "/mock/sheets";

  /** 地址栏导航到夹具目录（独立顶层目录，不动家目录 smoke 断言） */
  async function gotoSheets(page: import("@playwright/test").Page) {
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill(SHEETS);
    await addr.press("Enter");
    await expect(page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`)).toBeVisible();
  }

  test("S1 xlsx 出表格预览：页签/表头/类型渲染/行列徽章；隐藏表半透明", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    const sheet = page.getByTestId("preview-sheet");
    await expect(sheet).toBeVisible();
    // 页签三个（隐藏表带半透明标记）；首行作表头默认开
    await expect(page.getByTestId("sheet-tabs")).toContainText("Sheet1");
    await expect(page.getByTestId("sheet-tabs")).toContainText("废稿");
    const hiddenTab = page.getByRole("button", { name: /废稿/ });
    await expect(hiddenTab).toHaveClass(/opacity-50/);
    // 行列徽章：3 行 × 4 列
    await expect(page.getByTestId("sheet-dims")).toContainText("3/3 行");
    await expect(page.getByTestId("sheet-dims")).toContainText("4 列");
    // 数据行渲染（表头行只出现在 sticky 头）
    await expect(sheet).toContainText("SO-001");
    await expect(sheet).toContainText("1234.5");
    await expect(sheet).toContainText("2026-12-01");
    await expect(sheet).toContainText("SO-002");
  });

  test("S2 右键「复制为」折叠组六种格式；CSV 落剪贴板含类型区分（字符串引号/数字裸值/日期 ISO）", async ({
    page,
  }) => {
    await openPreview(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    // 折叠组展开前子项不在 DOM
    await page.getByTestId("sheet-grid").click({ button: "right" });
    await expect(page.getByTestId("sheet-context-menu")).toBeVisible();
    await page.getByRole("menuitem", { name: "复制为" }).click();
    for (const fmt of ["CSV", "TSV", "JSON", "YAML"]) {
      await expect(page.getByRole("menuitem", { name: fmt, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("menuitem", { name: "Markdown", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "HTML", exact: true })).toBeVisible();
    await page.getByRole("menuitem", { name: "CSV", exact: true }).click();
    // 复制反馈走 App toast（v0.55 接线）
    await expect(page.locator("[data-toast]")).toContainText("已复制");
    // 类型区分：字符串双引号、数字/错误裸值、日期 ISO、日期时间空格分隔、布尔 TRUE/FALSE
    // （Windows 剪贴板会把 \n 规范化为 \r\n，比较前归一回 \n）
    await expect
      .poll(async () =>
        (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"),
      )
      .toBe(
        '"订单号","金额","下单日期","已付"\n"SO-001",1234.5,2026-12-01,TRUE\n"SO-002",980,2026-12-03 09:30:00,#REF!',
      );
  });

  test("S3 切页签重新取数；关「首行作表头」后首行回到数据流", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    // 切到汇总表：sheet_read 以另一表名重取
    await page.getByRole("button", { name: "汇总", exact: true }).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("华东");
    await expect(page.getByTestId("sheet-dims")).toContainText("2/2 行");
    // 关表头开关：首行「区域」成为普通数据行（sticky 表头消失）
    await page.getByRole("checkbox").click();
    await expect(page.getByTestId("preview-sheet")).toContainText("区域");
  });

  test("S6 浏览模式按类型出工具条：表格/文档无图像钮，图片才有", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    await page.getByTestId("preview-browse-btn").click();
    await expect(page.getByTestId("browse-mode")).toBeVisible();
    // 表格类型:data-kind=sheet,不渲染任何图像工具钮
    await expect(page.getByTestId("browse-toolbar")).toHaveAttribute("data-kind", "sheet");
    await expect(page.getByTitle("左转90°")).toHaveCount(0);
    await expect(page.getByTitle("相册面板")).toHaveCount(0);
    // 缩略图条保留(表格也能切换):直接点条目切换,免排序位置假设
    // （v0.63 夹具新增 大表.xlsx → 可预览条目 5 个）
    await expect(page.getByTestId("browse-counter")).toHaveText(/\d+ \/ 5/);
    await page.getByTestId("browse-mode").locator('button[title="文档.docx"]').click();
    await expect(page.getByTestId("browse-toolbar")).toHaveAttribute("data-kind", "doc");
    await expect(page.getByTitle("左转90°")).toHaveCount(0);
    // 回到表格条目仍是 sheet
    await page.getByTestId("browse-mode").locator('button[title="销售数据.xlsx"]').click();
    await expect(page.getByTestId("browse-toolbar")).toHaveAttribute("data-kind", "sheet");
    // 配色跟随应用主题:浏览内不再强制深色（浅色应用 → auto，无 data-mode）
    const sheetRoot = page.getByTestId("browse-mode").getByTestId("preview-sheet");
    const themeToggle = page.getByTestId("browse-mode").getByTestId("sheet-theme-toggle");
    await expect(sheetRoot).not.toHaveAttribute("data-mode", "dark");
    // 手动覆盖:浅 → 深 → 浅（覆盖只在本轮主题内有效，S7 验证切主题回归 auto）
    await themeToggle.click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "dark");
    await themeToggle.click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "light");
    await page.keyboard.press("Escape");
  });

  test("S7 表格配色随应用深浅主题同步；手动覆盖在主题切换时回归 auto", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    const drawer = page.getByTestId("preview-drawer");
    const sheetRoot = drawer.getByTestId("preview-sheet");
    await expect(sheetRoot).toContainText("SO-001");
    const bg = () => sheetRoot.evaluate((el) => getComputedStyle(el).backgroundColor);
    // 浅色应用 → 浅色表格
    expect(await bg()).toBe("rgb(255, 255, 255)");
    // 应用切深色 → 表格跟随（修复不随主题同步的问题）
    await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
    await expect.poll(bg).toBe("rgb(17, 24, 22)");
    // 应用回浅色 → 跟随
    await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
    await expect.poll(bg).toBe("rgb(255, 255, 255)");
    // 手动覆盖深色（白底应用下）
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "dark");
    expect(await bg()).toBe("rgb(17, 24, 22)");
    // 应用再切深→浅：覆盖应已重置，表格继续自动跟随（回白）
    await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
    await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
    await expect.poll(bg).toBe("rgb(255, 255, 255)");
  });

  test("S5 demo 式交互：搜索过滤/列头选整列状态栏摘要/快速复制 toast", async ({ page }) => {
    await openPreview(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    // 搜索过滤：仅命中行可见，无命中出空态
    const search = page.getByTestId("sheet-search");
    await search.fill("SO-002");
    await expect(page.getByTestId("preview-sheet")).not.toContainText("SO-001");
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-002");
    await search.fill("不存在的词");
    await expect(page.getByTestId("preview-sheet")).toContainText("没有匹配的行");
    await search.fill("");
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    // 列头点击 = 选整列（第 2 列 金额 → B2:B3,状态栏摘要）
    await page.locator('[data-colhead="1"]').click();
    await expect(page.getByTestId("sheet-sel-status")).toContainText("B2:B3");
    await expect(page.getByTestId("sheet-sel-status")).toContainText("2 个单元格");
    // 快速复制按钮 → 剪贴板 CSV + App toast
    await page.getByTestId("sheet-quick-copy").click();
    await expect(page.locator("[data-toast]")).toContainText("已复制");
    await expect
      .poll(async () =>
        (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"),
      )
      .toBe('"金额"\n1234.5\n980');
    // 密度切换（紧凑/舒适）保持可用
    await page.getByRole("button", { name: "紧凑" }).click();
    await expect(page.getByRole("button", { name: "紧凑" })).toHaveAttribute("aria-pressed", "true");
  });

  test("S9 CSV 走表格预览：伪页签/数据行/状态栏显示实际编码", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/员工.csv"]`).click();
    const sheet = page.getByTestId("preview-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("张三");
    await expect(page.getByTestId("sheet-dims")).toContainText("3/3 行");
    await expect(page.getByTestId("sheet-tabs")).toContainText("员工");
    // v0.56 分隔文本状态栏：格式 + 实际解码（GBK 夹具）
    await expect(page.getByTestId("sheet-encoding")).toContainText("CSV");
    await expect(page.getByTestId("sheet-encoding")).toContainText("GBK");
  });

  test("S10 表头列与数据列严格对齐（ch 字号一致回归）", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    const sheet = page.getByTestId("preview-sheet");
    await expect(sheet).toContainText("SO-001");
    // 取最后一列（偏移最大）对比：表头 grid 和数据行 grid 必须用同一字号解析 ch
    const header = await page.locator('[data-colhead="3"]').boundingBox();
    const cell = await page.locator('[data-sheet-cell][data-r="1"][data-c="3"]').boundingBox();
    expect(header).not.toBeNull();
    expect(cell).not.toBeNull();
    expect(Math.abs(header!.x - cell!.x), "列起点").toBeLessThanOrEqual(1);
    expect(Math.abs(header!.width - cell!.width), "列宽").toBeLessThanOrEqual(1);
  });

  test("S11 列宽可拖动：拖宽单列/双击按内容自适应/右键选区自适应与重置", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    const head = page.locator('[data-colhead="0"]');
    const handle = page.locator('[data-sheet-col-resize="0"]');
    const before = await head.boundingBox();
    expect(before).not.toBeNull();

    // 拖动首列右边界 +120px：列变宽，内容不再被压缩截断
    const grip = await handle.boundingBox();
    expect(grip).not.toBeNull();
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip!.x + grip!.width / 2 + 120, grip!.y + grip!.height / 2, { steps: 6 });
    await page.mouse.up();
    const dragged = await head.boundingBox();
    expect(dragged!.width - before!.width).toBeGreaterThan(100);
    expect(dragged!.width - before!.width).toBeLessThan(140);

    // 双击边界：该列按内容自适应（收回手动拖出的多余宽度）
    await handle.dblclick();
    await expect
      .poll(async () => (await head.boundingBox())!.width)
      .toBeLessThan(dragged!.width - 20);

    // 右键数据单元格 → 选中该列；「所选列自适应」/「全部列自适应」（4 列 ≤ 20）/「重置全部列宽」
    await page.getByTestId("sheet-grid").getByText("SO-001", { exact: true }).click({ button: "right" });
    const menu = page.getByTestId("sheet-context-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByTestId("sheet-fit-selected")).toBeVisible();
    await expect(menu.getByTestId("sheet-fit-all")).toBeVisible();
    await expect(menu.getByTestId("sheet-reset-cols")).toBeVisible();
    await page.getByRole("menuitem", { name: "所选列自适应" }).click();
    await expect(menu).toBeHidden();

    // 重置全部列宽 → 回到初始自动列宽
    await page.getByTestId("sheet-grid").getByText("SO-001", { exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "重置全部列宽" }).click();
    await expect
      .poll(async () => Math.abs((await head.boundingBox())!.width - before!.width))
      .toBeLessThanOrEqual(3);
  });

  test("S12 全量搜索：当前/全表范围、命中面板跳转、预算超限提示与仍然搜索", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");

    // 默认「当前」范围：后端返回未载行的命中 → 结果面板
    const search = page.getByTestId("sheet-search");
    await search.fill("SO-002");
    const results = page.getByTestId("sheet-search-results");
    await expect(results).toBeVisible();
    await expect(results).toContainText("当前工作表 1 处匹配");
    await expect(results).toContainText("A3");
    // Excel 口径：单击选中、双击跳转；跳转后结果窗口保持打开
    await page.getByTestId("sheet-search-hit").dblclick();
    await expect(results).toBeVisible();
    await expect(page.getByTestId("sheet-sel-status")).toContainText("A3");

    // 全表范围：跨表命中（含隐藏表标记），点隐藏表命中切表
    await page.getByTestId("sheet-search-scope").selectOption("all");
    await search.fill("SO-001");
    await expect(results).toContainText("全工作簿 2 处匹配");
    await expect(results).toContainText("废稿 ·");
    await page.getByTestId("sheet-search-hit").nth(1).dblclick();
    await expect(page.locator('[data-sheet="废稿"]')).toHaveClass(/font-semibold/);

    // 预算超限：提示 + 用 Excel 打开 + 仍然搜索（不限预算重跑）
    await page.locator(`[data-path="${SHEETS}/大表.xlsx"]`).click();
    await expect(page.getByTestId("preview-sheet")).toBeVisible();
    await page.getByTestId("sheet-search").fill("远行");
    await expect(page.getByTestId("sheet-search-results")).toContainText("建议用 Excel 等软件打开");
    await expect(page.getByTestId("sheet-search-open-external")).toBeVisible();
    await page.getByTestId("sheet-search-force").click();
    await expect(page.getByTestId("sheet-search-force")).toBeHidden();
    await expect(page.getByTestId("sheet-search-results")).toContainText("0 处匹配");
    // X 关闭结果窗口（双击跳转不会自动关闭）
    await page.getByTestId("sheet-search-close").click();
    await expect(page.getByTestId("sheet-search-results")).toBeHidden();
  });

  test("S15 经典档六格回归（v0.64）：缺省配色下应用浅深 × 表格强制三态的表面/强调色逐值不变", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    const drawer = page.getByTestId("preview-drawer");
    const sheetRoot = drawer.getByTestId("preview-sheet");
    await expect(sheetRoot).toContainText("SO-001");
    // 缺省 = 经典档：根上无属性（从未设置过 rfm.sheet-palette）
    await expect(page.locator("html")).not.toHaveAttribute("data-sheet-palette", /.+/);
    expect(await page.evaluate(() => localStorage.getItem("rfm.sheet-palette"))).toBeNull();
    const LIGHT = ["255,255,255,255", "15,122,92,255"] as const; // 经典浅：#ffffff / #0f7a5c
    const DARK = ["17,24,22,255", "52,211,153,255"] as const; // 经典深：#111816 / #34d399
    const expectPalette = async (p: readonly [string, string]) => {
      expect(await probeVar(page, sheetRoot, "--sv-surface")).toBe(p[0]);
      expect(await probeVar(page, sheetRoot, "--sv-accent")).toBe(p[1]);
    };

    // 浅色应用：auto → 强制深 → 强制浅
    await expect(sheetRoot).not.toHaveAttribute("data-mode", /.+/);
    await expectPalette(LIGHT);
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "dark");
    await expectPalette(DARK);
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "light");
    await expectPalette(LIGHT);

    // 应用切深色：覆盖重置回 auto → 强制浅 → 强制深
    await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
    await expect(sheetRoot).not.toHaveAttribute("data-mode", /.+/);
    await expectPalette(DARK);
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "light");
    await expectPalette(LIGHT);
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "dark");
    await expectPalette(DARK);
  });

  test("S13 表格跟随调色盘（v0.64）：内置主题浅深两侧由 token 派生、可读性达标、强制相反浅深回落经典", async ({ page }) => {
    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    const drawer = page.getByTestId("preview-drawer");
    const sheetRoot = drawer.getByTestId("preview-sheet");
    await expect(sheetRoot).toContainText("SO-001");
    const html = page.locator("html");
    const sv = (name: string) => probeVar(page, sheetRoot, name);
    /** <html> 上的主题 token（内置或主题包内联）解析后的 sRGB */
    const token = (name: string) => probeVar(page, page.locator("body"), name);

    // 缺省是经典档：强调色为经典绿
    expect(await sv("--sv-accent")).toBe("15,122,92,255");

    // 设置 → 外观 → 表格预览配色 → 跟随调色盘
    await page.getByTitle("设置（快捷键录制）").click();
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByTestId("sheet-palette-theme").click();
    await expect(page.getByTestId("sheet-palette-theme")).toHaveAttribute("aria-pressed", "true");
    await expect(html).toHaveAttribute("data-sheet-palette", "theme");
    expect(await page.evaluate(() => localStorage.getItem("rfm.sheet-palette"))).toBe("theme");
    // v0.72 设置改为全屏标签页：Esc 不再关闭，用标题栏关闭按钮
    await page.locator('[data-settings-view] button[title="关闭"]').click();
    await expect(page.getByTestId("sheet-palette-theme")).toBeHidden();

    /** 表面 / 强调色 / 选区随 <html> 的 token；并校验可读性阈值（内置主题下必须达标） */
    const assertAdapted = async (accentExpr: string) => {
      expect(await sv("--sv-surface")).toBe(await token("--card"));
      expect(await sv("--sv-surface-2")).toBe(await token("--muted"));
      expect(await sv("--sv-accent")).toBe(await probeCss(page, page.locator("body"), accentExpr));
      expect(await sv("--sv-sel-bg")).toBe(await token("--selected"));
      const [surface, text, accent, ink, selBg, ring] = [
        await sv("--sv-surface"),
        await sv("--sv-text"),
        await sv("--sv-accent"),
        await sv("--sv-accent-ink"),
        await sv("--sv-sel-bg"),
        await sv("--sv-sel-ring"),
      ];
      expect(await ring).toBe(await accent);
      expect(contrast(text, surface), "文字 / 表面").toBeGreaterThanOrEqual(7);
      expect(contrast(accent, surface), "强调色 / 表面").toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, accent), "按钮字 / 按钮底").toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, selBg), "文字 / 选区底").toBeGreaterThanOrEqual(4.5);
      expect(contrast(ring, surface), "选区框 / 表面").toBeGreaterThanOrEqual(3);
      // 选区上的行号是加粗强调字（选中行号列）：不按 AA 要求，但不得低于经典调色板的水平（约 4.4:1）
      expect(contrast(accent, selBg), "强调字 / 选区底").toBeGreaterThanOrEqual(4.3);
    };

    // 浅色侧
    await assertAdapted(ADAPT_LIGHT_ACCENT);
    // portal 到 body 的菜单同样走适配档。
    // 点选一项让菜单自行关闭：别按 Esc——Esc 是全局「取消选择」，会清掉文件选中，预览随之退回占位
    // （既有行为，与配色无关）；菜单打开期间 body 不接指针事件，再点触发钮也关不掉
    await drawer.getByTestId("sheet-copy-as-menu").click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const menuBg = await menu.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await srgbOf(page, menuBg)).toBe(await token("--card"));
    await menu.getByText("CSV", { exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`)).toHaveClass(/bg-selected/);

    // 应用切深色 → 深色侧同样派生（主色明度已够，强调色直接取原值）
    await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
    await expect(html).toHaveClass(/dark/);
    await assertAdapted("var(--primary)");

    // 深色应用下强制浅色：调色盘没有浅色侧 → 回落经典浅色；类型色也随表格翻到浅色档
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "light");
    expect(await sv("--sv-surface")).toBe("255,255,255,255");
    expect(await sv("--sv-accent")).toBe("15,122,92,255");
    // 单元格带 transition-colors：切档后颜色有过渡，须轮询到稳定值再比
    await expect
      .poll(() =>
        sheetRoot.getByText("2026-12-01").evaluate((el) => getComputedStyle(el).color),
      )
      .toBe("oklch(0.596 0.145 163.225)");

    // 应用回浅色：覆盖重置回 auto，仍是跟随档
    await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
    await expect(sheetRoot).not.toHaveAttribute("data-mode", /.+/);
    await assertAdapted(ADAPT_LIGHT_ACCENT);

    // 浅色应用下强制深色 → 回落经典深色
    await drawer.getByTestId("sheet-theme-toggle").click();
    await expect(sheetRoot).toHaveAttribute("data-mode", "dark");
    expect(await sv("--sv-surface")).toBe("17,24,22,255");
    expect(await sv("--sv-accent")).toBe("52,211,153,255");
  });

  test("S14 表格跟随调色盘：主题包主色进入表格；同一包在经典档下不影响表格", async ({ page }) => {
    // 预选包与配色档都要在首屏加载前就位：补 init script 后重载（theme-packs.spec 的 mockPacks 同款覆写）
    const AUTUMN = {
      id: "autumn-gold",
      name: "金秋",
      base: "light",
      tokens: { "--background": "oklch(0.975 0.018 85)", "--primary": "oklch(0.55 0.14 68)" },
    };
    await page.addInitScript((pack) => {
      localStorage.setItem("rfm.themePack", pack.id);
      localStorage.setItem("rfm.sheet-palette", "theme");
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: Function } })
        .__TAURI_INTERNALS__;
      const orig = internals.invoke.bind(internals);
      internals.invoke = (cmd: string, args?: Record<string, unknown>) =>
        cmd === "themes_list" ? Promise.resolve({ packs: [pack], errors: [] }) : orig(cmd, args);
    }, AUTUMN);
    await page.reload();
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "autumn-gold");
    await expect(html).toHaveAttribute("data-sheet-palette", "theme");

    await openPreview(page);
    await gotoSheets(page);
    await page.locator(`[data-path="${SHEETS}/销售数据.xlsx"]`).click();
    const sheetRoot = page.getByTestId("preview-sheet");
    await expect(sheetRoot).toContainText("SO-001");
    // 强调色随包主色（金橙，浅色侧压深 6%）；既不是经典绿，也不是内置蓝
    const accent = await probeVar(page, sheetRoot, "--sv-accent");
    expect(accent).toBe(await probeCss(page, page.locator("body"), ADAPT_LIGHT_ACCENT));
    expect(accent).not.toBe("15,122,92,255");

    // 切回经典：包仍生效（data-theme 不变），表格回经典绿
    await page.getByTitle("设置（快捷键录制）").click();
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByTestId("sheet-palette-classic").click();
    await expect(html).not.toHaveAttribute("data-sheet-palette", /.+/);
    expect(await page.evaluate(() => localStorage.getItem("rfm.sheet-palette"))).toBeNull();
    await expect(html).toHaveAttribute("data-theme", "autumn-gold");
    await expect
      .poll(() => probeVar(page, sheetRoot, "--sv-accent"))
      .toBe("15,122,92,255");
  });

  test("S4 原生图标：docx 行图标为原生 data URL；其他扩展名回退内置", async ({ page }) => {
    await gotoSheets(page);
    // mock 桩只对 docx 给 data URL（真实后端对无关联扩展名同样回 null）
    await expect(
      page.locator(`[data-path="${SHEETS}/文档.docx"] img[src^="data:image/png;base64"]`),
    ).toBeVisible();
    await expect(
      page.locator(`[data-path="${SHEETS}/销售数据.xlsx"] img[src^="data:"]`),
    ).toHaveCount(0);
  });
});

test.describe("图文浏览模式", () => {
  test("P6 进入 → 沉浸覆盖 + 缩略图条只含可预览项；←→ 导航选中同步；Esc 退出", async ({
    page,
  }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
    await expect(page.locator(`[data-path="${PICTURES}/a.png"]`)).toBeVisible();
    await page.locator(`[data-path="${PICTURES}/a.png"]`).click();
    await expect(page.getByTestId("preview-browse-btn")).toBeEnabled();
    await page.getByTestId("preview-browse-btn").click();

    const browse = page.getByTestId("browse-mode");
    await expect(browse).toBeVisible();
    // v0.67.1 真正铺满窗口：覆盖层盖住顶部标签页与路径栏（fixed inset-0）
    const vp = page.viewportSize()!;
    const box = await browse.boundingBox();
    expect(box).toEqual({ x: 0, y: 0, width: vp.width, height: vp.height });
    expect(
      await page.evaluate(() => {
        const layer = document.querySelector('[data-testid="browse-mode"]');
        const top = document.elementFromPoint(window.innerWidth / 2, 12);
        return !!layer && !!top && layer.contains(top);
      }),
    ).toBe(true);
    // v0.55 图片类型:工具条出全套图像钮
    await expect(page.getByTestId("browse-toolbar")).toHaveAttribute("data-kind", "image");
    await expect(page.getByTitle("左转90°")).toBeVisible();
    // 只收录可预览类型：a.png/b.png/c.jpg/doc.pdf 共 4 项（skip.zip 不参与）
    await expect(page.getByTestId("browse-counter")).toHaveText("1 / 4");
    await expect(browse.locator('button[title="skip.zip"]')).toHaveCount(0);
    await expect(browse.locator('button[title="doc.pdf"]')).toHaveCount(1);

    // → 切到 b.png，计数变化且中央区跟随
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("browse-counter")).toHaveText("2 / 4");
    await expect(browse).toContainText("b.png");

    // End 跳最后一项（doc.pdf 文档卡）
    await page.keyboard.press("End");
    await expect(page.getByTestId("browse-counter")).toHaveText("4 / 4");
    await expect(browse.getByTestId("preview-doc")).toBeVisible();

    // Esc 退出 → 回到列表，选中同步停留在 doc.pdf
    await page.keyboard.press("Escape");
    await expect(browse).toHaveCount(0);
    await expect(page.locator(`[data-path="${PICTURES}/doc.pdf"]`)).toHaveClass(/bg-selected/);
  });

  test("P6b 中央展示区普通滚轮翻页（图片→文档）；Ctrl+滚轮只缩放不切图", async ({
    page,
  }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
    await expect(page.locator(`[data-path="${PICTURES}/a.png"]`)).toBeVisible();
    await page.locator(`[data-path="${PICTURES}/a.png"]`).click();
    await page.getByTestId("preview-browse-btn").click();
    await expect(page.getByTestId("browse-mode")).toBeVisible();
    await expect(page.getByTestId("browse-counter")).toHaveText("1 / 4");

    const stage = page.getByTestId("browse-stage");
    const box = (await stage.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    // 普通滚轮向下 = 下一项
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId("browse-counter")).toHaveText("2 / 4");
    await expect(page.getByTestId("browse-mode")).toContainText("b.png");

    // Ctrl+滚轮：不切图，只缩放当前图片
    const pct = stage.getByTestId("iv-percent");
    await expect(pct).toBeVisible();
    const before = await pct.textContent();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");
    await expect(page.getByTestId("browse-counter")).toHaveText("2 / 4");
    await expect.poll(() => pct.textContent()).not.toBe(before);

    // 静止后可继续滚轮，直至文档条目（所有条目类型统一翻页）
    await page.waitForTimeout(150);
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId("browse-counter")).toHaveText("3 / 4");
    await page.waitForTimeout(150);
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId("browse-counter")).toHaveText("4 / 4");
    await expect(page.getByTestId("browse-mode").getByTestId("preview-doc")).toBeVisible();
  });

  test("P7 快捷键 mod+shift+e 进入；再次按下退出", async ({ page }) => {
    await openPreview(page);
    await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
    await page.locator(`[data-path="${PICTURES}/a.png"]`).click();
    await page.keyboard.press(`${MOD}+Shift+e`);
    await expect(page.getByTestId("browse-mode")).toBeVisible();
    await page.keyboard.press(`${MOD}+Shift+e`);
    await expect(page.getByTestId("browse-mode")).toHaveCount(0);
  });
});


test.describe("XML 树形预览（v0.57）", () => {
  const XML = "/mock/xml";

  async function gotoXml(page: import("@playwright/test").Page) {
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill(XML);
    await addr.press("Enter");
    await expect(page.locator(`[data-path="${XML}/AndroidManifest.xml"]`)).toBeVisible();
  }

  test("X1 manifest 出树/属性；切源码懒读", async ({ page }) => {
    await openPreview(page);
    await gotoXml(page);
    await page.locator(`[data-path="${XML}/AndroidManifest.xml"]`).click();
    const xml = page.getByTestId("preview-xml");
    await expect(xml).toBeVisible();
    await expect(xml).toContainText("manifest");
    await expect(xml).toContainText("android:name");
    // 默认全展开：第二层 activity 的属性行直接可见（不用再点 chevron）；收起后消失，再点开恢复
    const activityRow = page.getByRole("treeitem").filter({ hasText: "<activity>" });
    await expect(xml).toContainText(".MainActivity");
    await activityRow.getByRole("button", { name: /折叠 activity/ }).click();
    await expect(xml).not.toContainText(".MainActivity");
    await activityRow.getByRole("button", { name: /展开 activity/ }).click();
    await expect(xml).toContainText(".MainActivity");
    await page.getByRole("button", { name: "源码" }).click();
    await expect(page.locator("[data-xml-source]")).toContainText("manifest");
  });

  test("X2 畸形 XML：部分树 + 行号提示 + 查看源码", async ({ page }) => {
    await openPreview(page);
    await gotoXml(page);
    await page.locator(`[data-path="${XML}/broken.xml"]`).click();
    const xml = page.getByTestId("preview-xml");
    await expect(xml).toContainText("XML 不完整 · 第 3 行");
    await expect(xml).toContainText("manifest");
    await expect(xml.getByRole("button", { name: "查看源码" })).toBeVisible();
  });

  test("X3 源码态搜索：高亮命中 + 活动命中 + 滚动定位（长文件）", async ({ page }) => {
    await openPreview(page);
    await gotoXml(page);
    await page.locator(`[data-path="${XML}/long.xml"]`).click();
    const xml = page.getByTestId("preview-xml");
    await expect(xml).toContainText("root");
    await xml.getByRole("button", { name: "源码" }).click();
    await expect(page.locator("[data-xml-source]")).toContainText("needle");
    // 窄抽屉：搜索框折叠为图标，点开后输入
    await xml.getByRole("button", { name: "搜索", exact: true }).click();
    await xml.getByLabel("搜索标签、属性或文本").fill("needle");

    const active = page.locator('[data-xml-source] mark[data-xml-hit="active"]');
    await expect(active).toHaveText("needle");
    await expect(xml.getByText("1 / 1")).toBeVisible();
    // needle 在第 62 行：源码滚动容器应已离开顶部
    await expect
      .poll(async () => page.locator("[data-xml-source]").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
  });

  test("X4 树态搜到后切源码：查询词保留并自动定位到命中", async ({ page }) => {
    await openPreview(page);
    await gotoXml(page);
    await page.locator(`[data-path="${XML}/long.xml"]`).click();
    const xml = page.getByTestId("preview-xml");
    await expect(xml).toContainText("root");
    await xml.getByRole("button", { name: "搜索", exact: true }).click();
    await xml.getByLabel("搜索标签、属性或文本").fill("needle");
    await expect(xml.getByText("1 / 1")).toBeVisible();

    await xml.getByRole("button", { name: "源码" }).click();
    await expect(page.locator('[data-xml-source] mark[data-xml-hit="active"]')).toHaveText("needle");
    await expect
      .poll(async () => page.locator("[data-xml-source]").evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
  });

  test("X5 源码态无匹配：代码保持可见、不显示命中计数", async ({ page }) => {
    await openPreview(page);
    await gotoXml(page);
    await page.locator(`[data-path="${XML}/AndroidManifest.xml"]`).click();
    const xml = page.getByTestId("preview-xml");
    await expect(xml).toContainText("manifest");
    await xml.getByRole("button", { name: "源码" }).click();
    await expect(page.locator("[data-xml-source]")).toContainText("manifest");
    await xml.getByRole("button", { name: "搜索", exact: true }).click();
    await xml.getByLabel("搜索标签、属性或文本").fill("zzz-no-hit");
    await expect(page.locator("[data-xml-source] mark")).toHaveCount(0);
    await expect(xml.getByText(/^\d+ \/ \d+$/)).toHaveCount(0);
    await expect(page.locator("[data-xml-source]")).toContainText("manifest");
  });
});
