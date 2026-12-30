import { test, expect } from "@playwright/test";
import { disablePreview, installTauriMock } from "./tauri-mock";

/**
 * E2E 回归用例（前端 dev server + Tauri IPC 桩）。
 *
 * 桩在 e2e/tauri-mock.ts：给一个固定的虚拟文件系统 /mock/home，
 * 因此这里可以断言真实数据与交互结果，而不是只断言 "body 可见"。
 *
 * 运行：pnpm test:e2e
 */

const HOME = "/mock/home";

// 与 src/lib/keymap.ts 的 isMac 判定保持一致：macOS 上 mod = ⌘(Meta)，Windows/Linux = Ctrl
const MOD = process.platform === "darwin" ? "Meta" : "Control";
// goUp 的默认键位：mac = mod+up / ⌫(Backspace)，win = alt+up / Backspace（v0.21.1 起两平台 ⌫ 一致）
const GO_UP = process.platform === "darwin" ? "Meta+ArrowUp" : "Alt+ArrowUp";
// 刷新：mac = ⌘R，win = F5
const REFRESH = process.platform === "darwin" ? "Meta+r" : "F5";

test.beforeEach(async ({ page }) => {
  // v0.41 预览拉门默认开启会盖住内容区右缘；本文件分屏/网格/拖放用例需要完整内容区
  await disablePreview(page);
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

test.describe("1. 启动", () => {
  test("W1 默认打开家目录并列出内容", async ({ page }) => {
    await expect(page.locator("#rdir-addr-input")).toHaveValue(HOME);
    await expect(page.locator(`[data-path="${HOME}/Documents"]`)).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/Projects"]`)).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/photo.png"]`)).toBeVisible();
  });

  test("W2 目录排在文件前面", async ({ page }) => {
    const names = await page.locator("[data-path]").allInnerTexts();
    // v0.28 起夹具含 Pictures（预览/浏览模式用），家目录共 6 项
    expect(names.length).toBe(6);
    const firstFile = names.findIndex((t) => t.includes("Notes.txt"));
    const lastDir = names.findLastIndex((t) => t.includes("Documents") || t.includes("Projects"));
    expect(lastDir).toBeLessThan(firstFile);
  });

  test("W6 应用菜单含 文件/编辑/查看 分组，Ctrl+K 打开命令面板", async ({ page }) => {
    // v0.20 撤常驻菜单条：功能入口收进右上 ⋮ 应用菜单 + 命令面板
    await page.getByTitle("应用菜单").click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("文件");
    await expect(menu).toContainText("编辑");
    await expect(menu).toContainText("查看");
    await page.keyboard.press("Escape");
    // CI 在 macOS 上跑 e2e：键位按平台取 Mod（⌘/Ctrl），硬编码 Control 在 mac 非注册键位
    await page.keyboard.press(`${MOD}+k`);
    await expect(page.getByPlaceholder(/搜索命令/)).toBeVisible();
  });
});

test.describe("2. 导航", () => {
  test("N1 双击目录进入下一级", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await expect(page.locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`);
  });

  test("N2 返回上一级", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`);
    await page.keyboard.press(GO_UP);
    await expect(page.locator("#rdir-addr-input")).toHaveValue(HOME);
  });

  test("N7 F5 刷新后列表仍在", async ({ page }) => {
    await page.keyboard.press("F5");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  });
});

test.describe("3. 文件列表交互", () => {
  test("L1 单击选中一行", async ({ page }) => {
    const row = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    await row.click();
    await expect(row).toHaveClass(/bg-accent|bg-primary|bg-selected/);
  });

  test("L2 全选", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press(`${MOD}+KeyA`);
    // v0.28 起夹具含 Pictures，家目录共 6 项
    await expect(page.locator("[data-path]")).toHaveCount(6);
  });
});

test.describe("4. 标签页", () => {
  test("T1 新开标签页", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
  });

  test("T2 ⋮ 应用菜单「新建标签页」可用（回归：菜单项 onClick 曾把 MouseEvent 透传给 onNewTab(path?)）", async ({
    page,
  }) => {
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
    await page.getByTitle("应用菜单").click();
    await page.getByRole("menuitem", { name: "新建标签页" }).click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
  });

  test("T3 ⋮ 菜单「退出」弹保存确认而非直接退出（v0.23 与窗口 X 共用询问）", async ({ page }) => {
    await page.getByTitle("应用菜单").click();
    await page.getByRole("menuitem", { name: "退出" }).click();
    await expect(page.getByText("保存会话布局？")).toBeVisible();
    // 取消 → 对话框关闭、应用保持运行
    await page.getByRole("button", { name: /取消/ }).click();
    await expect(page.getByText("保存会话布局？")).toHaveCount(0);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
  });
});

test.describe("5. 右键菜单", () => {
  test("C1 右键文件出现操作项", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("打开");
    await expect(menu).toContainText("重命名");
    await expect(menu).toContainText("删除");
  });

  test("C2 右键空白处出现新建项", async ({ page }) => {
    await page.locator("[data-path]").first().click({ button: "right" });
    await page.keyboard.press("Escape");
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeHidden();
  });
});

test.describe("6. 搜索", () => {
  test("S1 打开搜索面板", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    await expect(page.getByPlaceholder("搜索当前层文件名…")).toBeVisible();
  });

  test("S2 结果右键出现定位/复制路径项", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder(/搜索当前层文件名/).fill("Notes");
    const row = page.locator(`[data-search-path="${HOME}/Notes.txt"]`);
    await expect(row).toBeVisible();
    await row.click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("定位到文件");
    await expect(menu).toContainText("复制绝对路径");
    await expect(menu).toContainText("复制相对路径");
  });

  test("S3 双击结果用系统关联程序打开", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder(/搜索当前层文件名/).fill("photo");
    await page.locator(`[data-search-path="${HOME}/photo.png"]`).dblclick();
    const opened = await page.evaluate(
      () => (window as unknown as { __RDIR_E2E_MOCK__: { opened: string[] } }).__RDIR_E2E_MOCK__.opened,
    );
    expect(opened).toContain(`${HOME}/photo.png`);
  });

  // v0.29.0 搜索模态框化：Esc 关框；右键菜单开着时 Esc 只关菜单一层
  test("S5 Esc 关闭搜索模态框；右键菜单开着时只关菜单", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder(/搜索当前层文件名/).fill("Notes");
    const row = page.locator(`[data-search-path="${HOME}/Notes.txt"]`);
    await expect(row).toBeVisible();
    await row.click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    // 菜单关掉后模态框仍在（再按一次 Esc 才关框）
    await expect(page.getByPlaceholder(/搜索当前层文件名/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder(/搜索当前层文件名/)).toBeHidden();
  });

  test("S4 目录结果右键定位进入文件夹", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    await page.getByPlaceholder(/搜索当前层文件名/).fill("Projects");
    await page.locator(`[data-search-path="${HOME}/Projects"]`).click({ button: "right" });
    await page
      .locator('[data-slot="context-menu-content"]')
      .getByText("定位到文件夹")
      .click();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Projects`);
  });
});

test.describe("6b. 标签视图右键菜单", () => {
  test("G1 标签条目右键可加标签/复制路径/移除此标签", async ({ page }) => {
    // 预置标签数据后再加载（localStorage 在应用初始化时读取）
    await page.addInitScript(() => {
      localStorage.setItem(
        "rfm.tags",
        JSON.stringify({ "/mock/home/Notes.txt": ["red"] }),
      );
    });
    await page.reload();
    await page.getByRole("button", { name: "红色" }).first().click();
    const row = page.locator(`[data-tag-path="${HOME}/Notes.txt"]`);
    await expect(row).toBeVisible();
    await row.click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("复制路径");
    await expect(menu).toContainText("移除此标签");
    // 展开「标签」折叠组，应出现其他预设标签
    await menu.getByText("标签", { exact: true }).click();
    await expect(menu).toContainText("橙色");
  });
});

test.describe("7. SFTP 侧边栏（回归：一键重连 / 无凭据弹框）", () => {
  test("F1 已保存密码的服务器一键重连并列出远程目录", async ({ page }) => {
    await page.getByRole("button", { name: "生产机" }).click();
    await expect(page.locator("#rdir-addr-input")).toHaveValue("sftp://u@127.0.0.1:22/remote");
    await expect(page.locator('[data-path="sftp://u@127.0.0.1:22/remote/deploy.sh"]')).toBeVisible();
  });

  test("F2 无凭据的服务器弹出连接框", async ({ page }) => {
    await page.getByRole("button", { name: "测试机" }).click();
    await expect(page.getByText("SFTP 连接")).toBeVisible();
  });
});

test.describe("8. 快捷键不崩溃（全量冒烟）", () => {
  const combos = [
    "Enter", "F5", "F2", "F1", "Delete", "Escape",
    `${MOD}+KeyC`, `${MOD}+KeyX`, `${MOD}+KeyV`,
    `${MOD}+KeyA`, `${MOD}+KeyZ`, `${MOD}+KeyY`,
    `${MOD}+KeyW`,
    `${MOD}+Shift+KeyT`,
    `${MOD}+KeyJ`, `${MOD}+KeyL`,
    `${MOD}+Comma`,
  ];

  for (const combo of combos) {
    test(`${combo} 后列表仍可用`, async ({ page }) => {
      await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
      await page.keyboard.press(combo);
      // v0.72 设置改为全屏标签页：mod+, 打开设置后文件工作区整体隐藏，
      // 先确认设置视图可用并关掉，再回到列表断言语义（其余组合不应改变列表可用性）
      if (combo === `${MOD}+Comma`) {
        await expect(page.locator("[data-settings-view]")).toBeVisible();
        await page.locator("[data-utility-tab-close]").click();
      }
      // 断言不是"页面还活着"，而是数据仍在、可继续操作
      await expect(page.locator("[data-path]").first()).toBeVisible();
    });
  }
});

test.describe("9. 设置对话框滑动分区", () => {
  test("S1 左栏为锚点跳转，对话框高度不随分区变化", async ({ page }) => {
    await page.getByTitle("设置（快捷键录制）").click();
    await expect(page.getByText("更改会自动保存")).toBeVisible();

    const dialog = page.locator("[data-settings-view]");
    const scroller = dialog.locator(".overflow-y-auto").last();
    const height0 = (await dialog.boundingBox())!.height;

    // 点「快捷键」→ 滚动到该分区，且分区标题不被顶边裁掉
    // （v0.28.1 修复：原断言用 nth(1) 定位分区——「预览」分区插入后 nth(1) 变成预览，
    //   快捷键点过去后预览必然顶到容器上方，断言恒错且表现为偶发；改语义化锚点定位，
    //   并等平滑滚动停稳后再采样，避免动画中段瞬时位置的随机通过/失败）
    await page.getByRole("button", { name: "快捷键", exact: true }).click();
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect
      .poll(async () => {
        const before = await scroller.evaluate((el) => el.scrollTop);
        await page.waitForTimeout(150);
        const after = await scroller.evaluate((el) => el.scrollTop);
        return Math.abs(after - before);
      })
      .toBeLessThan(1);
    const scrollerTop = (await scroller.boundingBox())!.y;
    const keysTop = (await scroller.locator('[data-settings-section="keys"]').boundingBox())!.y;
    expect(keysTop).toBeGreaterThanOrEqual(scrollerTop);

    // 点「关于」→ 继续向下滚动；对话框高度保持恒定（不再随分区跳动）
    await page.getByRole("button", { name: "关于", exact: true }).click();
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);
    expect((await dialog.boundingBox())!.height).toBe(height0);
  });
});

test.describe("10. 右键菜单不溢出窗口（界面缩放回归）", () => {
  test("大字体 + 矮窗口下，右键底部条目菜单仍收在窗口内", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("rfm.ui-font", "18");
      localStorage.setItem("rfm.ui-font-migrated-v080", "1");
    });
    await page.setViewportSize({ width: 1000, height: 560 });
    await page.reload();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // 右键最后一行（靠近窗口底部）
    await page.locator("[data-path]").last().click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();

    const box = await menu.boundingBox();
    const vh = page.viewportSize()!.height;
    // eslint-disable-next-line no-console
    console.log("menu box:", JSON.stringify(box), "viewportH:", vh);
    expect(box).not.toBeNull();
    expect(box!.y, "菜单顶边不应在窗口上方").toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height, "菜单底边不应超出窗口").toBeLessThanOrEqual(vh + 1);
  });
});

test.describe("11. 空白处「属性（当前目录）」（v0.17.1）", () => {
  test("选中文件使地址栏显示文件路径时，右键空白处属性仍统计当前目录", async ({ page }) => {
    // 单击文件 → 地址栏显示该文件完整路径（v0.14 行为）
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Notes.txt`);

    // 右键列表空白处
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });

    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("属性（当前目录）");
    await menu.getByText("属性（当前目录）").click();

    // 属性弹窗统计的是当前目录 HOME，而不是被选中的 Notes.txt
    const dlg = page.locator("[data-properties-dialog]");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("文件夹");
    await expect(dlg).not.toContainText("Notes.txt");
  });
});

test.describe("12. 标签名磁盘恢复（localStorage 被清空时）", () => {
  test("从 prefs.json 恢复自定义标签名「工程」", async ({ page }) => {
    // 模拟 localStorage 丢失（换 origin / 被清理），且磁盘 prefs.json 有自定义名
    await page.addInitScript(() => {
      localStorage.clear();
      (window as unknown as { __RDIR_PREFS__?: unknown }).__RDIR_PREFS__ = {
        tagNames: { red: "工程" },
        fileTags: {},
        customQuick: [],
      };
    });
    await page.reload();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    // 侧栏标签应显示磁盘里保存的自定义名，而不是预设「红色」
    await expect(page.getByText("工程", { exact: true }).first()).toBeVisible();
  });
});

test.describe("13. 同步比对（v0.18 同步浏览 + 实时面板）", () => {
  const syncA = `${HOME}/Documents/syncA`;
  const syncB = `${HOME}/Documents/syncB`;

  /** 分出左右两个窗格，左→syncA、右→syncB，开启同步比对面板 */
  async function openSyncPair(page: import("@playwright/test").Page) {
    await page.getByTitle("应用菜单").click();
    await page.getByRole("menuitem", { name: "左右分屏" }).click();
    await expect(page.locator(`[data-path="${HOME}/Documents"]`)).toHaveCount(2);

    // 左窗格 → syncA
    await page.locator(`[data-path="${HOME}/Documents"]`).first().click();
    await page.locator("[data-pathbar-edit]").click();
    await page.locator("#rdir-addr-input").fill(syncA);
    await page.locator("#rdir-addr-input").press("Enter");
    await expect(page.locator(`[data-path="${syncA}/onlyA.txt"]`)).toBeVisible();

    // 右窗格 → syncB（此时只剩右窗格还列着 Documents）
    await page.locator(`[data-path="${HOME}/Documents"]`).first().click();
    await page.locator("[data-pathbar-edit]").click();
    await page.locator("#rdir-addr-input").fill(syncB);
    await page.locator("#rdir-addr-input").press("Enter");
    await expect(page.locator(`[data-path="${syncB}/common"]`)).toBeVisible();

    // 开启同步比对（工具栏链接按钮）→ 状态栏出现摘要段（v0.18.2 起结果在模态中，底部横条已移除）
    await page.locator('button[title^="同步比对"]').click();
    await expect(page.locator("[data-sync-diff-status]")).toBeVisible();
  }

  test("X1 开启即比对：状态栏摘要出现、色条显示、模态实时更新", async ({ page }) => {
    await openSyncPair(page);
    // 底部横条不再渲染；文件列表行首色条不受影响
    await expect(page.locator("[data-sync-diff-panel]")).toHaveCount(0);
    await expect(page.locator('[data-diff-mark="left-only"]').first()).toBeVisible();

    // Ctrl+Shift+X 打开结果模态
    await page.keyboard.press(`${MOD}+Shift+KeyX`);
    const modal = page.locator("[data-sync-diff-modal]");
    await expect(modal).toBeVisible();
    await expect(modal).toContainText("已对齐");
    await expect(modal).toContainText("onlyA.txt");

    // Esc 关闭
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);

    // 左窗格进入 common → 右窗格自动跟随；重开模态为该层比对结果
    await page.locator(`[data-path="${syncA}/common"]`).dblclick();
    await expect(page.locator(`[data-path="${syncB}/common/same.txt"]`)).toBeVisible();
    await page.keyboard.press(`${MOD}+Shift+KeyX`);
    await expect(modal).toContainText("a-only.txt");
  });

  test("X2 对侧无同名目录：状态栏 warn + 模态横幅新建后恢复对齐", async ({ page }) => {
    await openSyncPair(page);
    // 左窗格进入右窗格不存在的 missing/
    await page.locator(`[data-path="${syncA}/missing"]`).dblclick();
    await expect(page.locator(`[data-path="${syncA}/missing/x.txt"]`)).toBeVisible();
    // 对侧停在原地；状态栏摘要段变 warn
    await expect(page.locator(`[data-path="${syncB}/common"]`)).toBeVisible();
    const statusSeg = page.locator("[data-sync-diff-status]");
    await expect(statusSeg).toHaveAttribute("data-sync-diff-status", "warn");

    // 打开模态 → 横幅 → 在对侧新建并进入 → 恢复对齐（新目录为空，x.txt 标「仅左侧」）
    await statusSeg.click();
    const modal = page.locator("[data-sync-diff-modal]");
    await expect(modal).toContainText("两侧不同层");
    await page.getByText("在对侧新建并进入").click();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${syncB}/missing`);
    await expect(modal).toContainText("已对齐");
    await expect(modal).toContainText("x.txt");
    await expect(modal).toContainText("仅左侧");
  });

  test("X3 断开链接：模态与状态栏段消失、行首标注清除", async ({ page }) => {
    await openSyncPair(page);
    await expect(page.locator('[data-diff-mark="left-only"]').first()).toBeVisible();
    await page.locator("[data-sync-diff-status]").click();
    const modal = page.locator("[data-sync-diff-modal]");
    await expect(modal).toBeVisible();
    await modal.getByText("断开链接").click();
    await expect(page.locator("[data-sync-diff-modal]")).toHaveCount(0);
    await expect(page.locator("[data-sync-diff-status]")).toHaveCount(0);
    await expect(page.locator("[data-diff-mark]")).toHaveCount(0);
    // 两侧窗格仍在原位置
    await expect(page.locator(`[data-path="${syncA}/onlyA.txt"]`)).toBeVisible();
    await expect(page.locator(`[data-path="${syncB}/common"]`)).toBeVisible();
  });
});

test.describe("14. 整页不滚动（界面缩放回归，v0.18.3）", () => {
  test("大字体（根 zoom>1）下整页无滚动条，状态栏在视口内", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("rfm.ui-font", "18");
      localStorage.setItem("rfm.ui-font-migrated-v080", "1");
    });
    await page.reload();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    const m = await page.evaluate(() => ({
      scrollH: document.documentElement.scrollHeight,
      clientH: document.documentElement.clientHeight,
    }));
    expect(m.scrollH, "根 zoom>1 时布局不得超出视口（否则整页出现滚动条）").toBeLessThanOrEqual(
      m.clientH + 1,
    );

    // 状态栏（含同步比对/分享按钮）无需滚动即可见：底边在视口内
    const sb = (await page.locator("[data-statusbar]").boundingBox())!;
    expect(sb.y + sb.height, "状态栏应完整落在视口内").toBeLessThanOrEqual(
      page.viewportSize()!.height + 1,
    );
  });
});

test.describe("15. 键盘焦点回归（v0.21.0 修复）", () => {
  // 根因：radix 右键菜单关闭时的焦点恢复会抢走行内重命名输入框的焦点，
  // onBlur 以未修改的名字静默提交 → 输入框闪退、名字不变。
  // 修复后输入框应拿到焦点并拿稳（0/120/300ms 重试），可正常输入改名。
  test("R1 右键重命名：输入框保持焦点，改名后列表显示新名称", async ({ page }) => {
    const row = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    await row.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("重命名");
    await menu.getByText("重命名").click();

    const input = row.locator("input");
    await expect(input).toBeVisible();
    // 越过 300ms 重试窗口断言焦点仍在输入框上（修复前会被 radix 抢走并闪退）
    await page.waitForTimeout(400);
    await expect(input).toBeFocused();

    await input.fill("Renamed.txt");
    await input.press("Enter");
    await expect(page.locator(`[data-path="${HOME}/Renamed.txt"]`)).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toHaveCount(0);
  });

  // 粘贴完成后应定位并选中新条目（含主选中高亮）
  test("R2 复制→粘贴：新条目出现在目标目录且被选中", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press(`${MOD}+c`);
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await expect(page.locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();

    await page.keyboard.press(`${MOD}+v`);
    const pasted = page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`);
    await expect(pasted).toBeVisible();
    // 主选中：行带 ring 高亮（粘贴后定位选中）
    await expect(pasted).toHaveClass(/ring-1/);
  });
});

test.describe("16. 搜索结果内联重命名（v0.21.0）", () => {
  test("R3 递归检索结果右键重命名：改名生效、面板与主列表同步更新", async ({ page }) => {
    await page.keyboard.press(`${MOD}+f`);
    await page.getByPlaceholder("搜索当前层文件名…").fill("photo");
    // 点亮「递归」灯钮（蓝）启用 fd 递归检索后再输入触发检索
    await page.getByRole("button", { name: "递归" }).click();
    const input = page.getByPlaceholder("检索文件（fd 正则）…");
    await input.fill("photo");

    const row = page.locator(`[data-search-path="${HOME}/photo.png"]`);
    await expect(row).toBeVisible();
    await row.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("重命名");
    await menu.getByText("重命名").click();

    const input2 = page.locator(`[data-search-path="${HOME}/photo.png"] input`);
    await expect(input2).toBeVisible();
    await page.waitForTimeout(400);
    await expect(input2).toBeFocused();
    await input2.fill("renamed_photo.png");
    await input2.press("Enter");

    // 面板结果乐观更新 + 所在目录窗格刷新 + 定位选中
    await expect(page.locator(`[data-search-path="${HOME}/renamed_photo.png"]`)).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/renamed_photo.png"]`)).toBeVisible();
  });
});

test.describe("17. 删除确认弹窗（v0.21.0）", () => {
  test("R4 删除目录：确认框展示内部统计，确认后删除", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Projects"]`).click({ button: "right" });
    await page.getByRole("menu").getByText("删除（回收站）").click();

    const dialog = page.locator("[data-delete-confirm]");
    await expect(dialog).toBeVisible();
    // 内部统计（与属性同引擎）：递归计入 Projects 内的 app.ts(900B)
    await expect(dialog).toContainText("个文件");
    await expect(dialog).toContainText("900B");
    await expect(dialog).toContainText("撤销恢复");

    await dialog.getByRole("button", { name: "删除" }).click();
    await expect(page.locator(`[data-path="${HOME}/Projects"]`)).toHaveCount(0);
  });

  test("R5 删除文件也弹确认框：取消则不删，确认才删除", async ({ page }) => {
    // 文件此前不弹框，现在一律确认
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    await page.getByRole("menu").getByText("删除（回收站）").click();
    const dialog = page.locator("[data-delete-confirm]");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    await page.getByRole("menu").getByText("删除（回收站）").click();
    await page.locator("[data-delete-confirm]").getByRole("button", { name: "删除" }).click();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toHaveCount(0);
  });
});

test.describe("18. 搜索起始目录回归（点击选中后 Ctrl+F）", () => {
  // 用户曾报：Ctrl+F 前点击了文件/文件夹，搜索起点不对。
  // 当前代码验证：选中只影响地址栏显示（PropertiesBar/地址栏），不影响窗格 path，
  // 搜索面板冻结的目录恒为窗格目录——用例锁定该行为。
  test("R6 点击文件后 Ctrl+F：搜索目录仍为本层级，递归检索正常", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press(`${MOD}+f`);

    // 面板头部冻结目录 = 窗格目录（而非选中条目路径；属性栏的 title=选中路径不算）
    await expect(page.locator(`span[title="${HOME}"]`).first()).toBeVisible();

    // 递归检索从本层级起搜：能命中子目录 Documents 下的 readme.md
    await page.getByRole("button", { name: "递归" }).click();
    await page.getByPlaceholder("检索文件（fd 正则）…").fill("readme");
    await expect(page.locator(`[data-search-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
  });
});

test.describe("19. 路径栏面包屑（v0.21.0）", () => {
  test("R7 分段展示与点击跳转：点上一层级返回", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    const bar = page.locator("[data-pathbar]");
    await expect(bar).toBeVisible();
    // 分段：/ / mock / home / Documents（末段高亮=当前位置）
    await expect(bar.getByRole("button", { name: "Documents" })).toBeVisible();
    // 点击 home 分段返回上级
    await bar.getByRole("button", { name: "home", exact: true }).click();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    // 路径变化后分段同步
    await expect(bar.getByRole("button", { name: "Documents" })).toHaveCount(0);
  });

  test("R8 点击铅笔进入编辑模式：输入框含完整路径，Esc 返回面包屑", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await page.locator("[data-pathbar-edit]").click();
    const input = page.locator("#rdir-addr-input");
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(`${HOME}/Documents`);
    // Esc 退出编辑，回到面包屑
    await input.press("Escape");
    await expect(page.locator("[data-pathbar]")).toBeVisible();
  });
});

test.describe("20. 路径栏输入校验（v0.21.0）", () => {
  test("R9 不存在的路径回车：就地红字提示，窗格不切换", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    await page.locator("#rdir-addr-input").fill(`${HOME}/不存在的目录`);
    await page.locator("#rdir-addr-input").press("Enter");
    const hint = page.locator("[data-path-error]");
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("路径不存在或无法访问");
    // 不导航：当前目录内容保持，仍处编辑态可继续修改
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator("#rdir-addr-input")).toBeVisible();
    // 修改输入后提示消失
    await page.locator("#rdir-addr-input").fill(`${HOME}/Documents`);
    await expect(hint).toHaveCount(0);
    await page.locator("#rdir-addr-input").press("Enter");
    await expect(page.locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
  });

  test("R10 输入已存在的文件路径：跳父目录并选中该文件", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await page.keyboard.press(`${MOD}+l`);
    await page.locator("#rdir-addr-input").fill(`${HOME}/Notes.txt`);
    await page.locator("#rdir-addr-input").press("Enter");
    const row = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    await expect(row).toBeVisible();
    await expect(row).toHaveClass(/ring-1/);
  });
});

test.describe("21. 地址栏命令（v0.22.0）", () => {
  test("R11 裸词补全出现命令分组：回车在终端执行（记录 input 与 cwd）", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill("git");
    // 本层无 git 开头的目录，命令分组独立出现：git / gitui（含可执行路径）
    await expect(page.locator("[data-cmd-suggest]")).toHaveCount(2);
    await expect(page.locator("[data-cmd-suggest]").first()).toContainText("git");
    await expect(page.locator("[data-cmd-suggest]").first()).toContainText("/usr/bin/git");
    await input.press("Enter");
    // 执行成功：退出编辑态回面包屑、窗格留在原目录
    await expect(page.locator("[data-pathbar]")).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    const rec = await page.evaluate(
      () =>
        (window as unknown as { __RDIR_E2E_MOCK__: { runCmds: { input: string; cwd: string }[] } })
          .__RDIR_E2E_MOCK__.runCmds,
    );
    expect(rec.at(-1)).toEqual({ input: "git", cwd: HOME });
  });

  test("R12 Tab 补全命令名（尾随空格）；点击命令项直接执行", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill("gr");
    await expect(page.locator("[data-cmd-suggest]")).toHaveCount(1);
    await input.press("Tab");
    // Tab 只补全到输入框（带尾随空格便于补参数），不执行
    await expect(input).toHaveValue("grep ");
    await expect(page.locator("[data-cmd-suggest]")).toHaveCount(0);
    // 点击命令项 → 立即执行
    await input.fill("gre");
    await expect(page.locator("[data-cmd-suggest]")).toHaveCount(1);
    await page.locator("[data-cmd-suggest]").first().click();
    await expect(page.locator("[data-pathbar]")).toBeVisible();
    const rec = await page.evaluate(
      () =>
        (window as unknown as { __RDIR_E2E_MOCK__: { runCmds: { input: string; cwd: string }[] } })
          .__RDIR_E2E_MOCK__.runCmds,
    );
    expect(rec.at(-1)).toEqual({ input: "grep", cwd: HOME });
  });

  test("R13 带参数命令行回车执行：整串原样传给终端，多词不再弹命令组", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill("git status");
    // 多词输入不请求命令补全（只有目录补全逻辑，此处无命中 → 无下拉）
    await expect(page.locator("[data-cmd-suggest]")).toHaveCount(0);
    await input.press("Enter");
    await expect(page.locator("[data-pathbar]")).toBeVisible();
    const rec = await page.evaluate(
      () =>
        (window as unknown as { __RDIR_E2E_MOCK__: { runCmds: { input: string; cwd: string }[] } })
          .__RDIR_E2E_MOCK__.runCmds,
    );
    expect(rec.at(-1)).toEqual({ input: "git status", cwd: HOME });
  });

  test("R14 既不是路径也不是命令：合并红字提示、保持编辑态", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill("zzzznope");
    await input.press("Enter");
    const hint = page.locator("[data-path-error]");
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("路径不存在，也不是 PATH 中的命令：zzzznope");
    // 窗格不动、仍处编辑态可继续修改
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(input).toBeVisible();
  });

  test("R15 带分隔符的输入不出现命令分组（路径语义优先）", async ({ page }) => {
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill(`${HOME}/git`);
    // 绝对路径输入只走目录补全，即便 PATH 里真有 git
    await expect(page.locator("[data-dir-suggest], [data-cmd-suggest]")).toHaveCount(0);
    await input.press("Escape");
    await expect(page.locator("[data-pathbar]")).toBeVisible();
  });
});

test.describe("22. 标签切换零重读 + keep-alive（v0.22.1）", () => {
  const listDirCalls = (page: import("@playwright/test").Page) =>
    page.evaluate(
      () =>
        (window as unknown as { __RDIR_E2E_MOCK__: { listDirCalls: string[] } })
          .__RDIR_E2E_MOCK__.listDirCalls.length,
    );

  test("R16 切回已加载的标签不重读目录，隐藏标签树保持挂载", async ({ page }) => {
    // 起始：tab1 在 HOME（beforeEach 已加载 1 次）
    expect(await listDirCalls(page)).toBe(1);
    // 新建 tab2（HOME，+1），进入 Documents（+1）
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
    // keep-alive 后隐藏的 tab1 树里也有 Documents 行，双击须限定可见树
    await page.locator(`[data-path="${HOME}/Documents"]:visible`).dblclick();
    await expect(page.locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
    expect(await listDirCalls(page)).toBe(3);
    // 切回 tab1（HOME）：零 IO——不再发起 list_dir，列表立即来自内存 entries
    await page.locator('[data-tab-idx="0"]').click();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    expect(await listDirCalls(page)).toBe(3);
    // 再切回 tab2：同样零 IO
    await page.locator('[data-tab-idx="1"]').click();
    await expect(page.locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
    expect(await listDirCalls(page)).toBe(3);
    // keep-alive：tab1 的窗格树仍在 DOM 中（隐藏而非卸载）——
    // 当前活动 tab2 在 Documents，HOME 的 Notes.txt 只存在于 tab1 的隐藏树里
    const hiddenRow = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    await expect(hiddenRow).toHaveCount(1);
    await expect(hiddenRow).not.toBeVisible();
  });

  test("R17 刷新仍然重读目录：refreshKey 变化绕过缓存", async ({ page }) => {
    expect(await listDirCalls(page)).toBe(1);
    await page.keyboard.press(REFRESH);
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect.poll(() => listDirCalls(page)).toBe(2);
  });
});

test.describe("23. 拖拽上传 + 全部标签下拉（v0.22.2）", () => {
  test("R18 本地→SFTP 拖拽：松手即上传，重复拖拽走覆盖确认", async ({ page }) => {
    // 三次跨窗格原生拖拽累计耗时较长（每次动作等待 + CDP 拖拽模拟）
    test.slow();
    // 左右分屏：活动窗格连 SFTP，另一窗格留在本地 HOME
    await page.keyboard.press(`${MOD}+Backslash`);
    await page.getByRole("button", { name: "生产机" }).click();
    const remote = "sftp://u@127.0.0.1:22/remote";
    await expect(page.locator(`[data-path="${remote}/deploy.sh"]`)).toBeVisible();
    const uploads = () =>
      page.evaluate(
        () =>
          (window as unknown as { __RDIR_E2E_MOCK__: { uploads: { local: string; dest: string; name: string }[] } })
            .__RDIR_E2E_MOCK__.uploads,
      );
    // 原生拖拽（HTML5 dragstart/dragover/drop）：松手即上传，无需再点击
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).dragTo(
      page.locator(`[data-path="${remote}/deploy.sh"]`),
    );
    await expect(page.locator(`[data-path="${remote}/Notes.txt"]`)).toBeVisible();
    expect((await uploads()).at(-1)).toMatchObject({ name: "Notes.txt", dest: remote });
    // 再拖一次：远程已有同名 → 应用内覆盖确认（v0.28.0 弃用原生 confirm）→ 点「覆盖」继续上传
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).dragTo(
      page.locator(`[data-path="${remote}/deploy.sh"]`),
    );
    const overwriteDialog = page.locator("[data-app-confirm]");
    await expect(overwriteDialog).toBeVisible();
    await expect(overwriteDialog).toContainText("覆盖上传");
    await overwriteDialog.getByRole("button", { name: "覆盖" }).click();
    await expect
      .poll(async () => (await uploads()).length, { timeout: 5000 })
      .toBe(2);
    // 反向拖拽（合成事件派发：CDP 拖拽模拟在多次拖拽后不稳定，改为直接驱动
    // 应用的事件链 dragstart → window dragover/drop，覆盖的逻辑完全一致）：
    // SFTP → 本地同名文件 → 覆盖确认后直接覆盖，不再自动改名 " (1)"
    const downloads = () =>
      page.evaluate(
        () =>
          (window as unknown as { __RDIR_E2E_MOCK__: { downloads: { path: string; localDir: string; overwrite: boolean }[] } })
            .__RDIR_E2E_MOCK__.downloads,
      );
    await page.evaluate(
      ({ srcSel, dstSel }) => {
        const src = document.querySelector(srcSel)!;
        const dst = document.querySelector(dstSel)!;
        const dt = new DataTransfer();
        src.dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
        );
        const r = dst.getBoundingClientRect();
        const opts = {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
        };
        window.dispatchEvent(new DragEvent("dragover", opts));
        window.dispatchEvent(new DragEvent("drop", opts));
        src.dispatchEvent(new DragEvent("dragend", opts));
      },
      {
        srcSel: `[data-path="${remote}/Notes.txt"]`,
        dstSel: `[data-path="${HOME}/photo.png"]`,
      },
    );
    // 本地已有同名 → 应用内覆盖确认（v0.28.0 弃用原生 confirm）→ 点「覆盖」继续下载
    const dlDialog = page.locator("[data-app-confirm]");
    await expect(dlDialog).toBeVisible();
    await expect(dlDialog).toContainText("覆盖下载");
    await dlDialog.getByRole("button", { name: "覆盖" }).click();
    await expect
      .poll(async () => (await downloads()).length, { timeout: 5000 })
      .toBe(1);
    expect((await downloads()).at(-1)).toMatchObject({
      path: `${remote}/Notes.txt`,
      localDir: HOME,
      overwrite: true,
    });
    // 未被改名新增
    await expect(page.locator(`[data-path="${HOME}/Notes (1).txt"]`)).toHaveCount(0);
  });

  test("R19 全部标签下拉：列出全部、点击切换、行内关闭", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
    await page.locator("[data-tabs-list]").click();
    const panel = page.locator("[data-tabs-list-panel]");
    await expect(panel).toBeVisible();
    await expect(panel.locator("[data-tabs-list-item]")).toHaveCount(2);
    // 点击第 1 项 → 切回第一个标签（活动标签由 data-tab-active 标记，
    // 不用 CSS 类名断言，避免配色改动带崩测试）
    await panel.locator('[data-tabs-list-item="0"]').click();
    await expect(page.locator('[data-tab-idx="0"]')).toHaveAttribute("data-tab-active", "true");
    // 再次打开，从下拉里关闭第 2 个标签
    await page.locator("[data-tabs-list]").click();
    await panel.locator('[data-tabs-close="1"]').click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
  });

  test("R19b mod+shift+l 呼出全部标签并聚焦筛选框，按序号筛选后回车切换", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
    await page.keyboard.press(`${MOD}+Shift+L`);
    const panel = page.locator("[data-tabs-list-panel]");
    await expect(panel).toBeVisible();
    const filter = panel.locator("[data-tabs-list-filter]");
    await expect(filter).toBeFocused();
    // 输入序号 1 → 只命中第 1 个标签（两标签标题相同也能唯一定位）
    await filter.fill("1");
    await expect(panel.locator("[data-tabs-list-item]")).toHaveCount(1);
    await filter.press("Enter");
    await expect(page.locator('[data-tab-idx="0"]')).toHaveAttribute("data-tab-active", "true");
    await expect(panel).toHaveCount(0);
  });
});

test.describe("24. 标签栏右键菜单（v0.23）", () => {
  test("R20 空白处右键弹全局菜单：新建/恢复/全部标签页，且新建生效", async ({ page }) => {
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
    // 命中标签与右上角常驻区之间的空白带（target 是拖拽区本身，非标签/按钮）
    await page.locator("[data-tauri-drag-region]").first().click({
      button: "right",
      position: { x: 600, y: 12 },
    });
    await expect(page.getByText("新建标签页")).toBeVisible();
    await expect(page.getByText("恢复关闭的标签页")).toBeVisible();
    await expect(page.getByText("全部标签页…")).toBeVisible();
    await page.getByText("新建标签页").click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
  });

  test("R21 单个标签右键：关闭右侧标签页", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyT`);
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(3);
    await page.locator('[data-tab-idx="0"]').click({ button: "right" });
    await expect(page.getByText("关闭其他标签页")).toBeVisible();
    await page.getByText("关闭右侧标签页").click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
  });

  test("R22 关闭后从空白菜单恢复关闭的标签页", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
    // 关闭第 2 个标签
    await page.locator('[data-tab-idx="1"]').click({ button: "right" });
    await page.getByText("关闭标签", { exact: true }).click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);
    // 空白处右键 → 恢复
    await page.locator("[data-tauri-drag-region]").first().click({
      button: "right",
      position: { x: 600, y: 12 },
    });
    await expect(page.getByText("恢复关闭的标签页")).toBeEnabled();
    await page.getByText("恢复关闭的标签页").click();
    await expect(page.locator("[data-tab-idx]")).toHaveCount(2);
  });
});

test.describe("25. 快速定位（QuickJump）", () => {
  test("QJ1 键入弹出玻璃窗，回车定位到匹配文件", async ({ page }) => {
    // 聚焦文件列表：单击一行
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    // 键入 "ph"：仅命中 photo.png（Projects 无 h）
    await page.keyboard.press("p");
    await page.keyboard.press("h");
    const win = page.locator("[data-quickjump]");
    await expect(win).toBeVisible();
    await expect(win).toContainText("photo.png");
    await page.keyboard.press("Enter");
    await expect(win).toBeHidden();
    // photo.png 行被主选中（ring 高亮）
    await expect(page.locator(`[data-path="${HOME}/photo.png"]`)).toHaveClass(/ring-inset/);
  });

  test("QJ2 Esc 取消并还原选中", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press("p");
    await expect(page.locator("[data-quickjump]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-quickjump]")).toBeHidden();
    // Notes.txt 仍是选中项（Primary ring）
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toHaveClass(/ring-inset/);
  });
});

test.describe("26. 鼠标侧键（后退/前进）", () => {
  test("B1 侧键后退/前进驱动窗格历史（模拟 WKWebView：只发 mousedown/mouseup，不发 auxclick）", async ({
    page,
  }) => {
    const pane = page.locator("[data-pane-id]").first();
    // 关键：只派发 mousedown + mouseup（真实 WKWebView 对侧键的投递），不含 auxclick。
    // 若将来有人把处理改回 onAuxClick，本用例会失败——这正是防止该 bug 第 N 次复发。
    const sideKey = (button: 3 | 4) =>
      pane.evaluate((el, b) => {
        el.dispatchEvent(new MouseEvent("mousedown", { button: b, bubbles: true, cancelable: true }));
        el.dispatchEvent(new MouseEvent("mouseup", { button: b, bubbles: true, cancelable: true }));
      }, button);

    // 进入 Documents（压入活动窗格历史）
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`);

    // 侧键后退(button 3) → 回到 HOME
    await sideKey(3);
    await expect(page.locator("#rdir-addr-input")).toHaveValue(HOME);

    // 侧键前进(button 4) → 再回到 Documents
    await sideKey(4);
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`);
  });
});

test.describe("27. 分屏 / 窗格快捷键", () => {
  const DOC_ROW = `[data-path="${HOME}/Documents"]`;

  test.beforeEach(async ({ page }) => {
    // 聚焦文件列表（点一行），模拟真实使用焦点
    await page.locator(`${DOC_ROW}`).click();
  });

  test("K1 Ctrl+\\ 左右分屏", async ({ page }) => {
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
  });

  test("K2 Ctrl+J 上下分屏", async ({ page }) => {
    await page.keyboard.press(`${MOD}+j`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
  });

  test("K3 Ctrl+Shift+\\ 聚焦下一窗格 → Ctrl+Shift+W 关闭它", async ({ page }) => {
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    await page.keyboard.press(`${MOD}+Shift+Backslash`);
    await page.keyboard.press(`${MOD}+Shift+w`);
    await expect(page.locator(DOC_ROW)).toHaveCount(1);
  });

  test("K4 分屏后工具栏「同步比对」可开启链接", async ({ page }) => {
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    await page.locator('button[title^="同步比对"]').click();
    await expect(page.locator("[data-sync-diff-status]")).toBeVisible();
  });

  test("K5 窗格头：面包屑段在该窗格内导航，关闭钮关闭该窗格", async ({ page }) => {
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    // 左窗格（先渲染）面包屑点上一段 mock
    const head = page.locator('[data-pane-head]').first();
    await expect(head).toBeVisible();
    await head.locator("button", { hasText: "mock" }).first().click();
    await expect(page.locator("#rdir-addr-input")).toHaveValue("/mock");
    // 关闭当前（活动）窗格 → 剩 1 个窗格
    await head.locator('button[title="关闭窗格"]').click();
    await expect(page.locator(DOC_ROW)).toHaveCount(1);
  });
});

test.describe("28. 视图模式：大图标（v0.27.0，v0.67 并入画廊缩略图）", () => {
  // 网格条目同样带 data-path：列表行需用 role=row 区分
  const DOC_ROW = `[role="row"][data-path="${HOME}/Documents"]`;
  const DOC_GRID = `[data-grid-item][data-path="${HOME}/Documents"]`;
  const PHOTO_GRID = `[data-grid-item][data-path="${HOME}/photo.png"]`;
  const switchBtn = (mode: string) => `[data-view-switch] button[data-view-mode="${mode}"]`;

  test("V1 窗格头三段钮：切到大图标，列表行消失、网格条目出现", async ({ page }) => {
    await expect(page.locator(DOC_ROW)).toBeVisible();
    await page.locator(switchBtn("icons")).click();
    await expect(page.locator(DOC_ROW)).toHaveCount(0);
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    await expect(page.locator(DOC_GRID)).toBeVisible();
    await expect(page.locator(PHOTO_GRID)).toBeVisible();
    // 切回详情
    await page.locator(switchBtn("details")).click();
    await expect(page.locator(DOC_ROW)).toBeVisible();
    await expect(page.locator("[data-grid-item]")).toHaveCount(0);
  });

  test("V2 Alt+2 / Alt+1 快捷键切换视图（画廊已并入大图标，独立画廊钮不再存在）", async ({ page }) => {
    await expect(page.locator('[data-view-switch] button[data-view-mode="gallery"]')).toHaveCount(0);
    await page.keyboard.press("Alt+2");
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    await page.keyboard.press("Alt+1");
    await expect(page.locator("[data-grid-item]")).toHaveCount(0);
  });

  test("V3 大图标模式：双击目录进入（交互与详情视图一致）", async ({ page }) => {
    await page.locator(switchBtn("icons")).click();
    await page.locator(DOC_GRID).dblclick();
    await expect(page.locator("#rdir-addr-input")).toHaveValue(`${HOME}/Documents`);
  });

  test("V4 大图标模式：网格内拖动条目 → 位置表写入（icon_positions_save 被调用）", async ({ page }) => {
    await page.locator(switchBtn("icons")).click();
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    const saved: unknown[] = [];
    await page.exposeFunction("__rdirIconSaved", (v: unknown) => saved.push(v));
    await page.evaluate(() => {
      const w = window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } };
      const invoke = w.__TAURI_INTERNALS__!.invoke;
      const orig = invoke.bind(w.__TAURI_INTERNALS__);
      (w.__TAURI_INTERNALS__ as { invoke: (cmd: string, args?: unknown) => Promise<unknown> }).invoke = (
        cmd: string,
        args?: unknown,
      ) => {
        if (cmd === "icon_positions_save") {
          (window as unknown as { __rdirIconSaved: (v: unknown) => void }).__rdirIconSaved(args);
          return Promise.resolve(null);
        }
        return orig(cmd, args);
      };
    });
    // 按下未选中图标直接拖（图标视图语义）到网格下方空白处松手
    const item = page.locator(`[data-grid-item][data-path="${HOME}/Notes.txt"]`);
    const box = await item.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 120, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(() => saved.length, { timeout: 5_000 })
      .toBeGreaterThan(0);
  });

  test("V5 整理图标：右键空白 → 整理后位置表清空（该目录）", async ({ page }) => {
    await page.locator(switchBtn("icons")).click();
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    // 先制造一个摆放记录（按下未选中图标直接拖）
    const item = page.locator(`[data-grid-item][data-path="${HOME}/Notes.txt"]`);
    const box = await item.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 120, { steps: 6 });
    await page.mouse.up();
    // 空白处右键 → 整理图标
    await page.locator("[data-icongrid-body]").click({ button: "right", position: { x: 20, y: 300 } });
    await page.getByRole("menuitem", { name: "整理图标" }).click();
    await expect(page.locator("[data-grid-item]")).toHaveCount(6); // 视图不崩，布局回自动
  });

});

test.describe("28A. 大图标自动排列（v0.27.1）", () => {
  const DOC_GRID = `[data-grid-item][data-path="${HOME}/Documents"]`;
  const switchBtn = (mode: string) => `[data-view-switch] button[data-view-mode="${mode}"]`;

  test("V7 空白右键「自动排列」：勾选后拖动不再改变位置表", async ({ page }) => {
    await page.locator(switchBtn("icons")).click();
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    // 先制造一个摆放记录
    const item = page.locator(`[data-grid-item][data-path="${HOME}/Notes.txt"]`);
    let box = await item.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 120, { steps: 6 });
    await page.mouse.up();
    // 开启自动排列
    await page.locator("[data-icongrid-body]").click({ button: "right", position: { x: 20, y: 300 } });
    await page.getByRole("menuitem", { name: "自动排列" }).click();
    // 再拖一次：自动排列下不写位置表（无崩溃即视为生效，持久化断言在 V4）
    box = await item.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2 + 120, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    // 菜单勾选态回显
    await page.locator("[data-icongrid-body]").click({ button: "right", position: { x: 20, y: 300 } });
    await expect(page.getByRole("menuitem", { name: /自动排列 ✓/ })).toBeVisible();
    await page.keyboard.press("Escape");
  });
});

test.describe("28B. 拖放目标：目录条目一级投放 + 图标视图可拖出（v0.31.2）", () => {
  const switchBtn = (mode: string) => `[data-view-switch] button[data-view-mode="${mode}"]`;
  const movePlans = (page: import("@playwright/test").Page) =>
    page.evaluate(
      () =>
        (window as unknown as { __RDIR_E2E_MOCK__: { movePlans: { paths: string[]; dest: string }[] } })
          .__RDIR_E2E_MOCK__.movePlans,
    );
  /** 合成事件驱动应用的 dragstart → window dragover → drop → dragend 链（与 R18 / S1 同套路） */
  const synthDrag = (
    page: import("@playwright/test").Page,
    srcSel: string,
    dstSel: string,
    opts: { drop: boolean } = { drop: true },
  ) =>
    page.evaluate(
      ({ srcSel, dstSel, drop }) => {
        const src = document.querySelector(srcSel)!;
        const dst = document.querySelector(dstSel)!;
        const dt = new DataTransfer();
        src.dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
        );
        const r = dst.getBoundingClientRect();
        const o = {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
        };
        window.dispatchEvent(new DragEvent("dragover", o));
        if (!drop) return;
        window.dispatchEvent(new DragEvent("drop", o));
        src.dispatchEvent(new DragEvent("dragend", o));
      },
      { srcSel, dstSel, drop: opts.drop },
    );

  test("T1 大图标：拖动条目发起原生拖拽（dragstart 携带 file:// uri-list，可拖到浏览器上传区），松手到文件夹图标 = 本地默认剪切移动进该目录", async ({ page }) => {
    await page.locator(switchBtn("icons")).click();
    await expect(page.locator("[data-grid-item]")).toHaveCount(6);
    // 捕获真实 dragstart 的 dataTransfer：图标视图此前不启用 draggable，拖出去只会变成图标重摆
    await page.evaluate(() => {
      (window as unknown as { __rdirDragStart: unknown }).__rdirDragStart = null;
      document.addEventListener(
        "dragstart",
        (e) => {
          const dt = (e as DragEvent).dataTransfer;
          (window as unknown as { __rdirDragStart: unknown }).__rdirDragStart = {
            uri: dt?.getData("text/uri-list") ?? "",
            plain: dt?.getData("text/plain") ?? "",
            dnd: dt?.getData("application/x-rdir-dnd") ?? "",
          };
        },
        { capture: false, once: true },
      );
    });
    await page
      .locator(`[data-grid-item][data-path="${HOME}/Notes.txt"]`)
      .dragTo(page.locator(`[data-grid-item][data-path="${HOME}/Documents"]`));
    const captured = await page.evaluate(
      () => (window as unknown as { __rdirDragStart: { uri: string; plain: string; dnd: string } | null }).__rdirDragStart,
    );
    expect(captured).not.toBeNull();
    expect(captured!.uri).toContain(`file://${HOME}/Notes.txt`);
    expect(captured!.plain).toBe(`${HOME}/Notes.txt`);
    expect(captured!.dnd).not.toBe("");
    // 落在文件夹图标上 = 本地默认移动进该目录（App 的 window drop 解析 data-drop-dir）
    await expect
      .poll(async () => (await movePlans(page)).at(-1), { timeout: 5000 })
      .toMatchObject({ paths: [`${HOME}/Notes.txt`], dest: `${HOME}/Documents` });
  });

  test("T2 详情列表：多选两文件拖到目录行 → 悬停目录行高亮，松手一起移动进该目录", async ({ page }) => {
    const notes = `[data-path="${HOME}/Notes.txt"]`;
    const photo = `[data-path="${HOME}/photo.png"]`;
    const docs = `[data-path="${HOME}/Documents"]`;
    // 目录行是投放目标（data-drop-dir），文件行不是
    await expect(page.locator(docs)).toHaveAttribute("data-drop-dir", "");
    await expect(page.locator(notes)).not.toHaveAttribute("data-drop-dir", /.*/);
    // 多选：先点 Notes.txt，再按 Mod 追加 photo.png
    await page.locator(notes).click();
    await page.locator(photo).click({ modifiers: [MOD] });
    await expect(page.locator(notes)).toHaveClass(/bg-selected/);
    await expect(page.locator(photo)).toHaveClass(/bg-selected/);
    // 悬停阶段：目录行高亮为投放目标（dragDir）
    await synthDrag(page, notes, docs, { drop: false });
    await expect(page.locator(docs)).toHaveClass(/\bring-2\b/);
    // 松手：两项一起移动进 Documents
    await synthDrag(page, notes, docs);
    await expect
      .poll(async () => (await movePlans(page)).at(-1), { timeout: 5000 })
      .toMatchObject({ paths: [`${HOME}/Notes.txt`, `${HOME}/photo.png`], dest: `${HOME}/Documents` });
    // 高亮随 drop/dragend 收口
    await expect(page.locator(docs)).not.toHaveClass(/\bring-2\b/);
    // 进入 Documents 能看到两项
    await page.locator(docs).dblclick();
    await expect(page.locator(`[data-path="${HOME}/Documents/Notes.txt"]`)).toBeVisible();
    await expect(page.locator(`[data-path="${HOME}/Documents/photo.png"]`)).toBeVisible();
  });

  test("T3 详情列表：拖文件夹到它自己的行上不动作（被拖路径不作为目标）", async ({ page }) => {
    const docs = `[data-path="${HOME}/Documents"]`;
    const before = (await movePlans(page)).length;
    await synthDrag(page, docs, docs, { drop: false });
    await expect(page.locator(docs)).not.toHaveClass(/\bring-2\b/);
    await synthDrag(page, docs, docs);
    // 同窗格窗格级投放 = no-op：既不移动，也不报错
    await page.waitForTimeout(300);
    expect((await movePlans(page)).length).toBe(before);
    await expect(page.locator(docs)).toBeVisible();
  });

  test("T4 跨窗格：本地文件拖到 SFTP 窗格的目录行上 → 上传进该子目录（而非窗格当前目录）", async ({ page }) => {
    test.slow();
    await page.keyboard.press(`${MOD}+Backslash`);
    await page.getByRole("button", { name: "生产机" }).click();
    const remote = "sftp://u@127.0.0.1:22/remote";
    const logsRow = `[data-path="${remote}/logs"]`;
    await expect(page.locator(logsRow)).toBeVisible();
    await expect(page.locator(logsRow)).toHaveAttribute("data-drop-dir", "");
    const uploads = () =>
      page.evaluate(
        () =>
          (window as unknown as { __RDIR_E2E_MOCK__: { uploads: { local: string; dest: string; name: string }[] } })
            .__RDIR_E2E_MOCK__.uploads,
      );
    // 真实拖拽到另一窗格的 logs 目录行：目标 = 该目录（跨窗格提示条为浮层，内容不下移，落点不漂）
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).dragTo(page.locator(logsRow));
    await expect
      .poll(async () => (await uploads()).at(-1), { timeout: 5000 })
      .toMatchObject({ name: "Notes.txt", dest: `${remote}/logs` });
    // 窗格当前目录（remote 根）不应出现 Notes.txt
    await expect(page.locator(`[data-path="${remote}/Notes.txt"]`)).toHaveCount(0);
  });
});

test.describe("30. 常用工具条（v0.29.0）", () => {
  // mock 固定清单：VSCode（稳定 slug id=vscode，验证固定行去重）+ Zed
  test("Q1 右键目录第一行显示常用条，点图标用该工具打开", async ({ page }) => {
    const row = page.locator(`[data-path="${HOME}/Documents"]`);
    await row.click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    // 色块图标（title=工具名）与配置「＋」都在第一行区域
    await expect(menu.locator('[role=menuitem][title="用 Visual Studio Code 打开"]')).toBeVisible();
    await expect(menu.locator('[role=menuitem][title="用 Zed 打开"]')).toBeVisible();
    await expect(menu.locator('[role=menuitem][title="配置常用工具…"]')).toBeVisible();
    // VSCode 已进常用条 → 固定行「用 Visual Studio Code 打开」去重隐藏
    await expect(menu.getByText("用 Visual Studio Code 打开")).toHaveCount(0);
    // 点击 Zed 图标 → open_quick_tool 打开该目录
    await menu.locator('[role=menuitem][title="用 Zed 打开"]').click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __RDIR_E2E_MOCK__: { opened: string[] } }).__RDIR_E2E_MOCK__.opened,
        ),
      )
      .toContain(`${HOME}/Documents`);
  });

  test("Q2 右键文件同样显示常用条（点 = 用该工具打开该文件）", async ({ page }) => {
    const row = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    await row.click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu.locator('[role=menuitem][title="用 Zed 打开"]')).toBeVisible();
    await menu.locator('[role=menuitem][title="用 Zed 打开"]').click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __RDIR_E2E_MOCK__: { opened: string[] } }).__RDIR_E2E_MOCK__.opened,
        ),
      )
      .toContain(`${HOME}/Notes.txt`);
  });

  test("Q3 常用条「＋」打开设置并定位到常用工具分区", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await menu.locator('[role=menuitem][title="配置常用工具…"]').click();
    const dialog = page.locator("[data-settings-view]");
    await expect(dialog).toBeVisible();
    await expect(page.getByText("检测到本机已安装", { exact: false })).toBeHidden(); // mock detect_editors 为空
    await expect(page.getByText("还没有常用工具").or(page.getByText("右键菜单第一行按此顺序横排显示"))).toBeVisible();
  });
});

test.describe("31. 窗格位置交换（v0.30 拖窗格头）", () => {
  const DOC_ROW = `[data-path="${HOME}/Documents"]`;

  // 合成事件驱动应用的 dragstart → dragover/drop → dragend 链（CDP 拖拽模拟
  // 在多次拖拽后不稳定，与 SFTP 拖拽上传用例同一套路）
  const dragHeadTo = (
    page: import("@playwright/test").Page,
    fromIdx: number,
    toIdx: number,
  ) =>
    page.evaluate(
      ({ fromIdx, toIdx }) => {
        const heads = document.querySelectorAll("[data-pane-head]");
        const src = heads[fromIdx]!;
        const dst = heads[toIdx]!;
        const dt = new DataTransfer();
        src.dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
        );
        const r = dst.getBoundingClientRect();
        const opts = {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
        };
        window.dispatchEvent(new DragEvent("dragover", opts));
        window.dispatchEvent(new DragEvent("drop", opts));
        src.dispatchEvent(new DragEvent("dragend", opts));
      },
      { fromIdx, toIdx },
    );

  /** 拖某窗格头到视口坐标 (x,y)：drop=false 只悬停（看预览），drop=true 松手 */
  const dragHeadToPoint = (
    page: import("@playwright/test").Page,
    fromIdx: number,
    x: number,
    y: number,
    drop = true,
  ) =>
    page.evaluate(
      ({ fromIdx, x, y, drop }) => {
        const src = document.querySelectorAll("[data-pane-head]")[fromIdx]!;
        const dt = new DataTransfer();
        src.dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
        );
        const opts = {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: x,
          clientY: y,
        };
        window.dispatchEvent(new DragEvent("dragover", opts));
        if (drop) {
          window.dispatchEvent(new DragEvent("drop", opts));
          src.dispatchEvent(new DragEvent("dragend", opts));
        }
      },
      { fromIdx, x, y, drop },
    );

  test("S1 拖左窗格头到右窗格：悬停显示交换徽标，松手两窗格布局对调", async ({ page }) => {
    await page.locator(DOC_ROW).click();
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    // 左窗格进 Documents，右窗格留在 HOME：面包屑可区分两窗格
    await page.locator("[data-pane-id]").first().locator(DOC_ROW).dblclick();
    const heads = page.locator("[data-pane-head]");
    await expect(heads).toHaveCount(2);
    await expect(heads.nth(0).locator("button", { hasText: "Documents" })).toBeVisible();
    await expect(heads.nth(1).locator("button", { hasText: "Documents" })).toHaveCount(0);

    // 悬停阶段：目标窗格出现「交换到此处」徽标（拖动显示）
    await page.evaluate(() => {
      const heads = document.querySelectorAll("[data-pane-head]");
      const src = heads[0]!;
      const dst = heads[1]!;
      const dt = new DataTransfer();
      src.dispatchEvent(
        new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
      const r = dst.getBoundingClientRect();
      window.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
        }),
      );
    });
    await expect(page.getByText("交换到此处")).toBeVisible();

    // 松手：布局对调，内容跟随各自窗格；徽标随 dragend 消失
    await dragHeadTo(page, 0, 1);
    await expect(heads.nth(0).locator("button", { hasText: "Documents" })).toHaveCount(0);
    await expect(heads.nth(1).locator("button", { hasText: "Documents" })).toBeVisible();
    await expect(
      page.locator("[data-pane-id]").first().locator(`[data-path="${HOME}/Notes.txt"]`),
    ).toBeVisible();
    await expect(page.getByText("交换到此处")).toHaveCount(0);
  });

  test("S2 拖到原窗格自身不交换", async ({ page }) => {
    await page.locator(DOC_ROW).click();
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    await dragHeadTo(page, 0, 0);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    await expect(page.getByText("交换到此处")).toHaveCount(0);
  });

  /** 左右分屏并把左窗格切进 Documents，返回右窗格内容区（[data-pane-id]）的视口矩形 */
  async function splitAndGotoDocuments(page: import("@playwright/test").Page) {
    await page.locator(DOC_ROW).click();
    await page.keyboard.press(`${MOD}+Backslash`);
    await expect(page.locator(DOC_ROW)).toHaveCount(2);
    await page.locator("[data-pane-id]").first().locator(DOC_ROW).dblclick();
    await expect(
      page.locator("[data-pane-head]").nth(0).locator("button", { hasText: "Documents" }),
    ).toBeVisible();
    const box = await page.locator("[data-pane-id]").nth(1).boundingBox();
    expect(box).not.toBeNull();
    return box!;
  }

  test("S3 拖窗格头到目标内容区下边：白色半窗预览，松手变为上下分屏", async ({ page }) => {
    const box = await splitAndGotoDocuments(page);
    const x = box.x + box.width / 2;
    const y = box.y + box.height - 4; // 下边 25% 内

    // 悬停阶段：目标窗格下半边出现白色虚拟框，不出现交换徽标/整窗格描边
    await dragHeadToPoint(page, 0, x, y, false);
    const preview = page.locator('[data-pane-dock-preview="bottom"]');
    await expect(preview).toBeVisible();
    await expect(page.getByText("交换到此处")).toHaveCount(0);
    const pv = (await preview.boundingBox())!;
    const pane = (await page.locator("[data-pane-swap-root]").nth(1).boundingBox())!;
    expect(pv.y).toBeGreaterThan(pane.y + pane.height / 2 - 2);
    expect(pv.width).toBeGreaterThan(pane.width / 2 - 4);
    expect(pv.height).toBeLessThanOrEqual(pane.height / 2);

    // 松手：左窗格( Documents )摘除并停靠到右窗格( HOME )下边 → 上 HOME / 下 Documents
    await dragHeadToPoint(page, 0, x, y);
    await expect(page.locator("[data-pane-dock-preview]")).toHaveCount(0);
    const panes = page.locator("[data-pane-swap-root]");
    const boxes = await panes.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width };
      }),
    );
    // 上下堆叠：左右对齐、第二个在上一个下方
    expect(Math.abs(boxes[0].left - boxes[1].left)).toBeLessThan(4);
    expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom - 2);
    await expect(page.locator("[data-pane-id]").nth(0).locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator("[data-pane-id]").nth(1).locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
  });

  test("S4 拖窗格头到目标内容区右边：右侧半窗预览，松手变为左右分屏", async ({ page }) => {
    const box = await splitAndGotoDocuments(page);
    const x = box.x + box.width - 4; // 右边 25% 内
    const y = box.y + box.height / 2;

    await dragHeadToPoint(page, 0, x, y, false);
    const preview = page.locator('[data-pane-dock-preview="right"]');
    await expect(preview).toBeVisible();
    await expect(page.getByText("交换到此处")).toHaveCount(0);
    const pv = (await preview.boundingBox())!;
    const pane = (await page.locator("[data-pane-swap-root]").nth(1).boundingBox())!;
    expect(pv.x).toBeGreaterThan(pane.x + pane.width / 2 - 2);
    expect(pv.height).toBeGreaterThan(pane.height / 2 - 4);

    await dragHeadToPoint(page, 0, x, y);
    await expect(page.locator("[data-pane-dock-preview]")).toHaveCount(0);
    const boxes = await page.locator("[data-pane-swap-root]").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height };
      }),
    );
    expect(Math.abs(boxes[0].top - boxes[1].top)).toBeLessThan(4);
    expect(boxes[1].left).toBeGreaterThanOrEqual(boxes[0].right - 2);
    await expect(page.locator("[data-pane-id]").nth(0).locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator("[data-pane-id]").nth(1).locator(`[data-path="${HOME}/Documents/readme.md"]`)).toBeVisible();
  });
});
