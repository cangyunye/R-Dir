import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SheetView } from "./SheetView";
import { sheetInfo, sheetRead } from "@/lib/api";
import type { SheetCell, SheetData, SheetInfo } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sheetInfo: vi.fn(),
  sheetRead: vi.fn(),
}));
const mockInfo = vi.mocked(sheetInfo);
const mockRead = vi.mocked(sheetRead);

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
  totalRows: 2,
  totalCols: 2,
  truncated: false,
  cells: [
    [S("订单号"), S("金额")],
    [S("SO-001"), F(1234.5)],
  ],
};

function setupClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}

describe("SheetView 表格预览(v0.55)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("载入摘要与首窗:页签/表头/数据行/行列徽章齐备", async () => {
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-tabs").textContent).toContain("数据"));
    expect(screen.getByTestId("sheet-tabs").textContent).toContain("汇总");
    await waitFor(() => expect(screen.getByTestId("sheet-dims").textContent).toContain("2/2 行"));
    // sticky 列字母与表头(首行作表头默认开)
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByText("B")).toBeTruthy();
    expect(screen.getByText("订单号")).toBeTruthy();
    // 数据行(表头行不再入流)
    expect(screen.getByText("SO-001")).toBeTruthy();
    expect(screen.getByText("1234.5")).toBeTruthy();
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

  it("右键「复制为」折叠组:展开出五种格式,点 CSV 写剪贴板;Ctrl+C 快速复制整表 CSV", async () => {
    const writeText = setupClipboard();
    render(<SheetView path="/mock/a.xlsx" className="h-full" />);
    await waitFor(() => expect(screen.getByTestId("sheet-dims")).toBeTruthy());
    // 打开右键菜单(折叠组子项展开前不在 DOM)
    fireEvent.contextMenu(screen.getByTestId("sheet-grid"));
    await waitFor(() => expect(screen.getByTestId("sheet-context-menu")).toBeTruthy());
    expect(screen.getByText("复制为")).toBeTruthy();
    fireEvent.click(screen.getByText("复制为"));
    await waitFor(() => expect(screen.getByText("CSV")).toBeTruthy());
    for (const fmt of ["TSV", "JSON", "YAML"]) {
      expect(screen.getByText(fmt)).toBeTruthy();
    }
    expect(screen.getByText("Markdown 表格")).toBeTruthy();
    fireEvent.click(screen.getByText("CSV"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    // 无选区 → 整表(表头行 + 数据行,字符串引号/数字裸值)
    expect(writeText.mock.calls[0][0]).toBe('"订单号","金额"\n"SO-001",1234.5');
    // Ctrl+C → 同一张表直接出 CSV
    fireEvent.keyDown(screen.getByTestId("sheet-grid"), { ctrlKey: true, key: "c" });
    await waitFor(() => expect(writeText.mock.calls.length).toBeGreaterThan(1));
    expect(writeText.mock.calls[1][0]).toBe('"订单号","金额"\n"SO-001",1234.5');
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
    expect(writeText.mock.calls[0][0]).toBe('"订单号","金额"\n"SO-001",1234.5');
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
});
