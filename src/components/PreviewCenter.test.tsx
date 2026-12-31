/**
 * PreviewCenter 冒烟（v0.54）：A4 默认尺寸 / 收起隐藏 / 头部两按钮回调 /
 * 图片自然尺寸上报 → 面板按图片宽高比自适应（jsdom 桩 ResizeObserver + clientWidth/Height）。
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { clearTextPreviewCache } from "@/lib/preview-cache";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { PreviewCenter } from "./PreviewCenter";
import { previewData, sheetInfo, sheetRead } from "@/lib/api";
import type { FileEntry } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  previewData: vi.fn().mockResolvedValue(null),
  sheetInfo: vi.fn().mockResolvedValue(null),
  sheetRead: vi.fn().mockResolvedValue(null),
}));

/** jsdom 无 ResizeObserver：抓回调手动触发，配合 clientWidth/Height 桩模拟容器尺寸 */
class ROStub {
  static last: ROStub | null = null;
  private cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    ROStub.last = this;
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  trigger(): void {
    this.cb([], {} as ResizeObserver);
  }
}
vi.stubGlobal("ResizeObserver", ROStub);

/** 1×1 透明 PNG data URL（jsdom 不真解码，naturalWidth/Height 靠桩） */
const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function entry(over: Partial<FileEntry> = {}): FileEntry {
  return {
    name: "photo.jpg",
    path: "/mock/home/photo.jpg",
    is_dir: false,
    is_symlink: false,
    size: 2048,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: "jpg",
    ...over,
  };
}

function setup(props: Partial<Parameters<typeof PreviewCenter>[0]> = {}) {
  const onCollapse = vi.fn();
  const onSwitchSide = vi.fn();
  render(
    <PreviewCenter
      entry={null}
      enabled
      expanded
      canBrowse={false}
      onCollapse={onCollapse}
      onBrowse={() => {}}
      onOpenExternal={() => {}}
      onSwitchSide={onSwitchSide}
      {...props}
    />,
  );
  // 模拟内容行容器 1200×900，act 内手动触发 ResizeObserver 量测（保证 setState 同步 flush）
  const wrap = screen.getByTestId("preview-center-wrap");
  Object.defineProperty(wrap, "clientWidth", { value: 1200, configurable: true });
  Object.defineProperty(wrap, "clientHeight", { value: 900, configurable: true });
  act(() => {
    ROStub.last?.trigger();
  });
  return { onCollapse, onSwitchSide };
}

afterEach(() => clearTextPreviewCache());

describe("PreviewCenter（v0.54 居中大窗）", () => {
  it("默认 A4 竖版比例：容器 1200×900、chrome 84 → 面板 501×792，不超容器", () => {
    setup();
    const panel = screen.getByTestId("preview-center");
    expect(panel).toHaveStyle({ width: "501px", height: "792px" });
  });

  it("表格改 16:9 宽屏：容器 1200×900、chrome 84 → 面板 1080×692（不再套 A4 纸页）", async () => {
    vi.mocked(sheetInfo).mockResolvedValue({
      format: "xlsx",
      sheets: [{ name: "数据", hidden: false }],
    });
    vi.mocked(sheetRead).mockResolvedValue({
      startRow: 0,
      startCol: 0,
      totalRows: 1,
      totalCols: 1,
      truncated: false,
      cells: [[{ t: "s", v: "A" }]],
    });
    setup({
      entry: entry({ name: "a.xlsx", path: "/mock/home/a.xlsx", extension: "xlsx" }),
    });
    const panel = screen.getByTestId("preview-center");
    expect(panel).toHaveStyle({ width: "1080px", height: "692px" });
    // 等表格摘要/首窗落定，避免 act 外的异步 setState 噪声
    await screen.findByTestId("preview-sheet");
  });

  it("expanded=false：面板隐藏（aria-hidden + pointer-events-none），包裹层仍在量测", () => {
    setup({ expanded: false });
    const panel = screen.getByTestId("preview-center");
    expect(panel).toHaveAttribute("aria-hidden", "true");
    expect(panel.className).toContain("pointer-events-none");
    expect(panel.className).toContain("opacity-0");
  });

  it("头部「切回侧边 / 收起」按钮分别触发 onSwitchSide / onCollapse", () => {
    const { onCollapse, onSwitchSide } = setup();
    fireEvent.click(screen.getByTestId("preview-center-switch-side"));
    expect(onSwitchSide).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("preview-center-close"));
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it("图片自然尺寸上报 → 面板按图片宽高比自适应（1600×900 → 1080×692）；换文本文件回落 A4", async () => {
    vi.mocked(previewData).mockResolvedValue(PNG_1X1);
    setup({ entry: entry() });
    // ImageView 拿到 data URL 后才渲染 img（盒子先挂载，等 img 出现）
    const box = screen.getByTestId("preview-image");
    const img = await vi.waitFor(() => {
      const el = box.querySelector("img");
      if (!el) throw new Error("img not mounted yet");
      return el;
    });
    Object.defineProperty(img!, "naturalWidth", { value: 1600, configurable: true });
    Object.defineProperty(img!, "naturalHeight", { value: 900, configurable: true });
    fireEvent.load(img!);
    // availH = 900×0.88 − 84 = 708；宽受限 1080 → 内容 1080×607.5 + chrome 84
    const panel = screen.getByTestId("preview-center");
    expect(panel).toHaveStyle({ width: "1080px", height: "692px" });

    // 换成文本文件：ImageView 卸载、无上报 → 回落 A4 默认
    render(
      <PreviewCenter
        key="text"
        entry={entry({ name: "a.txt", path: "/mock/home/a.txt", extension: "txt" })}
        enabled
        expanded
        canBrowse={false}
        onCollapse={() => {}}
        onBrowse={() => {}}
        onOpenExternal={() => {}}
        onSwitchSide={() => {}}
      />,
    );
    const wrap = screen.getAllByTestId("preview-center-wrap")[1];
    Object.defineProperty(wrap, "clientWidth", { value: 1200, configurable: true });
    Object.defineProperty(wrap, "clientHeight", { value: 900, configurable: true });
    act(() => {
      ROStub.last?.trigger();
    });
    // flush：TextView 的 readTextFile 异步回落（否则 act 外 setState 报警告噪声）
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("preview-center")[1]).toHaveStyle({ width: "501px", height: "792px" });
  });

  it("图片显式布局态解除 Preflight max-width 约束（放大不被压回容器宽而纵向拉伸）", async () => {
    vi.mocked(previewData).mockResolvedValue(PNG_1X1);
    setup({ entry: entry() });
    const box = screen.getByTestId("preview-image");
    const img = await vi.waitFor(() => {
      const el = box.querySelector("img");
      if (!el) throw new Error("img not mounted yet");
      return el;
    });
    Object.defineProperty(img!, "naturalWidth", { value: 1600, configurable: true });
    Object.defineProperty(img!, "naturalHeight", { value: 900, configurable: true });
    fireEvent.load(img!);
    expect(img!.style.width).not.toBe("");
    expect(img!.style.height).not.toBe("");
    expect(img!.className).toContain("max-w-none");
    expect(img!.className).toContain("max-h-none");
    expect(img!.className).toContain("shrink-0");
  });

  it("v0.63 全屏：wrapper 固定定位 z-48，面板铺满量测容器（1200×900）", () => {
    setup({
      entry: entry({ name: "settings.yaml", path: "/mock/home/settings.yaml", extension: "yaml" }),
      structuredFullscreen: true,
      onToggleStructuredFullscreen: () => {},
    });
    const wrap = screen.getByTestId("preview-center-wrap");
    expect(wrap.className).toContain("fixed");
    expect(wrap.className).toContain("z-[48]");
    const panel = screen.getByTestId("preview-center");
    expect(panel.style.width).toBe("1200px");
    expect(panel.style.height).toBe("900px");
    expect(panel.className).toContain("rounded-none");
  });
});
