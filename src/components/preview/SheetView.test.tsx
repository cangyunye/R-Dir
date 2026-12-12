import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { SheetView, autoScrollVelocity, fitAllVisibleFor, previewRowCapFor } from "./SheetView";
import { sheetInfo, sheetRead, sheetSearch } from "@/lib/api";
import type { SheetCell, SheetData, SheetInfo, SheetSearchResult } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sheetInfo: vi.fn(),
  sheetRead: vi.fn(),
  sheetSearch: vi.fn(),
}));
const mockInfo = vi.mocked(sheetInfo);
const mockRead = vi.mocked(sheetRead);
const mockSearch = vi.mocked(sheetSearch);

const S = (v: string): SheetCell => ({ t: "s", v });
const F = (v: number): SheetCell => ({ t: "f", v });

const info: SheetInfo = {
  format: "xlsx",
  sheets: [
    { name: "数据", hidden: false },
    { name: "汇总", hidden: false },
    { name: "废稿", hidden: true },
  ],
};
const win: SheetData = {
  startRow: 0,
  startCol: 0,
  totalRows: 3,
  totalCols: 2,
  truncated: false,
  cells: [
    [S("订单号"), S("金额")],
    [S("SO-001"), F(1234.5)],
    [S("SO-002"), F(980)],
  ],
};

function setupClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}

describe("autoScrollVelocity 拖选自动滚动速度", () => {
  const rect = { left: 0, top: 40, right: 400, bottom: 300 };

  it("安全区不滚；上/下/左/右/角落各自给出正确方向", () => {
    expect(autoScrollVelocity({ x: 200, y: 150 }, rect)).toEqual({ dx: 0, dy: 0 });
    expect(autoScrollVelocity({ x: 200, y: 20 }, rect).dy).toBeLessThan(0);
    expect(autoScrollVelocity({ x: 200, y: 320 }, rect).dy).toBeGreaterThan(0);
    expect(autoScrollVelocity({ x: 10, y: 150 }, rect).dx).toBeLessThan(0);
    expect(autoScrollVelocity({ x: 390, y: 150 }, rect).dx).toBeGreaterThan(0);
    const corner = autoScrollVelocity({ x: 420, y: 340 }, rect);
    expect(corner.dx).toBeGreaterThan(0);
    expect(corner.dy).toBeGreaterThan(0);
  });

  it("越界越远越快且封顶；贴边 1px 也给最小步长", () => {
    const near = autoScrollVelocity({ x: 200, y: rect.bottom - 27 }, rect);
    const far = autoScrollVelocity({ x: 200, y: rect.bottom + 400 }, rect);
    expect(near.dy).toBeGreaterThan(0);
    expect(far.dy).toBeGreaterThan(near.dy);
    expect(far.dy).toBe(22);
    const edgeOnly = autoScrollVelocity({ x: rect.right - 27.5, y: 150 }, rect);
    expect(edgeOnly.dx).toBeGreaterThan(0);
  });
});

describe("previewRowCapFor 预览行/单元格上限", () => {
  it("窄表 5000 行；宽表按 20 万单元格折算到 500 行窗", () => {
    expect(previewRowCapFor(0)).toBe(5000);
    expect(previewRowCapFor(1)).toBe(5000);
    expect(previewRowCapFor(20)).toBe(5000);
    expect(previewRowCapFor(64)).toBe(3500); // 200000/64 = 3125 → 7 窗
    expect(previewRowCapFor(256)).toBe(1000); // 781 → 2 窗
    expect(previewRowCapFor(512)).toBe(500); // 390 → 1 窗
  });
});

describe("SheetView 表格预览(v0.55)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.documentElement.classList.remove("dark");
    mockInfo.mockResolvedValue(info);
    mockRead.mockImplementation((_path, sheet) => {
      // 第二个表给一份不同数据,验证切页签确实重取
      if (sheet === "汇总") {
        return Promise.resolve<SheetData>({
          startRow: 0,
          startCol: 0,
          totalRows: 1,
          totalCols: 1,
          truncated: false,
          cells: [[S("合计")]],
        });
      }
      return Promise.resolve(win);
    });
  });

  it("载入摘要与首窗:页签/表头(列字母+列名)/数据行/行列徽章齐备", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-tabs").textContent).toContain("数据"));
    expect(screen.getByTestId("sheet-tabs").textContent).toContain("汇总");
    await waitFor(() => expect(screen.getByTestId("sheet-dims").textContent).toContain("3/3 行"));
    // sticky 列字母与列名(首行作表头默认开,demo 式合并表头)
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByText("B")).toBeTruthy();
    expect(screen.getByText("订单号")).toBeTruthy();
    // 数据行(表头行不再入流)
    expect(screen.getByText("SO-001")).toBeTruthy();
    expect(screen.getByText("1234.5")).toBeTruthy();
    // 状态栏:未选择提示
    expect(screen.getByTestId("sheet-sel-status").textContent).toContain("未选择");
  });

  it("切页签重新取数;隐藏表半透明但仍可点", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims")).toBeTruthy());
    mockRead.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "汇总" }));
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/mock/a.xlsx", "汇总", 0, 499, 256));
    expect(screen.getByText("合计")).toBeTruthy();
    const hiddenTab = screen.getByRole("button", { name: /废稿/ });
    expect(hiddenTab.className).toContain("opacity-50");
  });

  it("右键「复制为」折叠组:六格式齐备;HTML 出 <table>,Ctrl+C 快速出 CSV", async () => {
    const writeText = setupClipboard();
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims")).toBeTruthy());
    // 打开右键菜单(折叠组子项展开前不在 DOM;工具栏也有同名「复制为」,须按菜单作用域取)
    fireEvent.contextMenu(screen.getByTestId("sheet-grid"));
    await waitFor(() => expect(screen.getByTestId("sheet-context-menu")).toBeTruthy());
    const menu = within(screen.getByTestId("sheet-context-menu"));
    fireEvent.click(menu.getByText("复制为"));
    await waitFor(() => expect(menu.getByText("CSV")).toBeTruthy());
    for (const fmt of ["TSV", "JSON", "YAML"]) {
      expect(menu.getByText(fmt)).toBeTruthy();
    }
    expect(menu.getByText("Markdown")).toBeTruthy();
    expect(menu.getByText("HTML")).toBeTruthy();
    // HTML 表格:转义后的 <table>(无选区 = 整表,表头行入 thead)
    fireEvent.click(menu.getByText("HTML"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const html = writeText.mock.calls[0][0] as string;
    expect(html).toContain("<table>");
    expect(html).toContain("<th>订单号</th>");
    expect(html).toContain("<td>SO-001</td>");
    expect(html).toContain("<td>1234.5</td>");
    // Ctrl+C → 整表 CSV(字符串引号/数字裸值)
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { ctrlKey: true, key: "c" });
    await waitFor(() => expect(writeText.mock.calls.length).toBeGreaterThan(1));
    expect(writeText.mock.calls[1][0]).toBe('"订单号","金额"\n"SO-001",1234.5\n"SO-002",980');
  });

  it("搜索过滤:已载行内匹配;无命中出空态;清空恢复;复制=可见行", async () => {
    const writeText = setupClipboard();
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    const search = screen.getByTestId("sheet-search");
    fireEvent.change(search, { target: { value: "SO-002" } });
    await waitFor(() => expect(screen.queryByText("SO-001")).toBeNull());
    expect(screen.getByText("SO-002")).toBeTruthy();
    // 过滤态 Ctrl+C = 可见数据行
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { ctrlKey: true, key: "c" });
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toBe('"订单号","金额"\n"SO-002",980');
    // 无命中 → 空态
    fireEvent.change(search, { target: { value: "不存在的词" } });
    await waitFor(() => expect(screen.getByText("没有匹配的行")).toBeTruthy());
    // 清空 → 恢复全部
    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
  });

  it("列头点击选整列;方向键移动活动格;Shift+方向键扩展(状态栏摘要)", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    // 列头点击 → 整列选区 B2:B3(第 2 列,数据行 2..3)
    fireEvent.click(document.querySelector('[data-colhead="1"]')!);
    await waitFor(() =>
      expect(screen.getByTestId("sheet-sel-status").textContent).toContain("B2:B3"),
    );
    expect(screen.getByTestId("sheet-sel-status").textContent).toContain("2 个单元格");
    // 方向键:Esc 清选区后第一下箭头落在首可见行 A2
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByTestId("sheet-sel-status").textContent).toContain("未选择"),
    );
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { key: "ArrowDown" });
    await waitFor(() => expect(screen.getByTestId("sheet-sel-status").textContent).toContain("A2"));
    // Shift+右 → A2:B2
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { key: "ArrowRight", shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId("sheet-sel-status").textContent).toContain("A2:B2"),
    );
  });

  it("快速复制 + toast 反馈;密度切换 aria-pressed", async () => {
    const writeText = setupClipboard();
    const onToast = vi.fn();
    render(<SheetView path="/mock/a.xlsx" className="h-full" onToast={onToast} />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims")).toBeTruthy());
    fireEvent.click(screen.getByTestId("sheet-quick-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast.mock.calls[0][0]).toContain("已复制");
    // 密度:默认舒适;点紧凑切换
    const seg = screen.getByTestId("sheet-density");
    const compact = within(seg).getByText("紧凑");
    const comfortable = within(seg).getByText("舒适");
    expect(comfortable.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(compact);
    expect(compact.getAttribute("aria-pressed")).toBe("true");
    expect(comfortable.getAttribute("aria-pressed")).toBe("false");
  });

  it("配色切换钮:auto→深→亮;应用主题变更时覆盖重置回 auto(同步跟随)", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims")).toBeTruthy());
    const root = screen.getByTestId("preview-sheet");
    const toggle = screen.getByTestId("sheet-theme-toggle");
    // auto + 浅色应用 → 无 data-mode(CSS 落浅色)
    expect(root.getAttribute("data-mode")).toBeNull();
    fireEvent.click(toggle);
    expect(root.getAttribute("data-mode")).toBe("dark");
    fireEvent.click(toggle);
    expect(root.getAttribute("data-mode")).toBe("light");
    // 应用切到深色主题 → 手动覆盖自动作废,回 auto(不再「点过一次就永不同步」)
    document.documentElement.classList.add("dark");
    await waitFor(() => expect(root.getAttribute("data-mode")).toBeNull());
    document.documentElement.classList.remove("dark");
  });

  it("类型色走 --sv-* 变量：随表格实际浅深翻转，不再绑 html.dark（v0.64）", async () => {
    mockRead.mockResolvedValue({
      startRow: 0,
      startCol: 0,
      totalRows: 3,
      totalCols: 2,
      truncated: false,
      cells: [
        [S("日期"), S("状态")],
        [{ t: "d", v: "2026-12-12" }, { t: "err", v: "#REF!" }],
        [{ t: "dt", v: "2026-12-12T10:00" }, { t: "dur", v: "01:30:00" }],
      ],
    });
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    const date = await screen.findByText("2026-12-12");
    // 旧实现是 text-emerald-600 dark:text-emerald-400：强制浅色时仍按 html.dark 取浅色字
    expect(date.className).toContain("text-[var(--sv-date)]");
    expect(date.className).not.toContain("dark:");
    const err = screen.getByText("#REF!");
    expect(err.className).toContain("text-[var(--sv-error)]");
    expect(err.className).toContain("font-semibold");
    expect(screen.getByText("2026-12-12 10:00").className).toContain("text-[var(--sv-datetime)]");
    expect(screen.getByText("01:30:00").className).toContain("text-[var(--sv-duration)]");
  });

  it("关掉「首行作表头」:首行回到数据流,复制 CSV 不再带表头行", async () => {
    const writeText = setupClipboard();
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims")).toBeTruthy());
    fireEvent.click(screen.getByRole("checkbox"));
    // 首行「订单号」变为普通数据行
    expect(screen.getByText("订单号")).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { ctrlKey: true, key: "c" });
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toBe('"订单号","金额"\n"SO-001",1234.5\n"SO-002",980');
  });

  it("选区复制:点击单元格后 Ctrl+C 只复制选中矩形(表头仍作首行)", async () => {
    const writeText = setupClipboard();
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    fireEvent.mouseDown(screen.getByText("SO-001"));
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { ctrlKey: true, key: "c" });
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    // 选区=单个单元格(网格行 1 列 0):表头名同步裁到选区列宽,出 1 列表
    expect(writeText.mock.calls[0][0]).toBe('"订单号"\n"SO-001"');
  });

  it("列截断与摘要失败态", async () => {
    mockRead.mockResolvedValue({
      startRow: 0,
      startCol: 0,
      totalRows: 1,
      totalCols: 300,
      truncated: true,
      cells: [[S("a")]],
    });
    render(<SheetView path="/mock/wide.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims").textContent).toContain("300 列"));
    expect(screen.getByTestId("preview-sheet").textContent).toContain("仅展示前 256 列");
    // 摘要失败 → 失败文案
    mockInfo.mockRejectedValue(new Error("boom"));
    const { unmount } = render(<SheetView path="/mock/bad.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("表格读取失败")).toBeTruthy());
    unmount();
  });

  it("左键拖出网格边缘：自动滚动并继续扩展选区，松开即停", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    const grid = screen.getByTestId("sheet-grid");
    Object.defineProperty(grid, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(grid, "clientHeight", { value: 300, configurable: true });
    let scrollTop = 0;
    Object.defineProperty(grid, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v;
      },
    });
    grid.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 300,
        width: 400,
        height: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const target = screen.getByText("SO-002");
    const original = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => target,
    });
    const frames: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        frames.push(cb);
        return frames.length;
      });
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    try {
      fireEvent.mouseDown(screen.getByText("SO-001"));
      // 指针拖到网格下方（越界）→ 起自动滚动帧
      fireEvent.mouseMove(window, { clientX: 200, clientY: 500 });
      expect(frames.length).toBeGreaterThan(0);
      act(() => {
        frames.shift()?.(0);
      });
      // 帧内向下滚动并继续命中边缘单元格；循环保持
      expect(scrollTop).toBeGreaterThan(0);
      expect(frames.length).toBeGreaterThan(0);
      expect(screen.getByTestId("sheet-sel-status").textContent).toContain("A2:A3");
      fireEvent.mouseUp(window);
      expect(cancelSpy).toHaveBeenCalled();
    } finally {
      rafSpy.mockRestore();
      cancelSpy.mockRestore();
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: original,
      });
    }
  });

  it("v0.56 分隔文本：状态栏显示实际编码；数字文本右对齐但保留前导零", async () => {
    mockInfo.mockResolvedValue({
      format: "csv",
      sheets: [{ name: "data", hidden: false }],
      encoding: "GBK",
    });
    mockRead.mockResolvedValue({
      startRow: 0,
      startCol: 0,
      totalRows: 3,
      totalCols: 2,
      truncated: false,
      cells: [
        [S("名称"), S("金额")],
        [S("中文"), S("1234.50")],
        [S("编号"), S("00123")],
      ],
    });
    render(<SheetView path="/mock/data.csv" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-encoding")).toBeTruthy());
    expect(screen.getByTestId("sheet-encoding").textContent).toContain("CSV");
    expect(screen.getByTestId("sheet-encoding").textContent).toContain("GBK");
    // 页签 = 文件 stem（伪工作表）
    expect(screen.getByTestId("sheet-tabs").textContent).toContain("data");
    // 数字外观右对齐（仅展示）；前导零编号保持原样、不右对齐
    await waitFor(() => expect(screen.getByText("1234.50")).toBeTruthy());
    expect(screen.getByText("1234.50").className).toContain("text-right");
    expect(screen.getByText("1234.50").className).toContain("tabular-nums");
    expect(screen.getByText("00123").className).not.toContain("text-right");
  });

  it("预览行数上限：达到 5000 行停止续载并提示外部打开", async () => {
    const onOpenExternal = vi.fn();
    mockRead.mockResolvedValue({
      startRow: 0,
      startCol: 0,
      totalRows: 6000,
      totalCols: 1,
      truncated: false,
      cells: Array.from({ length: 5000 }, (_, i) => [S(`R${i}`)]),
    });
    render(
      <SheetView
        path="/mock/big.csv"
        className="h-full"
        onOpenExternal={onOpenExternal}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("sheet-dims").textContent).toContain("5000/6000"),
    );
    expect(screen.getByTestId("sheet-cap-banner").textContent).toContain("仅预览前 5000 行");
    // 到顶后不再显示「滚动到底部自动续载」
    expect(screen.queryByTestId("sheet-autoload-banner")).toBeNull();
    fireEvent.click(screen.getByTestId("sheet-cap-open-external"));
    expect(onOpenExternal).toHaveBeenCalledWith("/mock/big.csv");
  });
});

describe("SheetView 列宽拖动与内容自适应(v0.62)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.documentElement.classList.remove("dark");
    mockInfo.mockResolvedValue(info);
    mockRead.mockResolvedValue(win);
  });

  const tplOf = () => screen.getByTestId("sheet-grid").style.getPropertyValue("--sv-cols");

  /** jsdom 无 PointerEvent / 无布局：桩 pointer capture，并按 zoom 折算验证位移 */
  const stubPointer = () => {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    const saved = {
      set: proto.setPointerCapture,
      rel: proto.releasePointerCapture,
      has: proto.hasPointerCapture,
    };
    proto.setPointerCapture = vi.fn();
    proto.releasePointerCapture = vi.fn();
    proto.hasPointerCapture = vi.fn(() => false);
    return () => {
      proto.setPointerCapture = saved.set;
      proto.releasePointerCapture = saved.rel;
      proto.hasPointerCapture = saved.has;
    };
  };

  const ZOOM = 1.154;

  /** 拖动手柄 c：offsetWidth=200，视觉位移 dxVisual 应按 zoom 折回布局 px */
  const drag = (container: HTMLElement, c: number, dxVisual: number) => {
    const handle = container.querySelector(`[data-sheet-col-resize="${c}"]`) as HTMLElement;
    expect(handle).toBeTruthy();
    const head = handle.parentElement as HTMLElement;
    Object.defineProperty(head, "offsetWidth", { configurable: true, value: 200 });
    head.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 200 * ZOOM,
        bottom: 40,
        width: 200 * ZOOM,
        height: 40,
        toJSON: () => ({}),
      }) as DOMRect;
    handle.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 500 }));
    if (dxVisual !== 0) {
      handle.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, clientX: 500 + dxVisual * ZOOM }),
      );
    }
    handle.dispatchEvent(
      new MouseEvent("pointerup", { bubbles: true, clientX: 500 + dxVisual * ZOOM }),
    );
  };

  it("拖动首列边界：按 zoom 折算改宽，只影响该列，其余列保持自动 ch", async () => {
    const restore = stubPointer();
    try {
      const { container } = render(<SheetView path="/mock/a.xlsx" className="h-full" />);
      await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
      expect(tplOf()).toContain("8ch");
      drag(container as HTMLElement, 0, 100);
      await waitFor(() => {
        const tpl = tplOf();
        expect(tpl).toContain("300px");
        // 第二列仍走自动估算（8ch），不受首列拖动影响
        expect(tpl).toContain("8ch");
      });
    } finally {
      restore();
    }
  });

  it("单击边界（无位移）不落手动宽度，避免把自动列宽误冻结", async () => {
    const restore = stubPointer();
    try {
      const { container } = render(<SheetView path="/mock/a.xlsx" className="h-full" />);
      await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
      drag(container as HTMLElement, 0, 0);
      expect(tplOf()).not.toContain("200px");
      expect(tplOf()).toContain("8ch");
    } finally {
      restore();
    }
  });

  it("双击边界：该列按内容放宽（不受自动 32ch 上限）", async () => {
    const restore = stubPointer();
    try {
      const { container } = render(<SheetView path="/mock/a.xlsx" className="h-full" />);
      await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
      drag(container as HTMLElement, 0, 100);
      await waitFor(() => expect(tplOf()).toContain("300px"));
      fireEvent.doubleClick(container.querySelector('[data-sheet-col-resize="0"]')!);
      await waitFor(() => {
        expect(tplOf()).not.toContain("300px");
        // 内容宽 6ch + 3 = 9ch
        expect(tplOf()).toContain("9ch");
      });
    } finally {
      restore();
    }
  });

  it("切工作表清空手动列宽（仅本次会话、按表隔离）", async () => {
    const restore = stubPointer();
    try {
      const { container } = render(<SheetView path="/mock/a.xlsx" className="h-full" />);
      await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
      drag(container as HTMLElement, 0, 100);
      await waitFor(() => expect(tplOf()).toContain("300px"));
      fireEvent.click(screen.getByRole("button", { name: "汇总" }));
      await waitFor(() => expect(tplOf()).not.toContain("300px"));
    } finally {
      restore();
    }
  });

  it("列头按下拖过相邻列头：选区扩展为多列，供「所选列自适应」整段摊开", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    const h0 = document.querySelector('[data-colhead="0"]') as HTMLElement;
    const h1 = document.querySelector('[data-colhead="1"]') as HTMLElement;
    fireEvent.mouseDown(h0, { button: 0 });
    // React 的 onMouseEnter 由 mouseover 合成
    fireEvent.mouseOver(h1, { buttons: 1 });
    fireEvent.mouseUp(window);
    await waitFor(() =>
      expect(screen.getByTestId("sheet-sel-status").textContent).toContain("A2:B3"),
    );
    expect(screen.getByTestId("sheet-sel-status").textContent).toContain("4 个单元格");
  });

  it("右键「所选列自适应」只摊开选中列；重置全部列宽恢复自动", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    // 选中首列（列头点击）
    fireEvent.click(document.querySelector('[data-colhead="0"]')!);
    fireEvent.contextMenu(screen.getByTestId("sheet-grid"));
    await waitFor(() => expect(screen.getByTestId("sheet-context-menu")).toBeTruthy());
    const menu = within(screen.getByTestId("sheet-context-menu"));
    // 2 列 ≤ 20：整表自适应入口可见
    expect(menu.getByTestId("sheet-fit-all")).toBeTruthy();
    fireEvent.click(menu.getByTestId("sheet-fit-selected"));
    await waitFor(() => {
      expect(tplOf()).toContain("9ch");
      expect(tplOf()).toContain("8ch");
    });
    // 重置找回自动列宽
    fireEvent.contextMenu(screen.getByTestId("sheet-grid"));
    await waitFor(() => expect(screen.getByTestId("sheet-context-menu")).toBeTruthy());
    fireEvent.click(within(screen.getByTestId("sheet-context-menu")).getByTestId("sheet-reset-cols"));
    await waitFor(() => expect(tplOf()).not.toContain("9ch"));
    // 等菜单真正关闭，避免残留的 modal 状态污染下一条用例
    await waitFor(() => expect(screen.queryByTestId("sheet-context-menu")).toBeNull());
  });

  it("「全部列自适应」入口只在列数 ≤ 20 时提供（宽表避免一次摊开几十列）", () => {
    expect(fitAllVisibleFor(0)).toBe(false);
    expect(fitAllVisibleFor(2)).toBe(true);
    expect(fitAllVisibleFor(20)).toBe(true);
    expect(fitAllVisibleFor(21)).toBe(false);
    expect(fitAllVisibleFor(256)).toBe(false);
  });
});

// ---- v0.63 全量搜索：范围下拉 / 结果面板 / 跳转 / 内存预算 ----
describe("SheetView 全量搜索(v0.63)", () => {
  const hitResult = (over: Partial<SheetSearchResult> = {}): SheetSearchResult => ({
    hits: [
      { sheet: "数据", hidden: false, row: 600, col: 1, value: "远行命中" },
    ],
    totalHits: 1,
    truncated: false,
    budgetExceeded: false,
    estimatedBytes: 4096,
    columnTruncated: false,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockInfo.mockResolvedValue(info);
    mockRead.mockResolvedValue(win);
    mockSearch.mockResolvedValue(hitResult());
  });

  const renderAndWait = async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
  };

  const typeQuery = async (text: string) => {
    fireEvent.change(screen.getByTestId("sheet-search"), { target: { value: text } });
    // 防抖 400ms
    await waitFor(() => expect(screen.getByTestId("sheet-search-results")).toBeTruthy(), {
      timeout: 2000,
    });
    await waitFor(() => expect(mockSearch).toHaveBeenCalled(), { timeout: 2000 });
  };

  it("默认「当前」范围：未载行的命中出现在结果面板，点击跳转并选中命中格", async () => {
    const jumpWin: SheetData = {
      startRow: 580,
      startCol: 0,
      totalRows: 2000,
      totalCols: 2,
      truncated: false,
      cells: Array.from({ length: 500 }, (_, i) =>
        i === 20 ? [S(`远行命中${i}`), F(i)] : [S(`R${580 + i}`), F(i)],
      ),
    };
    await renderAndWait();
    mockRead.mockResolvedValue(jumpWin);
    await typeQuery("远行");
    expect(mockSearch).toHaveBeenCalledWith(
      "/mock/a.xlsx",
      "数据",
      "current",
      "远行",
      500,
      50 * 1024 * 1024,
    );
    const panel = screen.getByTestId("sheet-search-results");
    expect(panel.textContent).toContain("当前工作表 1 处匹配");
    expect(panel.textContent).toContain("数据");
    expect(panel.textContent).toContain("B601");
    fireEvent.doubleClick(screen.getByTestId("sheet-search-hit"));
    // 命中行 600 前留 20 行上下文
    await waitFor(() =>
      expect(mockRead).toHaveBeenCalledWith("/mock/a.xlsx", "数据", 580, 1079, 256),
    );
    await waitFor(() =>
      expect(screen.getByTestId("sheet-sel-status").textContent).toContain("B601"),
    );
  });

  it("切「全表」→ 以 null 表名重搜，结果含隐藏表标记", async () => {
    mockSearch.mockResolvedValue(
      hitResult({
        hits: [
          { sheet: "汇总", hidden: false, row: 1, col: 0, value: "华东" },
          { sheet: "废稿", hidden: true, row: 0, col: 0, value: "作废 SO-001" },
        ],
        totalHits: 2,
      }),
    );
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    fireEvent.change(screen.getByTestId("sheet-search-scope"), { target: { value: "all" } });
    fireEvent.change(screen.getByTestId("sheet-search"), { target: { value: "SO-001" } });
    await waitFor(
      () => expect(mockSearch).toHaveBeenLastCalledWith(
        "/mock/a.xlsx",
        null,
        "all",
        "SO-001",
        500,
        50 * 1024 * 1024,
      ),
      { timeout: 2000 },
    );
    const panel = screen.getByTestId("sheet-search-results");
    await waitFor(() => expect(panel.textContent).toContain("全工作簿 2 处匹配"));
    expect(panel.textContent).toContain("废稿 ·");
    // 点隐藏表命中 → 切表加载
    fireEvent.doubleClick(within(panel).getAllByTestId("sheet-search-hit")[1]);
    await waitFor(() =>
      expect(mockRead).toHaveBeenCalledWith("/mock/a.xlsx", "废稿", 0, 499, 256),
    );
  });

  it("预算超限：提示改用 Excel；「仍然搜索」以不限预算重跑", async () => {
    mockSearch.mockResolvedValue(
      hitResult({
        hits: [],
        totalHits: 0,
        budgetExceeded: true,
        estimatedBytes: 200 * 1024 * 1024,
      }),
    );
    const onOpenExternal = vi.fn();
    render(
      <SheetView path="/mock/a.xlsx" className="h-full" onOpenExternal={onOpenExternal} />,
    );
    await waitFor(() => expect(screen.getByText("SO-001")).toBeTruthy());
    fireEvent.change(screen.getByTestId("sheet-search"), { target: { value: "远行" } });
    await waitFor(() => expect(screen.getByTestId("sheet-search-force")).toBeTruthy(), {
      timeout: 2000,
    });
    const panel = screen.getByTestId("sheet-search-results");
    expect(panel.textContent).toContain("200 MB");
    expect(panel.textContent).toContain("50 MB");
    fireEvent.click(screen.getByTestId("sheet-search-open-external"));
    expect(onOpenExternal).toHaveBeenCalledWith("/mock/a.xlsx");
    // 仍然搜索 → budgetBytes = 0
    mockSearch.mockResolvedValue(hitResult());
    fireEvent.click(screen.getByTestId("sheet-search-force"));
    await waitFor(
      () =>
        expect(mockSearch).toHaveBeenLastCalledWith(
          "/mock/a.xlsx",
          "数据",
          "current",
          "远行",
          500,
          0,
        ),
      { timeout: 2000 },
    );
  });

  it("远距跳转后续载按绝对行号续接（startRow + 已载行数）", async () => {
    const jumpWin: SheetData = {
      startRow: 580,
      startCol: 0,
      totalRows: 5000,
      totalCols: 2,
      truncated: false,
      cells: Array.from({ length: 500 }, (_, i) => [S(`R${580 + i}`), F(i)]),
    };
    await renderAndWait();
    mockRead.mockResolvedValue(jumpWin);
    await typeQuery("远行");
    fireEvent.doubleClick(screen.getByTestId("sheet-search-hit"));
    await waitFor(() =>
      expect(mockRead).toHaveBeenCalledWith("/mock/a.xlsx", "数据", 580, 1079, 256),
    );
    mockRead.mockClear();
    // 清空查询（过滤态暂停续载）→ 近底滚动从 580 + 500 = 1080 行续接
    fireEvent.change(screen.getByTestId("sheet-search"), { target: { value: "" } });
    fireEvent.scroll(screen.getByTestId("sheet-grid"), { target: { scrollTop: 20000 } });
    await waitFor(() =>
      expect(mockRead).toHaveBeenCalledWith("/mock/a.xlsx", "数据", 1080, 1579, 256),
    );
  });

  it("清空查询后结果面板关闭", async () => {
    await renderAndWait();
    await typeQuery("远行");
    expect(screen.getByTestId("sheet-search-results")).toBeTruthy();
    fireEvent.change(screen.getByTestId("sheet-search"), { target: { value: "" } });
    await waitFor(() => expect(screen.queryByTestId("sheet-search-results")).toBeNull());
  });
});
