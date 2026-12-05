import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ZipBrowseDialog, zipAddr } from "./ZipBrowseDialog";
import {
  zipList,
  zipReadFile,
  extractArchive,
  zipDeleteEntries,
  zipAddFiles,
  type ZipListing,
} from "@/lib/api";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  zipList: vi.fn(),
  zipReadFile: vi.fn(),
  extractArchive: vi.fn(),
  zipDeleteEntries: vi.fn(),
  zipAddFiles: vi.fn(),
}));

const mockList = vi.mocked(zipList);
const mockRead = vi.mocked(zipReadFile);
const mockExtract = vi.mocked(extractArchive);
const mockDelete = vi.mocked(zipDeleteEntries);
const mockAdd = vi.mocked(zipAddFiles);

const entry = (name: string, over: Partial<ZipListing["entries"][number]> = {}): ZipListing["entries"][number] => ({
  name,
  isDir: false,
  size: 10,
  files: 0,
  modified: null,
  index: 1,
  encrypted: false,
  ...over,
});

const rootListing: ZipListing = {
  kind: "zip",
  entries: [entry("docs", { isDir: true, size: 12, files: 2, index: 0 }), entry("a.txt")],
  totalFiles: 2,
  totalBytes: 22,
  encrypted: false,
};

function uiStub() {
  return {
    onConfirm: vi.fn().mockResolvedValue(true),
    onError: vi.fn(),
    onNotify: vi.fn(),
    onPickFiles: vi.fn().mockResolvedValue(null),
    onRefreshTarget: vi.fn(),
    targetDir: "/mock/home",
  };
}

function setup(overrides: Partial<{ ui: ReturnType<typeof uiStub> }> = {}) {
  const ui = overrides.ui ?? uiStub();
  const onClose = vi.fn();
  render(<ZipBrowseDialog req={{ path: "/mock/home/t.zip" }} ui={ui} onClose={onClose} />);
  return { ui, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue(rootListing);
});

describe("ZipBrowseDialog（v0.54 压缩包查看窗口）", () => {
  it("zip:// 寻址：根列表渲染（目录聚合行/文件行），点目录进入子目录", async () => {
    setup();
    expect(document.querySelector('[data-zip-browse=""]')).toBeTruthy();
    await screen.findByText("docs");
    expect(screen.getByText("a.txt")).toBeTruthy();
    // 进入 docs：zipList 收到子目录路径
    mockList.mockResolvedValueOnce({
      ...rootListing,
      kind: "zip",
      entries: [entry("a.txt")],
    });
    fireEvent.click(screen.getByText("docs"));
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith("/mock/home/t.zip", "docs", undefined));
  });

  it("点文件选中并内嵌预览：zipReadFile 按索引读取，文本渲染进右栏", async () => {
    mockRead.mockResolvedValue({ base64: btoa("hello zip"), size: 9, truncated: false });
    setup();
    await screen.findByText("a.txt");
    fireEvent.click(screen.getByText("a.txt"));
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/mock/home/t.zip", 1, undefined));
    await screen.findByTestId("zip-entry-text");
    expect(screen.getByTestId("zip-entry-text").textContent).toBe("hello zip");
  });

  it("解压选中：extractArchive 收到 only 条目名，成功后刷新目标窗格", async () => {
    mockExtract.mockResolvedValue({ dest: "/mock/home/a.txt", files: 1, skipped: 0, bytes: 10 });
    const { ui } = setup();
    await screen.findByText("a.txt");
    fireEvent.click(screen.getByText("a.txt"));
    await screen.findByTestId("zip-entry-text");
    fireEvent.click(screen.getByText("解压选中"));
    await waitFor(() =>
      expect(mockExtract).toHaveBeenCalledWith("/mock/home/t.zip", "/mock/home", "smart", undefined, false, ["a.txt"]),
    );
    await waitFor(() => expect(ui.onRefreshTarget).toHaveBeenCalled());
    expect(ui.onNotify).toHaveBeenCalled();
  });

  it("删除：确认后 zipDeleteEntries 收到选中名并重载当前目录", async () => {
    mockDelete.mockResolvedValue({ removed: 1 });
    const { ui } = setup();
    await screen.findByText("a.txt");
    fireEvent.click(screen.getByText("a.txt"));
    await screen.findByTestId("zip-entry-text");
    fireEvent.click(screen.getByText("删除"));
    await waitFor(() => expect(ui.onConfirm).toHaveBeenCalled());
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith("/mock/home/t.zip", ["a.txt"], undefined),
    );
    // 删除后重载当前目录（zipList 第二次调用）
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    expect(ui.onNotify).toHaveBeenCalled();
  });

  it("AES 加密包：列表 NEED_PASSWORD → 密码行，输入密码带密码重列", async () => {
    mockList
      .mockRejectedValueOnce("NEED_PASSWORD")
      .mockResolvedValue({ ...rootListing, encrypted: true });
    setup();
    const pw = (await waitFor(() => {
      const el = document.querySelector('[data-zip-password=""]');
      expect(el).toBeTruthy();
      return el as HTMLElement;
    })) as unknown as HTMLElement;
    fireEvent.change(pw, { target: { value: "secret" } });
    fireEvent.keyDown(pw, { key: "Enter" });
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith("/mock/home/t.zip", "", "secret"),
    );
  });

  it("Esc 关闭（栈顶守卫交给 modal-stack，jsdom 下视为栈顶）", async () => {
    const { onClose } = setup();
    await screen.findByText("a.txt");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("zipAddr 拼接：根不带尾斜杠，子目录带内部路径", () => {
    expect(zipAddr("C:/x/t.zip", "")).toBe("zip://C:/x/t.zip");
    expect(zipAddr("C:/x/t.zip", "docs/sub")).toBe("zip://C:/x/t.zip/docs/sub");
  });

  it("添加文件：无撞名直接 zipAddFiles；撞名先确认再覆盖重发", async () => {
    mockAdd
      .mockResolvedValueOnce({ added: 0, conflicts: ["docs/new.txt"] })
      .mockResolvedValueOnce({ added: 1, conflicts: [] });
    const ui = uiStub();
    ui.onPickFiles.mockResolvedValue(["/mock/home/new.txt"]);
    render(<ZipBrowseDialog req={{ path: "/mock/home/t.zip" }} ui={ui} onClose={vi.fn()} />);
    await screen.findByText("docs");
    fireEvent.click(screen.getByText("添加文件"));
    await waitFor(() =>
      expect(mockAdd).toHaveBeenNthCalledWith(1, "/mock/home/t.zip", "", ["/mock/home/new.txt"], false, undefined),
    );
    await waitFor(() => expect(ui.onConfirm).toHaveBeenCalled());
    await waitFor(() =>
      expect(mockAdd).toHaveBeenNthCalledWith(2, "/mock/home/t.zip", "", ["/mock/home/new.txt"], true, undefined),
    );
    expect(ui.onNotify).toHaveBeenCalled();
  });
});
