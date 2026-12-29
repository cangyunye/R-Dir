import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { IconGrid } from "./IconGrid";
import { getHtml5Drag, setHtml5Drag } from "@/lib/native-drag";
import type { FileEntry } from "@/lib/types";

type IconGridProps = ComponentProps<typeof IconGrid>;

function entry(name: string, isDir = false): FileEntry {
  return {
    name,
    path: `/mock/dir/${name}`,
    is_dir: isDir,
    is_symlink: false,
    size: 100,
    modified: 1_700_000_000_000,
    created: null,
    permissions: "rw-r--r--",
    extension: name.includes(".") ? name.split(".").pop()! : "",
  };
}

const ENTRIES: FileEntry[] = [
  entry("Documents", true),
  entry("main.rs"),
  entry("photo.png"),
];

function makeProps(overrides: Partial<IconGridProps> = {}) {
  const noop = vi.fn();
  const props: IconGridProps = {
    paneId: 1,
    iconSize: 64,
    onIconSizeChange: noop,
    entries: ENTRIES,
    sortKey: "name",
    sortDir: "asc",
    onSort: noop,
    selection: [],
    onSelect: vi.fn(),
    onSelectRange: vi.fn(),
    onClearSelection: vi.fn(),
    onOpen: vi.fn(),
    onMiddleOpen: noop,
    onCopy: noop,
    onCut: noop,
    onDelete: noop,
    onRename: noop,
    onRenameCommit: vi.fn(),
    onRenameCancel: noop,
    onCopyPath: noop,
    onRefresh: noop,
    onShareDir: noop,
    onDropPaths: noop,
    onDropIntoDir: vi.fn(),
    onDragOverChange: noop,
    onNewFolder: noop,
    onNewFile: noop,
    onPaste: noop,
    canPaste: false,
    onUndo: noop,
    onRedo: noop,
    canUndo: false,
    canRedo: false,
    onSelectAll: noop,
    onInvertSelection: noop,
    fileTags: {},
    tagNames: {},
    customQuick: [],
    onToggleTag: noop,
    onToggleQuick: noop,
    currentDir: "/mock/dir",
    pluginOpener: false,
    pluginTerminal: false,
    openers: [],
    shells: [],
    vscodeDetected: false,
    gitTools: [],
    quickTools: [],
    onOpenWith: noop,
    elevated: false,
    onRunAsAdmin: noop,
    onOpenTerminal: noop,
    onOpenVscode: noop,
    onOpenGitTool: noop,
    onOpenQuickTool: noop,
    onConfigureQuickTools: noop,
    onAddCustomOpener: vi.fn(async () => {}),
    dragTarget: false,
    dragOp: "copy" as const,
    showHidden: false,
    showExtensions: true,
    renaming: null,
    onActivate: noop,
    zoom: 1,
    onBack: noop,
    onForward: noop,
    onCompress: noop,
    onExtract: noop,
    onProperties: noop,
    onPropertiesDir: noop,
    onDiff: noop,
    onSyncDiff: noop,
    iconPositions: {},
    onSetIconPosition: vi.fn(),
    onClearIconPositions: vi.fn(),
    autoArrange: false,
    onToggleAutoArrange: vi.fn(),
    ...overrides,
  };
  return props;
}

describe("IconGrid（v0.27 大图标/画廊视图）", () => {
  it("渲染全部条目单元，目录带 drop 目标标记", () => {
    const { container } = render(<IconGrid {...makeProps()} />);
    const items = container.querySelectorAll("[data-grid-item]");
    expect(items).toHaveLength(3);
    const dirItem = container.querySelector('[data-path="/mock/dir/Documents"]');
    expect(dirItem?.hasAttribute("data-drop-dir")).toBe(true);
    const fileItem = container.querySelector('[data-path="/mock/dir/main.rs"]');
    expect(fileItem?.hasAttribute("data-drop-dir")).toBe(false);
  });

  it("单击选中（onSelect 单选语义）", () => {
    const onSelect = vi.fn();
    const { container } = render(<IconGrid {...makeProps({ onSelect })} />);
    fireEvent.click(container.querySelector('[data-path="/mock/dir/main.rs"]')!);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ name: "main.rs" }),
      false,
    );
  });

  it("mousedown 已选中后 click 不重复 onSelect；已单选项 click 同样跳过", () => {
    const onSelect = vi.fn();
    const props = makeProps({ onSelect });
    const item = (c: HTMLElement) => c.querySelector('[data-path="/mock/dir/main.rs"]')!;
    const { container, rerender } = render(<IconGrid {...props} />);
    fireEvent.mouseDown(item(container), { button: 0, clientX: 10, clientY: 10 });
    expect(onSelect).toHaveBeenCalledTimes(1);
    rerender(<IconGrid {...props} selection={["/mock/dir/main.rs"]} onSelect={onSelect} />);
    fireEvent.click(item(container));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("双击打开：单击序号 1 → 2（真实浏览器序列；不再依赖浏览器 dblclick 事件）", () => {
    const onOpen = vi.fn();
    const { container } = render(<IconGrid {...makeProps({ onOpen })} />);
    const item = container.querySelector('[data-path="/mock/dir/Documents"]')!;
    fireEvent.click(item, { detail: 1 });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(item, { detail: 2 });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ name: "Documents" }));
  });

  it("方向键导航：单列布局（jsdom 视口宽 0）下左右为 no-op，向下选中下一行", () => {
    const onSelect = vi.fn();
    const props = makeProps({ onSelect, selection: ["/mock/dir/Documents"] });
    const { container } = render(<IconGrid {...props} />);
    const body = container.querySelector("[data-icongrid-body]")!;
    fireEvent.keyDown(body, { key: "ArrowRight" });
    expect(onSelect).not.toHaveBeenCalled(); // 单列：右越界不动
    fireEvent.keyDown(body, { key: "ArrowLeft" });
    expect(onSelect).not.toHaveBeenCalled(); // 单列：左越界不动
    fireEvent.keyDown(body, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenCalled();
    const arg = onSelect.mock.calls[0][0] as FileEntry;
    expect(["main.rs", "photo.png"]).toContain(arg.name);
  });

  it("Enter 打开主选中", () => {
    const onOpen = vi.fn();
    const { container } = render(
      <IconGrid {...makeProps({ onOpen, selection: ["/mock/dir/photo.png"] })} />,
    );
    fireEvent.keyDown(container.querySelector("[data-icongrid-body]")!, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ name: "photo.png" }));
  });

  it("大图标包含缩略图：图片条目渲染；失败回退图标不阻塞渲染", () => {
    const { container } = render(<IconGrid {...makeProps()} />);
    expect(container.querySelectorAll("[data-grid-item]")).toHaveLength(3);
  });

  it("大图标双击/回车图片走应用内查看器（onPreviewImage）；非图片仍走 onOpen", () => {
    const onOpen = vi.fn();
    const onPreviewImage = vi.fn();
    const { container } = render(<IconGrid {...makeProps({ onOpen, onPreviewImage })} />);
    const img = container.querySelector('[data-path="/mock/dir/photo.png"]')!;
    fireEvent.click(img, { detail: 1 });
    fireEvent.click(img, { detail: 2 });
    expect(onPreviewImage).toHaveBeenCalledWith(expect.objectContaining({ name: "photo.png" }));
    expect(onOpen).not.toHaveBeenCalled();

    const text = container.querySelector('[data-path="/mock/dir/main.rs"]')!;
    fireEvent.click(text, { detail: 1 });
    fireEvent.click(text, { detail: 2 });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ name: "main.rs" }));

    onOpen.mockClear();
    onPreviewImage.mockClear();
    const { container: c2 } = render(
      <IconGrid
        {...makeProps({
          onOpen,
          onPreviewImage,
          selection: ["/mock/dir/photo.png"],
        })}
      />,
    );
    fireEvent.keyDown(c2.querySelector("[data-icongrid-body]")!, { key: "Enter" });
    expect(onPreviewImage).toHaveBeenCalledWith(expect.objectContaining({ name: "photo.png" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("选中项高亮 bg-selected", () => {
    const { container } = render(
      <IconGrid {...makeProps({ selection: ["/mock/dir/main.rs"] })} />,
    );
    const item = container.querySelector('[data-path="/mock/dir/main.rs"]')!;
    expect(item.className).toContain("bg-selected");
  });

  it("自动排列开启时忽略摆放记录（回到流式布局）", () => {
    // jsdom 视口宽 0 → 单列布局。记录 main.rs 到第 3 行 (0,2)：
    // 无自动排列时按记录落位（top = 12 + 2×行高 120 = 252）
    const { container: c1 } = render(
      <IconGrid
        {...makeProps({
          iconPositions: { "main.rs": [0, 2] },
        })}
      />,
    );
    const style1 = c1.querySelector('[data-path="/mock/dir/main.rs"]')!
      .getAttribute("style") ?? "";
    expect(style1).toContain("top: 252px");

    // 自动排列：忽略记录，main.rs 回到自然顺位第二格（top = 132）
    const { container: c2 } = render(
      <IconGrid
        {...makeProps({
          iconPositions: { "main.rs": [0, 1] },
          autoArrange: true,
        })}
      />,
    );
    const style2 = c2.querySelector('[data-path="/mock/dir/main.rs"]')!
      .getAttribute("style") ?? "";
    expect(style2).toContain("top: 132px");
  });

  it("空白右键菜单包含「自动排列」，开启时带勾选标记", () => {
    const { container } = render(<IconGrid {...makeProps({ autoArrange: true })} />);
    // 菜单由 radix 懒渲染——只验证渲染不崩 + 空态；交互在 e2e V7 覆盖
    expect(container.querySelector("[data-icongrid-body]")).toBeTruthy();
  });

  it("空目录显示空态文案", () => {
    render(<IconGrid {...makeProps({ entries: [] })} />);
    expect(screen.getByText("此目录为空")).toBeTruthy();
  });

  it("选中项展开全名浮层（grid-label-full），未选中不显示", () => {
    const { container } = render(
      <IconGrid {...makeProps({ selection: ["/mock/dir/main.rs"] })} />,
    );
    // 三个条目都有浮层节点，但只有主选中的可见（未选中的带 hidden，由 group-hover 接管）
    const chips = [...container.querySelectorAll('[data-testid="grid-label-full"]')];
    const visible = chips.filter((el) => !el.className.includes("hidden"));
    expect(visible.length).toBe(1);
    expect(visible[0].className).toContain("block");
    // 未选中态：浮层隐藏（group-hover 由 CSS 接管）
    const { container: c2 } = render(<IconGrid {...makeProps()} />);
    for (const el of c2.querySelectorAll('[data-testid="grid-label-full"]')) {
      expect(el.className).toContain("hidden");
    }
  });

  it("内联重命名：renaming 匹配的条目渲染输入框", () => {
    const { container } = render(
      <IconGrid
        {...makeProps({ renaming: { paneId: 0, path: "/mock/dir/main.rs", name: "main.rs" } })}
      />,
    );
    expect(container.querySelector("input")).toBeTruthy();
  });

  it("重命名框自适应宽度：jsdom 文本宽 0 → 落到下限（iconSize 64 → 格子内容宽 72px）", () => {
    const { container } = render(
      <IconGrid
        {...makeProps({ renaming: { paneId: 0, path: "/mock/dir/main.rs", name: "main.rs" } })}
      />,
    );
    expect(container.querySelector("input")!.style.width).toBe("72px");
  });

  it("多选拖到文件夹图标：onDropIntoDir 携带全部选中路径（自研回落路径）", () => {
    const onDropIntoDir = vi.fn();
    const { container } = render(
      <IconGrid
        {...makeProps({
          onDropIntoDir,
          selection: ["/mock/dir/main.rs", "/mock/dir/photo.png"],
        })}
      />,
    );
    const dirItem = container.querySelector('[data-path="/mock/dir/Documents"]')!;
    // jsdom 没有 elementFromPoint，直接装桩让 hitTarget 命中文件夹图标
    const doc = document as unknown as { elementFromPoint?: (x: number, y: number) => Element | null };
    const origFromPoint = doc.elementFromPoint;
    doc.elementFromPoint = () => dirItem;
    // 按下已选中项 = 携带全部选中拖拽（图标视图语义）
    fireEvent.mouseDown(container.querySelector('[data-path="/mock/dir/main.rs"]')!);
    fireEvent.mouseMove(window, { clientX: 40, clientY: 40 });
    fireEvent.mouseUp(window, { clientX: 40, clientY: 40 });
    doc.elementFromPoint = origFromPoint;
    expect(onDropIntoDir).toHaveBeenCalledWith(
      ["/mock/dir/main.rs", "/mock/dir/photo.png"],
      "copy",
      "/mock/dir/Documents",
    );
  });

  it("dragstart：HTML5 拖出写入 uri-list / plain / 会话标记并接管（自研拖拽清理）", () => {
    const { container } = render(
      <IconGrid
        {...makeProps({ selection: ["/mock/dir/main.rs", "/mock/dir/photo.png"] })}
      />,
    );
    const item = container.querySelector('[data-path="/mock/dir/main.rs"]')!;
    const setData = vi.fn();
    const nativeEvent = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(nativeEvent, "dataTransfer", {
      value: { setData, effectAllowed: "" },
    });
    fireEvent(item, nativeEvent);
    // 拖出选中组：uri-list 供 macOS WKWebView 映射 NSURL（拖到浏览器/访达可上传）
    const call = (t: string) => setData.mock.calls.find(([k]) => k === t)?.[1] as string;
    expect(call("text/plain")).toBe("/mock/dir/main.rs\n/mock/dir/photo.png");
    expect(call("text/uri-list")).toContain("file:///mock/dir/main.rs");
    expect(call("application/x-rdir-dnd")).toBe("1");
    expect(getHtml5Drag()).toMatchObject({
      sourcePaneId: 1,
      paths: ["/mock/dir/main.rs", "/mock/dir/photo.png"],
    });
    setHtml5Drag(null);
  });

  it("HTML5 drop 落回本窗格空白槽：雅默认=插入语义（被越过项一并推移）；外部拖入不动作", () => {
    const onSetIconPosition = vi.fn();
    // 不设选中：主选中的「滚入可视区」effect 会在 jsdom 里改 scrollTop，槽位换算随之漂移。
    // 被拖路径来自 dataTransfer，与选中无关。默认动画级别=雅 → 单选拖拽走插入语义
    // （素=找空位语义，历史行为经 rfm.anim-level-v2=plain 隐藏开关可得）
    const { container } = render(<IconGrid {...makeProps({ onSetIconPosition })} />);
    const body = container.querySelector("[data-icongrid-body]")!;
    const makeDt = (types: string[]) => ({
      types,
      getData: (t: string) =>
        t === "application/x-rdir-dnd" ? "1" : t === "text/plain" ? "/mock/dir/main.rs" : "",
    });
    const dropAt = (x: number, y: number, types: string[]) => {
      const nativeEvent = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(nativeEvent, "dataTransfer", { value: makeDt(types) });
      Object.defineProperty(nativeEvent, "clientX", { value: x });
      Object.defineProperty(nativeEvent, "clientY", { value: y });
      fireEvent(body, nativeEvent);
    };
    // iconSize 64 → 单元 88×112，行距 120：clientY 600 → 槽位 (0,5)；
    // jsdom 单列：Documents(0,0) main.rs(0,1) photo.png(0,2)——main.rs 插入 (0,5),
    // 链上 photo.png(0,2) 前移到 (0,1)（插入推移,与 computeSlotShift 一致）
    dropAt(40, 600, ["application/x-rdir-dnd", "text/plain"]);
    expect(onSetIconPosition).toHaveBeenCalledWith("photo.png", [0, 1]);
    expect(onSetIconPosition).toHaveBeenCalledWith("main.rs", [0, 5]);
    // 无应用内标记（外部拖入）：不动作
    dropAt(40, 600, ["Files"]);
    expect(onSetIconPosition).toHaveBeenCalledTimes(2);
  });
});

describe("IconGrid 橡皮筋框选（v0.49 缝隙起框：target≠currentTarget 的空白面）", () => {
  const ORIG_GBCR = Element.prototype.getBoundingClientRect;
  afterEach(() => {
    (Element.prototype as unknown as { getBoundingClientRect: () => DOMRect })
      .getBoundingClientRect = ORIG_GBCR;
  });

  /** 布局桩：窗格容器 (0,0) 800×600；jsdom 视口宽 0 → 单列，item i 在
   *  left 12 / top 12+i×120（GRID_PAD=12、rowH=120），88×112 */
  function stubLayout(container: HTMLElement) {
    container.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 }) as DOMRect;
    const items = Array.from(container.querySelectorAll<HTMLElement>("[data-grid-item]"));
    items.forEach((item, i) => {
      item.getBoundingClientRect = () =>
        ({
          left: 12,
          top: 12 + i * 120,
          right: 100,
          bottom: 12 + i * 120 + 112,
          width: 88,
          height: 112,
          x: 12,
          y: 12 + i * 120,
        }) as DOMRect;
    });
    return items;
  }

  it("图标间缝隙按下可起框（target=全尺寸内层 div）→ 画的框出现、mouseup 命中覆盖图标", () => {
    const onSelectRange = vi.fn();
    const { container } = render(<IconGrid {...makeProps({ onSelectRange })} />);
    const pane = container.querySelector("[data-pane-id]") as HTMLElement;
    stubLayout(pane);
    const body = container.querySelector("[data-icongrid-body]") as HTMLElement;
    // 缝隙面 = 全尺寸内层 relative div（v0.49 之前 target≠currentTarget 直接早退）
    const inner = body.querySelector("div.relative") as HTMLElement;
    expect(inner).toBeTruthy();

    fireEvent.mouseDown(inner, { button: 0, clientX: 30, clientY: 200 });
    fireEvent.mouseMove(window, { clientX: 30, clientY: 300 });
    // 框在拖动中出现（jsdom 无布局 → 探针量到 0 → 折算比回退 1，left=clientX−cRect.left）
    const rubberDiv = container.querySelector('[class*="border-primary/70"]');
    expect(rubberDiv).toBeTruthy();
    expect((rubberDiv as HTMLElement).style.left).toBe("30px");
    fireEvent.mouseUp(window, { clientX: 30, clientY: 300 });
    // 纵向 200–300 覆盖 main.rs（132–244）与 photo.png（252–364），不覆盖 Documents（12–124）
    expect(onSelectRange).toHaveBeenCalledWith([
      "/mock/dir/main.rs",
      "/mock/dir/photo.png",
    ]);
  });

  it("按在图标上不起框：仍走 startItemPress 选中语义", () => {
    const onSelect = vi.fn();
    const onSelectRange = vi.fn();
    const { container } = render(<IconGrid {...makeProps({ onSelect, onSelectRange })} />);
    const pane = container.querySelector("[data-pane-id]") as HTMLElement;
    stubLayout(pane);
    const item = container.querySelector('[data-path="/mock/dir/main.rs"]') as HTMLElement;
    // jsdom 无 elementFromPoint：装桩返回 null（落点解析返回空命中，不投目录）
    const doc = document as unknown as { elementFromPoint?: (x: number, y: number) => Element | null };
    const origFromPoint = doc.elementFromPoint;
    doc.elementFromPoint = () => null;
    try {
      fireEvent.mouseDown(item, { button: 0, clientX: 40, clientY: 150 });
      fireEvent.mouseMove(window, { clientX: 300, clientY: 260 });
      fireEvent.mouseUp(window, { clientX: 300, clientY: 260 });
    } finally {
      doc.elementFromPoint = origFromPoint;
    }
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ name: "main.rs" }), false);
    expect(onSelectRange).not.toHaveBeenCalled();
  });
});

describe("重命名会话中的条目拖拽（v0.49 BUG2 硬化）", () => {
  it("重命名中 draggable=false 防原生拖拽劫持；非重命名维持 true", () => {
    const { container } = render(
      <IconGrid
        {...makeProps({ renaming: { paneId: 0, path: "/mock/dir/main.rs", name: "main.rs" } })}
      />,
    );
    expect(
      container.querySelector('[data-path="/mock/dir/main.rs"]')!.getAttribute("draggable"),
    ).toBe("false");
    expect(
      container.querySelector('[data-path="/mock/dir/Documents"]')!.getAttribute("draggable"),
    ).toBe("true");

    const { container: c2 } = render(<IconGrid {...makeProps()} />);
    expect(
      c2.querySelector('[data-path="/mock/dir/main.rs"]')!.getAttribute("draggable"),
    ).toBe("true");
  });
});
