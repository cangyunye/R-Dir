import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { NativeFileIcon, setNativeIconsEnabled } from "./NativeFileIcon";
import { nativeIconGet } from "@/lib/api";
import type { FileEntry } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  nativeIconGet: vi.fn(),
}));
const mockGet = vi.mocked(nativeIconGet);

function entry(over: Partial<FileEntry> = {}): FileEntry {
  return {
    name: "报告.docx",
    path: "/mock/home/报告.docx",
    is_dir: false,
    is_symlink: false,
    size: 100,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: "docx",
    ...over,
  };
}

/** 内置兜底断言:不存在 data: 原生图标图(资产 PNG/lucide svg 均算兜底) */
function expectFallback(container: HTMLElement) {
  expect(container.querySelector("img[src^='data:']")).toBeNull();
}

describe("NativeFileIcon 系统原生文件图标(v0.55)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setNativeIconsEnabled(true); // 复位模块级开关缓存
  });

  it("取到关联图标 → 渲染 data URL 图片", async () => {
    mockGet.mockResolvedValue("data:image/png;base64,AAA");
    const { container } = render(<NativeFileIcon entry={entry({ extension: "docx" })} size={16} />);
    await waitFor(() =>
      expect(container.querySelector("img[src^='data:image/png;base64']")).toBeTruthy(),
    );
    expect(mockGet).toHaveBeenCalledWith("docx", null, 32);
  });

  it("无关联/失败(null)→ 回退内置图标且本实例不再请求", async () => {
    // 独立扩展名,避免与其他用例共享模块级 LRU
    mockGet.mockResolvedValue(null);
    const { container } = render(<NativeFileIcon entry={entry({ extension: "odp", name: "a.odp", path: "/mock/a.odp" })} size={16} />);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expectFallback(container);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it("目录直接内置图标,不发起提取", () => {
    mockGet.mockResolvedValue(null);
    const { container } = render(
      <NativeFileIcon entry={entry({ name: "docs", path: "/mock/docs", extension: "", is_dir: true })} size={16} />,
    );
    expect(mockGet).not.toHaveBeenCalled();
    expectFallback(container);
  });

  it("关闭设置开关 → 不发起提取,恒内置", () => {
    setNativeIconsEnabled(false);
    mockGet.mockResolvedValue("data:image/png;base64,AAA");
    const { container } = render(<NativeFileIcon entry={entry({ extension: "pptx", name: "a.pptx", path: "/mock/a.pptx" })} size={16} />);
    expect(mockGet).not.toHaveBeenCalled();
    expectFallback(container);
  });

  it("同扩展名不同 mtime 共享缓存 key → 只发起一次提取", async () => {
    mockGet.mockResolvedValue("data:image/png;base64,KEY");
    const { container } = render(
      <>
        <NativeFileIcon entry={entry({ name: "a.xlsx", path: "/mock/a.xlsx", extension: "xlsx", modified: 1700000000001 })} size={16} />
        <NativeFileIcon entry={entry({ name: "b.xlsx", path: "/mock/b.xlsx", extension: "xlsx", modified: 1700000000002 })} size={16} />
      </>,
    );
    await waitFor(() =>
      expect(container.querySelectorAll("img[src^='data:image/png;base64']").length).toBe(2),
    );
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it("exe 走每文件路径提取(path 入参)", async () => {
    mockGet.mockResolvedValue("data:image/png;base64,EXE");
    const { container } = render(
      <NativeFileIcon entry={entry({ name: "app.exe", path: "/mock/app.exe", extension: "exe" })} size={16} />,
    );
    await waitFor(() =>
      expect(container.querySelector("img[src^='data:image/png;base64']")).toBeTruthy(),
    );
    expect(mockGet).toHaveBeenCalledWith("exe", "/mock/app.exe", 32);
  });
});
