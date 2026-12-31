import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

/**
 * i18n 英文冒烟（v0.38）：rfm.language=en 预置后加载应用，
 * 断言设置面板 / 应用菜单 / 右键菜单 / 状态栏等关键界面为英文。
 * 语言持久化在 localStorage，预置于应用 JS 执行前（addInitScript）。
 */
test.describe("i18n 英文冒烟", () => {
  test.beforeEach(async ({ page }) => {
    await installTauriMock(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("rfm.language", "en");
    });
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  });

  test("设置面板：语言项与分区导航为英文", async ({ page }) => {
    await page.getByTitle("Settings (shortcut recording)").click();
    await expect(page.getByRole("button", { name: "Appearance" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Shortcuts" })).toBeVisible();
    await expect(page.getByText("Color mode", { exact: true })).toBeVisible();
    // 语言下拉当前选中 English
    await expect(page.getByRole("combobox", { name: "Language" })).toHaveValue("en");
    // v0.63 表格搜索设置（新串已进语言包）
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.getByText("Spreadsheet search", { exact: true })).toBeVisible();
    await expect(page.getByText("Full-search memory limit")).toBeVisible();
    await expect(page.getByText("0 = unlimited", { exact: true })).toBeVisible();
  });

  test("关于：更新日志（v0.72）为英文", async ({ page }) => {
    await page.getByTitle("Settings (shortcut recording)").click();
    await page.getByRole("button", { name: "About", exact: true }).click();
    const view = page.locator("[data-settings-view]");
    await expect(view.getByText("Changelog", { exact: true })).toBeVisible();
    await expect(view.getByText(/The latest 5 versions are bundled/)).toBeVisible();
    await expect(view.getByRole("button", { name: "Load more" })).toBeVisible();
    await expect(view.getByRole("button", { name: "View on GitHub" })).toBeVisible();
  });

  test("应用菜单：条目为英文", async ({ page }) => {
    await page.getByTitle("App menu").click();
    await expect(page.getByRole("menuitem", { name: /New tab/ })).toBeVisible();
    // 收窄到菜单内：详情行类型列（文件型条目）会以同词渲染，裸精确匹配会撞 strict v0.52 夹具
    await expect(page.getByRole("menu").getByText("File", { exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Show hidden files/ })).toBeVisible();
  });

  test("右键菜单：条目为英文", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Open", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete (trash)" })).toBeVisible();
  });

  test("Git 菜单：仓库内右键 Git 组为英文（v0.54 批次回归）", async ({ page }) => {
    // 注入 git 仓库预设（tauri-mock __RDIR_MOCK_GIT_REPO__）
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__RDIR_MOCK_GIT_REPO__ = true;
    });
    await page.reload();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    // 空白右键 → Git 组展开：仓库级动作全英文
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await menu.getByText("Git", { exact: true }).click();
    await expect(menu.getByText("Git log")).toBeVisible();
    await expect(menu.getByText("Compare with commit…")).toBeVisible();
    await expect(menu.getByText("Pull repository")).toBeVisible();
    await expect(menu.getByText("Push to remote")).toBeVisible();
    await expect(menu.getByText("Git commit…")).toBeVisible();
    await page.keyboard.press("Escape");
    // 文件右键：文件级动作英文
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    await menu.getByText("Git", { exact: true }).click();
    await expect(menu.getByText("Pull latest version")).toBeVisible();
    await expect(menu.getByText("Restore HEAD version")).toBeVisible();
    await expect(menu.getByText("File Git log")).toBeVisible();
  });

  test("状态栏与工具栏：为英文", async ({ page }) => {
    await expect(page.getByText("6 items")).toBeVisible();
    await expect(page.getByTitle("Back")).toBeVisible();
    await expect(page.getByTitle("Parent folder")).toBeVisible();
  });

  test("搜索面板：类型下拉为英文（搜索类型补译回归）", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    const chip = page.locator('button[aria-label="Search type"]');
    await expect(chip).toHaveText("Type");
    await chip.click();
    const menu = page.getByRole("menu");
    for (const label of ["All", "Folder", "File", "Pictures", "Videos", "Programs"]) {
      await expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();
    }
    // 「全部 / 视频 / 程序」此前是变量传参 key，语言包漏译，界面回落中文
    await menu.getByRole("menuitem", { name: "Videos", exact: true }).click();
    await expect(chip).toHaveText("Type: Videos");
  });

  test("搜索面板：排序与结果计数为英文（v0.59）", async ({ page }) => {
    await page.keyboard.press(`${MOD}+KeyF`);
    const sort = page.locator("[data-search-sort]");
    await expect(sort).toContainText("Sort");
    await page.getByPlaceholder("Search file names in current level…").click();
    await page.keyboard.type("o");
    await expect(page.locator('[data-search-count="name"]')).toHaveText("5 results");

    await sort.click();
    const menu = page.getByRole("menu");
    for (const label of ["Path", "Name", "Size", "Modified"]) {
      await expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();
    }
    for (const label of ["Ascending", "Descending"]) {
      await expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();
    }
    await menu.getByRole("menuitem", { name: "Size", exact: true }).click();
    await expect(sort).toContainText("Sort: Size");

    // v0.59 筛选 / 分组 / 最近搜索：菜单与空态为英文
    const filter = page.locator("[data-search-filter]");
    await expect(filter).toContainText("Filter");
    await filter.click();
    const filterMenu = page.getByRole("menu");
    for (const label of [
      "Empty file",
      "Small (≤ 1 MB)",
      "Medium (1–100 MB)",
      "Large (> 100 MB)",
      "Today",
      "Last 7 days",
      "Last 30 days",
      "This year",
      "Earlier",
      "Clear filters",
    ]) {
      await expect(filterMenu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();
    }
    await filterMenu.getByRole("menuitem", { name: "Empty file", exact: true }).click();
    await expect(page.locator('[data-search-count="name"]')).toHaveText("1 results");
    await filter.click();
    await page.getByRole("menu").getByRole("menuitem", { name: "Clear filters", exact: true }).click();
    await expect(page.locator('[data-search-count="name"]')).toHaveText("5 results");

    // 关闭后重开：最近搜索空态为英文
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MOD}+KeyF`);
    const recent = page.locator("[data-search-recent]");
    await expect(recent).toContainText("Recent searches");
    await expect(recent).toContainText("Clear recent searches");
  });

  test("语言持久化：重载后仍是英文", async ({ page }) => {
    await expect(page.getByTitle("App menu")).toBeVisible();
    await page.reload();
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`).first()).toBeVisible();
    await expect(page.getByTitle("App menu")).toBeVisible();
  });
  test("JSON 预览：工具栏 / 计数 / 右键菜单为英文（v0.58）", async ({ page }) => {
    await page.getByTestId("preview-app-toggle").click();
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/home/Documents/configs");
    await addr.press("Enter");
    await expect(page.locator('[data-path="/mock/home/Documents/configs/settings.json"]')).toBeVisible();
    await page.locator('[data-path="/mock/home/Documents/configs/settings.json"]').click();

    const json = page.getByTestId("preview-json");
    await expect(json).toContainText("server");
    await expect(json.getByRole("button", { name: "Tree", exact: true })).toBeVisible();
    await expect(json.getByRole("button", { name: "Raw", exact: true })).toBeVisible();
    await expect(json.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    // v0.63 全屏按钮已本地化
    await expect(json.getByRole("button", { name: /^Fullscreen/ })).toBeVisible();
    await expect(json.getByRole("button", { name: "Highlight all" })).toBeVisible();
    await expect(json.getByPlaceholder("Search keys, values…")).toBeVisible();
    await expect(json).toContainText("items total");
    await expect(json.getByRole("button", { name: "Copy path" })).toBeVisible();
    await expect(json.getByRole("button", { name: "Copy key" })).toBeVisible();

    await json.getByText("server").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy key" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Copy value" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Copy path" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Copy subtree as formatted JSON" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "View in raw" })).toBeVisible();
  });

  test("XML 预览：工具栏 / 状态栏 / 底部操作条为英文（v0.57）", async ({ page }) => {
    await page.getByTestId("preview-app-toggle").click();
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/xml");
    await addr.press("Enter");
    await expect(page.locator('[data-path="/mock/xml/AndroidManifest.xml"]')).toBeVisible();
    await page.locator('[data-path="/mock/xml/AndroidManifest.xml"]').click();

    const xml = page.getByTestId("preview-xml");
    await expect(xml).toContainText("manifest");
    await expect(xml.getByRole("button", { name: "Tree", exact: true })).toBeVisible();
    await expect(xml.getByRole("button", { name: "Source", exact: true })).toBeVisible();
    // 360px 预览栏默认收起搜索：先点搜索图标，第二行输入框出现
    await xml.getByRole("button", { name: "Search", exact: true }).click();
    await expect(xml.getByPlaceholder("Search tags, attributes or text")).toBeVisible();
    await expect(xml.getByRole("button", { name: "Nodes only" })).toBeVisible();
    await expect(xml).toContainText("4 nodes");
    await expect(xml).toContainText("Depth 3 · UTF-8");
    await expect(page.getByRole("button", { name: "Open externally" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Browse/ })).toBeVisible();
  });

  test("YAML 预览与表格列宽：v0.61/v0.62 新增文案为英文", async ({ page }) => {
    await page.getByTestId("preview-app-toggle").click();
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/config");
    await addr.press("Enter");
    await page.locator('[data-path="/mock/config/app.yaml"]').click();

    const yaml = page.getByTestId("preview-yaml");
    await expect(yaml).toContainText("server");
    // {format} 结构树 / {format} 预览 / 复制原文
    await expect(page.getByRole("tree", { name: "YAML structure tree" })).toBeVisible();
    await expect(yaml.getByRole("button", { name: "Copy raw" })).toBeVisible();
    await expect(yaml.getByRole("button", { name: /^Fullscreen/ })).toBeVisible();
    await yaml.getByText("server", { exact: true }).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy subtree as JSON" })).toBeVisible();
    await page.keyboard.press("Escape");
    // Esc 同时退出预览并收起面板；重新展开预览栏后继续断言表格预览
    await page.getByTestId("preview-handle").click();
    await expect(page.getByTestId("preview-drawer")).toHaveClass(/translate-x-0/);

    // 表格列宽:手柄提示与右键三项
    await page.locator("[data-pathbar-edit]").first().click();
    await addr.fill("/mock/sheets");
    await addr.press("Enter");
    await page.locator('[data-path="/mock/sheets/销售数据.xlsx"]').click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    // v0.63 搜索范围 / 结果窗口本地化
    await expect(page.getByTestId("sheet-search-scope")).toContainText("Current");
    await expect(page.getByTestId("sheet-search-scope")).toContainText("Workbook");
    await page.getByTestId("sheet-search").fill("SO-002");
    const results = page.getByTestId("sheet-search-results");
    await expect(results).toBeVisible();
    await expect(results).toContainText("Sheet");
    await expect(results).toContainText("Cell");
    await expect(results).toContainText("Content");
    await expect(page.getByTestId("sheet-search-close")).toHaveAttribute("aria-label", "Close");
    await page.getByTestId("sheet-search").fill("");
    await expect(results).toBeHidden();
    await expect(page.locator('[data-sheet-col-resize="0"]')).toHaveAttribute(
      "title",
      "Drag to resize the column (double-click to fit content)",
    );
    await page.getByTestId("sheet-grid").getByText("SO-001", { exact: true }).click({ button: "right" });
    const menu = page.getByTestId("sheet-context-menu");
    await expect(menu).toBeVisible();
    for (const name of ["Fit selected columns", "Fit all columns", "Reset all column widths"]) {
      await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
    }
  });

  test("标签拖拽反馈：为英文（标签投放新文案）", async ({ page }) => {
    // 等启动闪屏卸载，避免 elementFromPoint 被全屏遮罩吃掉
    await expect(page.locator('[class*="z-[9999]"]')).toHaveCount(0);
    await page.evaluate(() => {
      const src = document.querySelector('[data-path="/mock/home/Notes.txt"]')!;
      const dst = document.querySelector('[data-tag-drop-id="red"]')!;
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
      const r = dst.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
      };
      window.dispatchEvent(new DragEvent("dragover", init));
      window.dispatchEvent(new DragEvent("drop", init));
      src.dispatchEvent(new DragEvent("dragend", init));
    });
    await expect(page.locator("[data-toast]")).toContainText("Added 1 item(s) to “Red”");
  });

  test("顶栏 Git 按钮与全部标签筛选器为英文（v0.71）", async ({ page }) => {
    // 顶栏 Git 入口：title/aria-label 均走新 key，含快捷键提示
    const gitBtn = page.getByTestId("git-app-toggle");
    await expect(gitBtn).toBeVisible();
    await expect(gitBtn).toHaveAttribute("title", /^Open Git window/);
    await expect(gitBtn).toHaveAttribute("aria-label", "Open Git window");

    // 全部标签面板：标题带快捷键；筛选框 placeholder / aria-label 与空态均为英文
    await expect(page.locator("[data-tabs-list]")).toHaveAttribute("title", "All tabs (Ctrl+Shift+L)");
    await page.keyboard.press(`${MOD}+KeyT`);
    await page.keyboard.press(`${MOD}+Shift+L`);
    const panel = page.locator("[data-tabs-list-panel]");
    await expect(panel).toBeVisible();
    const filter = panel.locator("[data-tabs-list-filter]");
    await expect(filter).toHaveAttribute("placeholder", "Filter tabs…");
    await expect(filter).toHaveAttribute("aria-label", "Filter tabs");
    await filter.fill("zzz-no-such-tab");
    await expect(panel).toContainText("No matches");
  });

  // 这几条依赖主仓把 @rdir/l10n bump 到含 v0.64 批次的 tag；bump 之前会显示中文原文而失败——
  // 这正是它该拦的：新文案写了 t() 却没把语言包带出来。
  test("硬编码中文补译（v0.64）：表格状态栏行列数、空目录提示、快速跳转无匹配为英文", async ({ page }) => {
    // 表格状态栏：原为 JSX 里写死的「…行 × …列」
    await page.getByTestId("preview-app-toggle").click();
    await page.locator("[data-pathbar-edit]").first().click();
    const addr = page.locator("#rdir-addr-input");
    await addr.fill("/mock/sheets");
    await addr.press("Enter");
    await page.locator('[data-path="/mock/sheets/销售数据.xlsx"]').click();
    await expect(page.getByTestId("preview-sheet")).toContainText("SO-001");
    await expect(page.getByTestId("sheet-dims")).toHaveText("3/3 rows × 4 cols");

    // 详情列表空目录：此处曾漏包 t()（同一文案在树形列表 / 图标视图早已翻译）
    await page.locator("[data-pathbar-edit]").first().click();
    await addr.fill("/mock/empty");
    await addr.press("Enter");
    await expect(page.getByText("This folder is empty")).toBeVisible();

    // 快速跳转搜不到结果：原为 JSX 里写死的「无匹配项」
    await page.locator("[data-pathbar-edit]").first().click();
    await addr.fill(HOME);
    await addr.press("Enter");
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click();
    await page.keyboard.press("z");
    await page.keyboard.press("z");
    const qj = page.locator("[data-quickjump]");
    await expect(qj).toBeVisible();
    await expect(qj).toContainText("No matches");
  });

  test("浏览模式滚轮提示（v0.73.1）为英文", async ({ page }) => {
    await page.getByTestId("preview-app-toggle").click();
    await expect(page.getByTestId("preview-drawer")).toHaveClass(/translate-x-0/);
    await page.locator(`[data-path="${HOME}/Pictures"]`).dblclick();
    await expect(page.locator(`[data-path="${HOME}/Pictures/a.png"]`)).toBeVisible();
    await page.locator(`[data-path="${HOME}/Pictures/a.png"]`).click();
    await page.getByTestId("preview-browse-btn").click();
    const browse = page.getByTestId("browse-mode");
    await expect(browse).toBeVisible();
    await expect(browse).toContainText("wheel turns pages");
    await expect(browse).toContainText("Ctrl+wheel zooms");
    await expect(browse.getByTestId("preview-image")).toHaveAttribute(
      "title",
      "Ctrl+wheel to zoom · drag to pan · double-click to fit",
    );
  });
});
