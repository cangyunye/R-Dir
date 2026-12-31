import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BrowseMode } from "./BrowseMode";
import { probeFile } from "@/lib/probe";
import { probeLocalFile, sheetInfo, sheetRead } from "@/lib/api";
import type { FileEntry } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  probeLocalFile: vi.fn(),
  sheetInfo: vi.fn().mockResolvedValue(null),
  sheetRead: vi.fn().mockResolvedValue(null),
}));
const mockProbe = vi.mocked(probeLocalFile);

function entry(name: string, over: Partial<FileEntry> = {}): FileEntry {
  return {
    name,
    path: `/mock/home/${name}`,
    is_dir: false,
    is_symlink: false,
    size: 100,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: name.split(".").pop() ?? "",
    ...over,
  };
}

const base = {
  onClose: vi.fn(),
  onOpenExternal: vi.fn(),
};

/** list 即调用方（App useSniffPreviewList）算好的收录清单：排序/过滤语义归 hook 测试 */
function setup(list: FileEntry[], primaryPath: string | null = null) {
  const onNavigate = vi.fn();
  const view = render(
    <BrowseMode list={list} primaryPath={primaryPath} onNavigate={onNavigate} {...base} />,
  );
  return { onNavigate, unmount: view.unmount };
}

describe("BrowseMode 图文浏览模式", () => {
  beforeEach(() => {
    mockProbe.mockReset();
  });

  it("v0.67.1 根容器 fixed inset-0 铺满整个应用窗口（盖住标签页与路径栏）", () => {
    setup([entry("a.png")]);
    const cls = screen.getByTestId("browse-mode").className;
    expect(cls).toContain("fixed");
    expect(cls).toContain("inset-0");
    expect(cls).not.toContain("absolute");
  });

  it("渲染调用方清单：图片 tile / 文本 / 文档卡 + 计数", () => {
    setup([entry("a.md"), entry("b.png"), entry("c.pdf")]);
    const strip = screen.getByTestId("browse-mode");
    // 图片 tile 在 jsdom 中缩略图失败回退图标（无文件名文本），用 title 断言
    expect(strip.querySelector('button[title="b.png"]')).not.toBeNull();
    expect(strip.textContent).toContain("a.md");
    expect(strip.textContent).toContain("c.pdf");
    // 未选中 → 从第 1 项开始（共 3 项）
    expect(screen.getByTestId("browse-counter").textContent).toBe("1 / 3");
  });

  it("主选中定位：primaryPath 为第 2 项 → 计数 2/3", () => {
    const list = [entry("a.md"), entry("b.png"), entry("c.pdf")];
    setup(list, "/mock/home/b.png");
    expect(screen.getByTestId("browse-counter").textContent).toBe("2 / 3");
  });

  it("→ 切换下一项并回调 onNavigate（导航即选中）", () => {
    const { onNavigate } = setup([entry("a.md"), entry("b.png")]);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onNavigate).toHaveBeenCalledWith("/mock/home/b.png");
  });

  it("首项按 ← 停留不动；End 跳最后一项", () => {
    const { onNavigate } = setup(
      [entry("a.md"), entry("b.png"), entry("c.pdf")],
      "/mock/home/a.md",
    );
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "End" });
    expect(onNavigate).toHaveBeenLastCalledWith("/mock/home/c.pdf");
  });

  it("ESC 退出；Enter 外部打开当前项", () => {
    const onOpenExternal = vi.fn();
    render(
      <BrowseMode
        {...base}
        onOpenExternal={onOpenExternal}
        list={[entry("b.png")]}
        primaryPath={null}
        onNavigate={vi.fn()}
      />,
    );
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onOpenExternal).toHaveBeenCalledWith("/mock/home/b.png");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(base.onClose).toHaveBeenCalled();
  });

  it("点击缩略图条小卡 → onNavigate 对应路径", () => {
    const { onNavigate } = setup([entry("a.md"), entry("b.png"), entry("c.pdf")]);
    fireEvent.click(screen.getByTitle("c.pdf"));
    expect(onNavigate).toHaveBeenCalledWith("/mock/home/c.pdf");
  });

  it("v0.42 嗅探命中的未知类型图片：与原生图片同款缩略图 tile（w-20）", async () => {
    const unknown = entry("photo", { extension: "" });
    mockProbe.mockResolvedValue({ kind: "image", format: "png" });
    await probeFile(unknown); // 预热会话缓存（等价 App 侧懒收录路径的产物）
    render(<BrowseMode list={[unknown]} primaryPath={null} onNavigate={vi.fn()} {...base} />);
    const tile = screen.getByTestId("browse-mode").querySelector('button[title="photo"]');
    expect(tile).not.toBeNull();
    expect(tile!.className).toContain("w-20");
  });
});

describe("BrowseMode 顶栏工具条与专属快捷键（v0.54.1）", () => {
  beforeEach(() => {
    mockProbe.mockReset();
  });

  it("顶栏 9 钮齐备（旋转/翻转/四适配模式/相册面板；全屏钮已移除）", () => {
    setup([entry("a.png")]);
    expect(screen.getByTestId("browse-toolbar").getAttribute("data-kind")).toBe("image");
    for (const title of [
      "左转90°",
      "右转90°",
      "水平翻转",
      "垂直翻转",
      "适配窗口",
      "填满窗口",
      "适配高度",
      "适配宽度",
      "相册面板",
    ]) {
      expect(screen.getByTitle(title)).toBeTruthy();
    }
    expect(screen.queryByTitle("全屏")).toBeNull();
  });

  it("header 三栏网格：工具条位于独立中栏（不随文件名长短漂移）", () => {
    const strip = render(<BrowseMode list={[entry("a.png")]} primaryPath={null} onNavigate={vi.fn()} {...base} />);
    const header = strip.container.querySelector("header");
    expect(header?.className).toContain("grid-cols-[1fr_auto_1fr]");
  });

  it("数字键切换适配模式（1 实际大小 / 2 宽 / 3 高 / 5 窗口 / 6 填满），高亮随动", () => {
    setup([entry("a.png")]);
    const fitBtn = (title: string) => screen.getByTitle(title);
    expect(fitBtn("适配窗口").className).toContain("bg-primary/25");
    fireEvent.keyDown(window, { key: "6" });
    expect(fitBtn("填满窗口").className).toContain("bg-primary/25");
    expect(fitBtn("适配窗口").className).not.toContain("bg-primary/25");
    fireEvent.keyDown(window, { key: "3" });
    expect(fitBtn("适配高度").className).toContain("bg-primary/25");
    fireEvent.keyDown(window, { key: "5" });
    expect(fitBtn("适配窗口").className).toContain("bg-primary/25");
    fireEvent.keyDown(window, { key: "1" });
    // actual 模式无高亮钮（100% 键在浏览模式不展示），但其他钮全部退高亮
    expect(fitBtn("适配窗口").className).not.toContain("bg-primary/25");
  });

  it("G 开关相册面板（缩略图条显隐）", () => {
    setup([entry("a.png"), entry("b.png")]);
    expect(screen.getByTestId("browse-mode").querySelector('button[title="a.png"]')).not.toBeNull();
    fireEvent.keyDown(window, { key: "G" });
    expect(screen.getByTestId("browse-mode").querySelector('button[title="a.png"]')).toBeNull();
    fireEvent.keyDown(window, { key: "G" });
    expect(screen.getByTestId("browse-mode").querySelector('button[title="a.png"]')).not.toBeNull();
  });

  it("Ctrl+←/→ 旋转后普通 ←/→ 仍可切换图片（不互相破坏）", () => {
    const { onNavigate } = setup([entry("a.png"), entry("b.png")], "/mock/home/a.png");
    fireEvent.keyDown(window, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onNavigate).toHaveBeenCalledWith("/mock/home/b.png");
  });

  it("v0.55 非图片类型不出图片工具条：文本/文档/表格 data-kind 正确且容器内无按钮", () => {
    const cases: [string, string][] = [
      ["a.md", "text"],
      ["c.pdf", "doc"],
      ["d.xlsx", "sheet"],
    ];
    for (const [name, kind] of cases) {
      const { unmount } = render(
        <BrowseMode list={[entry(name)]} primaryPath={null} onNavigate={vi.fn()} {...base} />,
      );
      const bar = screen.getByTestId("browse-toolbar");
      expect(bar.getAttribute("data-kind"), name).toBe(kind);
      expect(bar.querySelector("button"), name).toBeNull();
      expect(screen.queryByTitle("左转90°"), name).toBeNull();
      expect(screen.queryByTitle("相册面板"), name).toBeNull();
      unmount();
    }
  });

  it("v0.55 表格跟随应用主题：浅色不强制深色、深色自动切深，黑色外壳保留", async () => {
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
    document.documentElement.classList.remove("dark");
    const light = render(
      <BrowseMode
        list={[entry("d.xlsx")]}
        primaryPath="/mock/home/d.xlsx"
        onNavigate={vi.fn()}
        {...base}
      />,
    );
    const lightSheet = await screen.findByTestId("preview-sheet");
    // auto：不写 data-mode，浅/深交给 html.dark 的 CSS 变量
    expect(lightSheet.getAttribute("data-mode")).toBeNull();
    expect(screen.getByTestId("sheet-theme-toggle").getAttribute("title")).toContain("深色");
    expect(screen.getByTestId("browse-mode").className).toContain("bg-black/90");
    light.unmount();

    document.documentElement.classList.add("dark");
    const dark = render(
      <BrowseMode
        list={[entry("d.xlsx")]}
        primaryPath="/mock/home/d.xlsx"
        onNavigate={vi.fn()}
        {...base}
      />,
    );
    const darkSheet = await screen.findByTestId("preview-sheet");
    expect(darkSheet.getAttribute("data-mode")).toBeNull();
    expect(screen.getByTestId("sheet-theme-toggle").getAttribute("title")).toContain("浅色");
    dark.unmount();
    document.documentElement.classList.remove("dark");
  });

  it("v0.55 非图片类型：图片专属键不吞导航；Ctrl+←→ 不旋转；G 仍可开关缩略图条", () => {
    const { onNavigate } = setup([entry("a.md"), entry("b.md")], "/mock/home/a.md");
    // 数字键（适配模式）与 h/v（翻转）在文本类型无副作用、不阻断后续导航
    fireEvent.keyDown(window, { key: "6" });
    fireEvent.keyDown(window, { key: "h" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onNavigate).toHaveBeenCalledWith("/mock/home/b.md");
    // Ctrl+→:文本类型不触发旋转（onNavigate 也不动）
    const calls = onNavigate.mock.calls.length;
    fireEvent.keyDown(window, { key: "ArrowRight", ctrlKey: true });
    expect(onNavigate.mock.calls.length).toBe(calls);
    // G 全类型可用:缩略图条仍能收起/展开
    expect(screen.getByTestId("browse-mode").querySelector('button[title="a.md"]')).not.toBeNull();
    fireEvent.keyDown(window, { key: "G" });
    expect(screen.getByTestId("browse-mode").querySelector('button[title="a.md"]')).toBeNull();
  });

  it("F11 / − / + 按键不抛错（全屏 web 兜底、缩放下限钳 1）", () => {
    setup([entry("a.png")]);
    expect(() => {
      fireEvent.keyDown(window, { key: "F11" });
      fireEvent.keyDown(window, { key: "-" });
      fireEvent.keyDown(window, { key: "+" });
    }).not.toThrow();
  });
});

describe("BrowseMode 滚轮翻页（v0.73.1）", () => {
  beforeEach(() => {
    mockProbe.mockReset();
  });

  it("中央展示区普通滚轮：图片/文本/文档均翻页，向下下一项、向上上一项", () => {
    const cases: [string, string][] = [
      ["a.png", "b.png"],
      ["a.md", "b.md"],
      ["a.pdf", "b.pdf"],
    ];
    for (const [first, second] of cases) {
      const list = [entry(first), entry(second)];
      const down = setup(list, `/mock/home/${first}`);
      fireEvent.wheel(screen.getByTestId("browse-stage"), { deltaY: 100 });
      expect(down.onNavigate, first).toHaveBeenCalledWith(`/mock/home/${second}`);
      down.unmount();
    }
  });

  it("向上滚轮切上一项；首尾不循环不调用 onNavigate", () => {
    const up = setup([entry("a.png"), entry("b.png")], "/mock/home/b.png");
    fireEvent.wheel(screen.getByTestId("browse-stage"), { deltaY: -100 });
    expect(up.onNavigate).toHaveBeenCalledWith("/mock/home/a.png");
  });

  it("首项向上 / 末项向下不越界", () => {
    const first = setup([entry("a.png"), entry("b.png")], "/mock/home/a.png");
    fireEvent.wheel(screen.getByTestId("browse-stage"), { deltaY: -100 });
    expect(first.onNavigate).not.toHaveBeenCalled();
    first.unmount();

    const last = setup([entry("a.png"), entry("b.png")], "/mock/home/b.png");
    fireEvent.wheel(screen.getByTestId("browse-stage"), { deltaY: 100 });
    expect(last.onNavigate).not.toHaveBeenCalled();
  });

  it("Ctrl+滚轮不翻页；顶栏与缩略图条上的滚轮不翻页", () => {
    const { onNavigate } = setup([entry("a.png"), entry("b.png")], "/mock/home/a.png");
    const stage = screen.getByTestId("browse-stage");
    fireEvent.wheel(stage, { deltaY: 100, ctrlKey: true });
    expect(onNavigate).not.toHaveBeenCalled();

    const header = screen.getByTestId("browse-mode").querySelector("header")!;
    fireEvent.wheel(header, { deltaY: 100 });
    fireEvent.wheel(screen.getByTitle("b.png"), { deltaY: 100 });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("一次手势只翻一页（惯性连续滚轮在静止前不再触发）", () => {
    const { onNavigate } = setup(
      [entry("a.png"), entry("b.png"), entry("c.png")],
      "/mock/home/a.png",
    );
    const stage = screen.getByTestId("browse-stage");
    fireEvent.wheel(stage, { deltaY: 100 });
    fireEvent.wheel(stage, { deltaY: 100 });
    fireEvent.wheel(stage, { deltaY: 100 });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("/mock/home/b.png");
  });

  it("index 变化清空未触发累计量，避免键盘切换后残留导致误翻页", () => {
    const onNavigate = vi.fn();
    const list = [entry("a.png"), entry("b.png"), entry("c.png")];
    const { rerender } = render(
      <BrowseMode list={list} primaryPath="/mock/home/a.png" onNavigate={onNavigate} {...base} />,
    );
    const stage = screen.getByTestId("browse-stage");
    fireEvent.wheel(stage, { deltaY: 30 });
    // 未到阈值不翻页；切到 b.png 后累计量清零
    expect(onNavigate).not.toHaveBeenCalled();
    rerender(<BrowseMode list={list} primaryPath="/mock/home/b.png" onNavigate={onNavigate} {...base} />);
    const stageAfter = screen.getByTestId("browse-stage");
    fireEvent.wheel(stageAfter, { deltaY: 30 });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
