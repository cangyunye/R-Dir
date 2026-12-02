import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import { RenameInput, routeRenameRowPress } from "./RenameInput";


function mount(overrides: { onCommit?: (n: string) => void; onCancel?: () => void; initial?: string } = {}) {
  const onCommit = overrides.onCommit ?? vi.fn();
  const onCancel = overrides.onCancel ?? vi.fn();
  const initial = overrides.initial ?? "main.rs";
  const utils = render(<RenameInput initial={initial} onCommit={onCommit} onCancel={onCancel} />);
  const input = document.querySelector("input")!;
  return { onCommit, onCancel, initial, input, ...utils };
}

describe("RenameInput 全局 mousedown 收口（点拖拽区/滚动条等不触发失焦的区域也能结束会话）", () => {
  it("外部 mousedown（无失焦跟随，模拟 Tauri 拖拽区 preventDefault）→ 改过名即提交", () => {
    const { input, onCommit, onCancel } = mount();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "renamed.rs" } });
    const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(onCommit).toHaveBeenCalledWith("renamed.rs");
    expect(onCancel).not.toHaveBeenCalled();
    // 该路径原生不会跟随 blur（焦点未动），会话已由 mousedown 结束
  });

  it("外部 mousedown 未改名 → 取消（对齐访达点空白关闭）", () => {
    const { input, onCommit, onCancel } = mount();
    fireEvent.focus(input);
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it("mousedown 落在输入框内部 → 不结束会话", () => {
    const { input, onCommit, onCancel } = mount();
    fireEvent.focus(input);
    input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("mousedown 结束后跟随的 blur 不重复提交（会话只收口一次）", () => {
    const { input, onCommit, onCancel } = mount();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "renamed.rs" } });
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("起手从未持焦（radix 焦点竞争窗口）→ 外部 mousedown 不结束，交给重试聚焦", () => {
    const { onCommit, onCancel } = mount();
    // 不 fireEvent.focus：模拟焦点竞争期间从未持焦
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("回车提交与全局收口共用一次守卫：Enter 后再 mousedown 不二次提交", () => {
    const { input, onCommit } = mount();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "renamed.rs" } });
    fireEvent.keyDown(input, { key: "Enter" });
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("起手安定窗口（v0.42 焦点竞态加固：程序性抢焦不再瞬闪杀会话）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("窗口内的失焦（radix 关菜单回焦迟到抢焦）不收口，会话仍活着", () => {
    const spy = vi.spyOn(Date, "now");
    const { input, onCommit, onCancel } = mount(); // settleUntil = 挂载时刻 + 约1.1s
    spy.mockReturnValue(Date.now() + 400); // 仍在安定窗口内
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("窗口内失焦后重试聚焦重新拿回焦点，随后回车正常提交", () => {
    vi.useFakeTimers();
    const { input, onCommit, onCancel } = mount();
    fireEvent.focus(input);
    fireEvent.blur(input); // 安定窗口内 → 不收口
    expect(onCancel).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(130); // 120ms 档重试聚焦
    });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "renamed.rs" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("renamed.rs");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("窗口外的失焦恢复原语义：未改名 = 取消", () => {
    const spy = vi.spyOn(Date, "now");
    const { input, onCommit, onCancel } = mount();
    spy.mockReturnValue(Date.now() + 5000); // 已出安定窗口
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onCancel).toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("窗口外的失焦恢复原语义：改过名 = 提交", () => {
    const spy = vi.spyOn(Date, "now");
    const { input, onCommit, onCancel } = mount();
    spy.mockReturnValue(Date.now() + 5000);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "renamed.rs" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith("renamed.rs");
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe("fitWidth 自适应宽度（图标网格长名）", () => {
  afterEach(() => vi.restoreAllMocks());

  /** jsdom 无 canvas 布局，stub 出确定性测宽：每字符 perChar px */
  const stubMeasure = (perChar: number) =>
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: (s: string) => ({ width: s.length * perChar }),
    } as unknown as CanvasRenderingContext2D);

  it("按输入框实际计算字体测宽 + 内边距 12px + 边框 2px + 2px 余量", () => {
    stubMeasure(10); // “通用应用图标设计.png”12 字符 × 10 + 16 = 136
    render(
      <RenameInput
        initial="通用应用图标设计.png"
        onCommit={vi.fn()}
        onCancel={vi.fn()}
        fitWidth={{ min: 72, max: 780 }}
      />,
    );
    expect(document.querySelector("input")!.style.width).toBe("136px");
  });

  it("超长名钳到上限，不产生横向滚动", () => {
    stubMeasure(10); // 100 字符 × 10 + 16 = 1016 → 780
    render(
      <RenameInput
        initial={"x".repeat(100)}
        onCommit={vi.fn()}
        onCancel={vi.fn()}
        fitWidth={{ min: 72, max: 780 }}
      />,
    );
    expect(document.querySelector("input")!.style.width).toBe("780px");
  });

  it("canvas 不可用（jsdom 裸环境）→ 宽度落到下限", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    render(
      <RenameInput
        initial="通用应用图标设计.png"
        onCommit={vi.fn()}
        onCancel={vi.fn()}
        fitWidth={{ min: 72, max: 780 }}
      />,
    );
    expect(document.querySelector("input")!.style.width).toBe("72px");
  });

  it("不传 fitWidth：不接管宽度（详情/搜索行保持铺满原样）", () => {
    render(<RenameInput initial="main.rs" onCommit={vi.fn()} onCancel={vi.fn()} />);
    expect(document.querySelector("input")!.style.width).toBe("");
  });
});

describe("框内按下塌缩全选（WKWebView 选区拖动规避）", () => {
  /** jsdom 无 canvas 布局，stub 出确定性测宽：每字符 perChar px */
  const stubMeasure = (perChar: number) =>
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: (s: string) => ({ width: s.length * perChar }),
    } as unknown as CanvasRenderingContext2D);

  it("起手全选 + 框内按下（选区内）→ preventDefault 接管，选区塌缩到按点", () => {
    stubMeasure(10); // clientX 25 → 偏移 2（2×10 ≤ 25 < 3×10）
    const { input } = mount();
    fireEvent.focus(input);
    act(() => input.setSelectionRange(0, 7)); // 起手 select() 的全选态
    fireEvent.mouseDown(input, { clientX: 25, button: 0 });
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(2);
    fireEvent.mouseUp(window); // 结束手势，摘掉临时监听
  });

  it("框内按住拖动：mousemove 从塌缩点手动扩展选区，mouseup 定格", () => {
    stubMeasure(10);
    const { input } = mount();
    fireEvent.focus(input);
    act(() => input.setSelectionRange(0, 7)); // 起手全选态
    fireEvent.mouseDown(input, { clientX: 25, button: 0 }); // 塌缩到 2
    fireEvent.mouseMove(window, { clientX: 60 }); // 拖到偏移 6
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(6);
    fireEvent.mouseUp(window);
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(6);
  });

  it("光标态框内按下不干预（原生定位 + 拖动扩展本就正确）", () => {
    stubMeasure(10);
    const { input } = mount();
    fireEvent.focus(input);
    act(() => input.setSelectionRange(3, 3));
    fireEvent.mouseDown(input, { clientX: 25, button: 0 });
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(3);
  });

  it("按在选区外不塌缩（WebKit 对选区外按下原生就是新选区）", () => {
    stubMeasure(10);
    const { input } = mount();
    fireEvent.focus(input);
    act(() => input.setSelectionRange(0, 2)); // 双击选中前两个字符的场景
    fireEvent.mouseDown(input, { clientX: 60 }); // 偏移 6，落在 (0,2) 之外
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(2);
  });
});

describe("行级路由 everPressed 标记（v0.49 BUG2 硬化：路由路径 select() 重置守卫）", () => {
  it("routeRenameRowPress 打 dataset 标记 + 聚焦 + 按水平位置塌缩锚点", () => {
    const { input } = mount();
    input.setSelectionRange(0, input.value.length);
    routeRenameRowPress(input, 5);
    expect(input.dataset.rdirPressed).toBe("1");
    expect(document.activeElement).toBe(input);
    // jsdom 无 canvas → caretOffsetAt 回 0 → 塌缩到串首
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(0);
  });

  it("路由按压后重试聚焦链只补焦点不再 select()（拖选锚点不被重置）", () => {
    vi.useFakeTimers();
    try {
      const { input } = mount();
      routeRenameRowPress(input, 10);
      // 模拟路由拖选进行到中段的选区，随后焦点被 radix 回焦竞争抢走
      input.setSelectionRange(0, 3);
      input.blur();
      act(() => {
        vi.advanceTimersByTime(130); // 120ms 档重试
      });
      expect(document.activeElement).toBe(input);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("初始选区 = 主名（v0.52 排除扩展名，访达/资源管理器语义）", () => {
  /** 挂载后拨到 0ms 档重试聚焦（初始选区在链上设置），返回输入框 */
  function mountSel(initial: string, isDir = false): HTMLInputElement {
    vi.useFakeTimers();
    try {
      render(<RenameInput initial={initial} isDir={isDir} onCommit={vi.fn()} onCancel={vi.fn()} />);
      const input = document.querySelector("input")!;
      act(() => {
        vi.advanceTimersByTime(1); // 首档（0ms）
      });
      return input;
    } finally {
      vi.useRealTimers();
    }
  }

  it("文件带扩展名：只选最后一个「.」之前的主名", () => {
    const input = mountSel("main.rs");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(4); // "main"
  });

  it("多点扩展名：选到最后一个「.」（archive.tar.gz → archive.tar）", () => {
    const input = mountSel("archive.tar.gz");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(11);
  });

  it("目录：不做扩展名排除，整串全选（「.」非扩展名语义）", () => {
    const input = mountSel("My.Folder", true);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(9);
  });

  it("隐藏文件（.bashrc 点在串首不算扩展名）整串全选", () => {
    const input = mountSel(".bashrc");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(7);
  });

  it("无扩展名整串全选", () => {
    const input = mountSel("README");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(6);
  });
});

describe("growInRow 行内扩宽（v0.52.1 详情/树形：长名盖住大小/修改时间列）", () => {
  function rect(left: number, top: number, right: number, bottom: number): DOMRect {
    return {
      x: left,
      y: top,
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
      toJSON: () => ({}),
    } as DOMRect;
  }

  it("宽度 = 名称格剩余宽（短名维持原观感），relative z-20 + 不透明底", () => {
    const { container } = render(
      <div data-path="/p/x">
        <div>
          <RenameInput initial="a.txt" growInRow onCommit={vi.fn()} onCancel={vi.fn()} />
        </div>
      </div>,
    );
    const input = container.querySelector("input")!;
    const cell = input.parentElement as HTMLElement;
    const row = container.querySelector("[data-path]") as HTMLElement;
    // jsdom 无布局：造场景 input 左缘 100、名称格右缘 400、行右缘 800（布局像素）
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(rect(100, 0, 200, 24));
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(rect(0, 0, 400, 26));
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rect(0, 0, 800, 26));
    Object.defineProperty(row, "offsetWidth", { value: 800, configurable: true });
    // 触发 effect 重算（jsdom 无 canvas → 文本宽 0，取名称格剩余宽 300-10=290）
    fireEvent.change(input, { target: { value: "b.txt" } });
    expect(input.style.width).toBe("290px");
    expect(input.className).not.toContain("flex-1");
    expect(input.className).toContain("z-20");
    expect(input.className).toContain("bg-background");
    expect(input.style.backgroundColor).toBe("var(--background)");
  });

  it("文本宽超过名称格时按文本扩宽，但夹在行右缘内", () => {
    // canvas 替身：每字符 10px，100 字符 → 1000px
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      font: "",
      measureText: (t: string) => ({ width: t.length * 10 }),
    } as unknown as CanvasRenderingContext2D);
    const initial = "x".repeat(100) + ".txt";
    const { container } = render(
      <div data-path="/p/x">
        <div>
          <RenameInput initial={initial} growInRow onCommit={vi.fn()} onCancel={vi.fn()} />
        </div>
      </div>,
    );
    const input = container.querySelector("input")!;
    const cell = input.parentElement as HTMLElement;
    const row = container.querySelector("[data-path]") as HTMLElement;
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(rect(100, 0, 200, 24));
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(rect(0, 0, 400, 26));
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rect(0, 0, 800, 26));
    Object.defineProperty(row, "offsetWidth", { value: 800, configurable: true });
    fireEvent.change(input, { target: { value: initial + "!" } }); // 文本 1010px
    // 上限 = 行右缘 800 − 输入框左缘 100 − 6 = 694
    expect(input.style.width).toBe("694px");
  });
});
