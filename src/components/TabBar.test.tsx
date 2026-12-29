import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TabBar } from "./TabBar";

const tabs = [
  { id: 1, title: "A" },
  { id: 2, title: "B" },
];

function setup(overrides: Partial<Parameters<typeof TabBar>[0]> = {}) {
  const props = {
    tabs,
    activeId: 1,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onNew: vi.fn(),
    onReorder: vi.fn(),
    onRename: vi.fn(),
    onReopen: vi.fn(),
    canReopen: false,
    onCloseOthers: vi.fn(),
    onCloseRight: vi.fn(),
    onFavoriteTab: vi.fn(),
    onOpenFavorites: vi.fn(),
    ...overrides,
  };
  const { container, rerender } = render(<TabBar {...props} />);
  return { props, container, rerender };
}

describe("TabBar 设置伪标签（v0.72）", () => {
  it("渲染在真实标签之后，点击切换/关闭，且设置激活时真实标签不高亮", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const { container } = setup({
      utilityTab: {
        title: "设置",
        icon: <span data-test-icon="">⚙</span>,
        active: true,
        onSelect,
        onClose,
      },
    });
    const el = container.querySelector("[data-utility-tab='settings']") as HTMLElement;
    expect(el).toBeTruthy();
    expect(el.textContent).toContain("设置");
    expect(el.getAttribute("data-tab-active")).toBe("true");
    // 真实标签与设置伪标签互斥高亮
    expect(container.querySelector("[data-tab-idx='0']")?.getAttribute("data-tab-active")).toBeNull();
    // 伪标签不进入拖拽排序索引
    expect(container.querySelectorAll("[data-tab-idx]").length).toBe(2);
    fireEvent.click(el);
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(container.querySelector("[data-utility-tab-close]") as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe("TabBar", () => {
  // 回归：以前 mousedown 只写 ref 不触发重渲染，全局 move/up 监听从未挂载 → 拖不动
  it("左键按住标签拖到另一个标签上触发重排", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    expect(rows.length).toBe(2);
    const second = rows[1] as HTMLElement;
    // jsdom 未实现 elementFromPoint，桩为返回第二个标签
    (document as unknown as { elementFromPoint: () => Element }).elementFromPoint =
      () => second;

    fireEvent.mouseDown(rows[0], { button: 0, clientX: 10 });
    fireEvent.mouseMove(window, { clientX: 60 });
    fireEvent.mouseUp(window);

    expect(props.onReorder).toHaveBeenCalledWith(0, 1);
  });

  it("未超过阈值不触发重排（普通点击）", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    (document as unknown as { elementFromPoint: () => Element }).elementFromPoint =
      () => rows[1] as HTMLElement;
    fireEvent.mouseDown(rows[0], { button: 0, clientX: 10 });
    fireEvent.mouseMove(window, { clientX: 12 });
    fireEvent.mouseUp(window);
    expect(props.onReorder).not.toHaveBeenCalled();
  });

  it("点击标签触发 onSelect", () => {
    const { props } = setup();
    fireEvent.click(screen.getByText("B"));
    expect(props.onSelect).toHaveBeenCalledWith(2);
  });

  it("双击标签进入内联重命名并回车提交", () => {
    const { props } = setup();
    fireEvent.doubleClick(screen.getByText("A"));
    const input = screen.getByDisplayValue("A");
    fireEvent.change(input, { target: { value: "工作" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onRename).toHaveBeenCalledWith(1, "工作");
  });

  it("重命名输入框清空后回车 → 传空串（恢复自动标题）", () => {
    const { props } = setup();
    fireEvent.doubleClick(screen.getByText("A"));
    const input = screen.getByDisplayValue("A");
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onRename).toHaveBeenCalledWith(1, "");
  });

  // ---- v0.15 右键标签菜单：关闭 / 重命名 / 移动到最右边 ----
  it("右键标签弹出菜单，含三项操作", () => {
    const { container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    expect(screen.getByText("关闭标签")).toBeTruthy();
    expect(screen.getByText("重命名")).toBeTruthy();
    expect(screen.getByText("移动到最右边")).toBeTruthy();
  });

  it("菜单「关闭标签」触发 onClose", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    fireEvent.click(screen.getByText("关闭标签"));
    expect(props.onClose).toHaveBeenCalledWith(1);
  });

  it("菜单「重命名」进入内联输入", () => {
    const { container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    fireEvent.click(screen.getByText("重命名"));
    expect(screen.getByDisplayValue("A")).toBeTruthy();
  });

  it("菜单「移动到最右边」触发 onReorder(idx, last)", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    fireEvent.click(screen.getByText("移动到最右边"));
    expect(props.onReorder).toHaveBeenCalledWith(0, 1);
  });

  it("已在最右边时「移动到最右边」禁用", () => {
    const { container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[1]);
    const item = screen.getByText("移动到最右边") as HTMLButtonElement;
    expect(item.disabled).toBe(true);
  });

  it("仅剩一个标签时「关闭标签」禁用", () => {
    const { container } = setup({ tabs: [{ id: 1, title: "A" }] });
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    const item = screen.getByText("关闭标签") as HTMLButtonElement;
    expect(item.disabled).toBe(true);
  });

  it("右键菜单渲染在标签栏容器内（非 Portal，避免根 zoom 溢出窗口）", () => {
    const { container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    const menu = screen.getByText("关闭标签").closest("div.absolute");
    expect(menu).toBeTruthy();
    expect(container.contains(menu!)).toBe(true);
  });

  // ---- v0.23 单个标签菜单扩展：关闭其他 / 关闭右侧 ----
  it("标签菜单含「关闭其他标签页」「关闭右侧标签页」", () => {
    const { container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    expect(screen.getByText("关闭其他标签页")).toBeTruthy();
    expect(screen.getByText("关闭右侧标签页")).toBeTruthy();
  });

  it("「关闭其他标签页」触发 onCloseOthers(id)", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    fireEvent.click(screen.getByText("关闭其他标签页"));
    expect(props.onCloseOthers).toHaveBeenCalledWith(1);
  });

  it("「关闭右侧标签页」触发 onCloseRight(id)", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    fireEvent.click(screen.getByText("关闭右侧标签页"));
    expect(props.onCloseRight).toHaveBeenCalledWith(1);
  });

  it("已在最右时「关闭右侧标签页」禁用", () => {
    const { container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[1]);
    const item = screen.getByText("关闭右侧标签页") as HTMLButtonElement;
    expect(item.disabled).toBe(true);
  });

  // ---- 标签收藏夹：标签右键「收藏此标签页」/ 空白处右键「收藏夹…」 ----
  it("标签菜单含「收藏此标签页」并触发 onFavoriteTab(id)", () => {
    const { props, container } = setup();
    const rows = container.querySelectorAll("[data-tab-idx]");
    fireEvent.contextMenu(rows[0]);
    expect(screen.getByText("收藏此标签页")).toBeTruthy();
    fireEvent.click(screen.getByText("收藏此标签页"));
    expect(props.onFavoriteTab).toHaveBeenCalledWith(1);
  });

  it("空白菜单含「收藏夹…」并触发 onOpenFavorites", () => {
    const { props, container } = setup();
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    fireEvent.click(screen.getByText("收藏夹…"));
    expect(props.onOpenFavorites).toHaveBeenCalled();
  });

  // ---- v0.23 空白处右键：全局标签菜单（新建 / 恢复 / 全部标签页） ----
  it("空白处右键弹出全局菜单，含三项", () => {
    const { container } = setup();
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    expect(screen.getByText("新建标签页")).toBeTruthy();
    expect(screen.getByText("恢复关闭的标签页")).toBeTruthy();
    expect(screen.getByText("全部标签页…")).toBeTruthy();
  });

  it("空白菜单「新建标签页」触发 onNew", () => {
    const { props, container } = setup();
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    fireEvent.click(screen.getByText("新建标签页"));
    expect(props.onNew).toHaveBeenCalled();
  });

  it("无可恢复标签时「恢复关闭的标签页」禁用", () => {
    const { container } = setup({ canReopen: false });
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    const item = screen.getByText("恢复关闭的标签页") as HTMLButtonElement;
    expect(item.disabled).toBe(true);
  });

  it("有可恢复标签时点击「恢复关闭的标签页」触发 onReopen", () => {
    const { props, container } = setup({ canReopen: true });
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    fireEvent.click(screen.getByText("恢复关闭的标签页"));
    expect(props.onReopen).toHaveBeenCalled();
  });

  it("空白菜单「全部标签页…」展开全部标签下拉", () => {
    const { container } = setup();
    fireEvent.contextMenu(container.firstChild as HTMLElement);
    fireEvent.click(screen.getByText("全部标签页…"));
    expect(container.querySelector("[data-tabs-list-panel]")).toBeTruthy();
  });
});

describe("TabBar 全部标签快捷切换（v0.71）", () => {
  const many = [
    { id: 1, title: "alpha" },
    { id: 2, title: "beta" },
    { id: 3, title: "gamma" },
  ];

  it("openListTick 递增时打开面板并聚焦筛选框；初始 tick 不自动打开", () => {
    const { props, container, rerender } = setup({ tabs: many, activeId: 2, openListTick: 0 });
    expect(container.querySelector("[data-tabs-list-panel]")).toBeNull();
    rerender(<TabBar {...props} openListTick={1} />);
    expect(container.querySelector("[data-tabs-list-panel]")).toBeTruthy();
    const input = container.querySelector("[data-tabs-list-filter]") as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(document.activeElement).toBe(input);
  });

  it("方向键移动高亮（初始落在当前标签），Enter 切换并关闭面板", () => {
    const { props, container } = setup({ tabs: many, activeId: 1 });
    fireEvent.click(container.querySelector("[data-tabs-list]")!);
    const input = container.querySelector("[data-tabs-list-filter]") as HTMLInputElement;
    // 初始高亮当前标签 alpha；Down → beta；Down → gamma；Up → beta
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSelect).toHaveBeenCalledWith(2);
    expect(container.querySelector("[data-tabs-list-panel]")).toBeNull();
  });

  it("筛选词过滤标签（按标题/序号），Enter 选中过滤后的高亮项", () => {
    const { props, container } = setup({ tabs: many, activeId: 1 });
    fireEvent.click(container.querySelector("[data-tabs-list]")!);
    const input = container.querySelector("[data-tabs-list-filter]") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "gam" } });
    expect(container.querySelectorAll("[data-tabs-list-item]").length).toBe(1);
    expect(screen.getByText("3. gamma")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSelect).toHaveBeenCalledWith(3);
    expect(container.querySelector("[data-tabs-list-panel]")).toBeNull();
  });

  it("按序号筛选 + 无匹配提示；无匹配时 Enter 不切换", () => {
    const { props, container } = setup({ tabs: many, activeId: 1 });
    fireEvent.click(container.querySelector("[data-tabs-list]")!);
    const input = container.querySelector("[data-tabs-list-filter]") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2" } });
    expect(container.querySelectorAll("[data-tabs-list-item]").length).toBe(1);
    expect(screen.getByText("2. beta")).toBeTruthy();
    fireEvent.change(input, { target: { value: "zzz-no-such" } });
    expect(screen.getByText("无匹配项")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("Esc 关闭面板（不触发切换）", () => {
    const { container } = setup({ tabs: many, activeId: 1 });
    fireEvent.click(container.querySelector("[data-tabs-list]")!);
    const input = container.querySelector("[data-tabs-list-filter]") as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Escape" });
    expect(container.querySelector("[data-tabs-list-panel]")).toBeNull();
  });
});

describe("TabBar 新建标签页按钮（v0.54 贴标签尾部）", () => {
  it("点击 + 按钮触发 onNew", () => {
    const { props } = setup();
    fireEvent.click(screen.getByTitle("新建标签页"));
    expect(props.onNew).toHaveBeenCalled();
  });

  it("按钮位于最后一个标签之后（浏览器式位置，DOM 顺序断言）", () => {
    const { container } = setup();
    const wrapper = container.querySelector('[data-tauri-drag-region].flex-1')!;
    const children = Array.from(wrapper.children);
    let lastTab = -1;
    children.forEach((el, i) => {
      if (el.hasAttribute("data-tab-idx")) lastTab = i;
    });
    expect(lastTab).toBeGreaterThanOrEqual(0);
    // 最后一个标签之后紧跟 + 按钮，且 + 是容器里最后一个元素
    expect(children[children.length - 1].hasAttribute("title")).toBe(true);
    expect((children[children.length - 1] as HTMLElement).title).toBe("新建标签页");
    expect(children[lastTab + 1]).toBe(children[children.length - 1]);
  });
});
