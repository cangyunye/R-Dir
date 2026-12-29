import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { clearTextPreviewCache } from "@/lib/preview-cache";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PreviewBody } from "./PreviewBody";
import { probeLocalFile, readTextFile, xmlOutline, zipList } from "@/lib/api";
import type { FileEntry } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  probeLocalFile: vi.fn(),
  xmlOutline: vi.fn(),
  previewData: vi.fn().mockResolvedValue(null),
  // v0.54 压缩包查看：ArchiveInline 列目录桩
  zipList: vi.fn().mockResolvedValue({
    kind: "zip",
    entries: [],
    totalFiles: 0,
    totalBytes: 0,
    encrypted: false,
  }),
  // 探测判文本后 TextView 还会走 readTextFile 读内容（jsdom 下原实现必然 reject）
  readTextFile: vi.fn().mockResolvedValue({
    path: "",
    localPath: "",
    isTemp: false,
    lossy: false,
    text: "payload text",
    encoding: "UTF-8",
  }),
}));
const mockProbe = vi.mocked(probeLocalFile);
const mockXml = vi.mocked(xmlOutline);
const mockRead = vi.mocked(readTextFile);
const mockZipList = vi.mocked(zipList);

function entry(path: string, over: Partial<FileEntry> = {}): FileEntry {
  const name = path.replace(/\/+$/, "").split("/").pop() ?? path;
  return {
    name,
    path,
    is_dir: false,
    is_symlink: false,
    size: 2048,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: name.split(".").pop() ?? "",
    ...over,
  };
}

afterEach(() => clearTextPreviewCache());

describe("PreviewBody 信息卡：远程文件（v0.31.1）", () => {
  it("SFTP 文件：提示可下载到本地（双击），并给「下载到本地并打开」按钮走同一链路", () => {
    const onOpenExternal = vi.fn();
    render(
      <PreviewBody entry={entry("sftp://u@h:22/srv/report.pdf")} onOpenExternal={onOpenExternal} />,
    );
    const card = screen.getByTestId("preview-info");
    expect(card.textContent).toContain("下载到本地");
    expect(card.textContent).toContain("双击");
    expect(card.textContent).not.toContain("暂不支持内容预览");
    fireEvent.click(screen.getByTestId("preview-remote-open"));
    expect(onOpenExternal).toHaveBeenCalledWith("sftp://u@h:22/srv/report.pdf");
  });

  it("HTTP 文件：提示用浏览器打开", () => {
    const onOpenExternal = vi.fn();
    render(
      <PreviewBody entry={entry("http://h:8082/docs/a.zip")} onOpenExternal={onOpenExternal} />,
    );
    expect(screen.getByTestId("preview-info").textContent).toContain("浏览器");
    fireEvent.click(screen.getByTestId("preview-remote-open"));
    expect(onOpenExternal).toHaveBeenCalledWith("http://h:8082/docs/a.zip");
  });

  it("远程目录 / 未传回调时不出现按钮；本地不支持类型文案不变", () => {
    render(<PreviewBody entry={entry("sftp://u@h:22/srv/dir", { is_dir: true })} />);
    expect(screen.queryByTestId("preview-remote-open")).toBeNull();
    render(<PreviewBody entry={entry("sftp://u@h:22/srv/x.bin")} />);
    expect(screen.queryByTestId("preview-remote-open")).toBeNull();
    // 本地 zip（archive 桶）仍同步 info；未知类型（v0.42 text-probe）见下方 describe
    render(<PreviewBody entry={entry("/mock/home/x.zip")} onOpenExternal={vi.fn()} />);
    expect(screen.getAllByTestId("preview-info").at(-1)?.textContent).toContain("此类型暂不支持预览");
    expect(screen.queryByTestId("preview-remote-open")).toBeNull();
  });
});

describe("PreviewBody 未知类型试探（v0.42 text-probe → TextProbe 探测路由）", () => {
  beforeEach(() => {
    mockProbe.mockReset();
  });

  it("探测判二进制 → 回退「疑似二进制」信息卡（不发文本读取）", async () => {
    // 探测缓存是模块级（跨用例共享）：每个用例独立路径避免串味
    mockProbe.mockResolvedValueOnce({ kind: "binary" });
    render(<PreviewBody entry={entry("/mock/home/p-bin")} onOpenExternal={vi.fn()} />);
    const card = await screen.findByTestId("preview-info");
    expect(card.textContent).toContain("疑似二进制文件");
    expect(card.textContent).toContain("p-bin");
    expect(mockProbe).toHaveBeenCalledWith("/mock/home/p-bin");
  });

  it("探测判文本 → 文本视图 + 试探横幅", async () => {
    mockProbe.mockResolvedValueOnce({
      kind: "text",
      path: "/mock/home/p-text",
      localPath: "",
      isTemp: false,
      lossy: false,
      text: "payload text",
      encoding: "UTF-8",
    });
    render(<PreviewBody entry={entry("/mock/home/p-text")} />);
    const view = await screen.findByTestId("preview-text");
    expect(view.textContent).toContain("payload text");
    expect(view.textContent).toContain("未知类型");
  });

  it("探测判图片 → 原图查看器（jsdom 解码失败走 fallback 疑似二进制卡）", async () => {
    mockProbe.mockResolvedValueOnce({ kind: "image", format: "png" });
    render(<PreviewBody entry={entry("/mock/home/p-img")} onOpenExternal={vi.fn()} />);
    const card = await screen.findByTestId("preview-info");
    expect(card.textContent).toContain("疑似二进制");
  });

  it("探测判超大（非图片超 8MB）→ 默认信息卡", async () => {
    mockProbe.mockResolvedValueOnce({ kind: "oversized" });
    render(<PreviewBody entry={entry("/mock/home/p-huge", { size: 9 * 1024 * 1024 })} />);
    const card = await screen.findByTestId("preview-info");
    expect(card.textContent).toContain("此类型暂不支持预览");
  });
});

describe("PreviewBody XML 树形预览（v0.57）", () => {
  it("xml → XmlView；8MB 以上回信息卡（不发解析）", async () => {
    mockXml.mockResolvedValueOnce({
      root: {
        tag: "manifest",
        attrs: [],
        text: "",
        line: 1,
        children: [],
      },
      nodeCount: 1,
      truncated: false,
      encoding: "UTF-8",
      lossy: false,
    });
    render(<PreviewBody entry={entry("/mock/xml/a.xml")} />);
    await waitFor(() => expect(screen.getByTestId("preview-xml")).toBeTruthy());
    expect(mockXml).toHaveBeenCalledWith("/mock/xml/a.xml");
  });

  it("xml 超过 8MB → InfoCard，不调用 xml_outline", () => {
    render(<PreviewBody entry={entry("/mock/xml/big.xml", { size: 9 * 1024 * 1024 })} />);
    expect(screen.getByTestId("preview-info")).toBeTruthy();
    expect(mockXml).not.toHaveBeenCalled();
  });
});

describe("PreviewBody JSON 树形预览（v0.58）", () => {
  it("json → JsonView；读取文件并渲染键", async () => {
    mockRead.mockResolvedValueOnce({
      path: "/mock/home/a.json",
      localPath: "/mock/home/a.json",
      isTemp: false,
      lossy: false,
      text: '{"name":"r-dir","n":1}',
      encoding: "UTF-8",
    });
    render(<PreviewBody entry={entry("/mock/home/a.json")} />);
    await waitFor(() => expect(screen.getByTestId("preview-json")).toBeTruthy());
    expect(mockRead).toHaveBeenCalledWith("/mock/home/a.json");
    await waitFor(() => expect(screen.getByText("name")).toBeTruthy());
  });

  it("json 超过 2MB → InfoCard，不读取文件", () => {
    mockRead.mockClear();
    render(<PreviewBody entry={entry("/mock/home/big.json", { size: 3 * 1024 * 1024 })} />);
    expect(screen.getByTestId("preview-info")).toBeTruthy();
    expect(mockRead).not.toHaveBeenCalled();
  });
});

describe("PreviewBody YAML / TOML 树形预览（v0.61）", () => {
  it("yaml → YamlView；读取文件并渲染键", async () => {
    mockRead.mockResolvedValueOnce({
      path: "/mock/home/a.yaml",
      localPath: "/mock/home/a.yaml",
      isTemp: false,
      lossy: false,
      text: "name: r-dir\nserver:\n  port: 8080\n",
      encoding: "UTF-8",
    });
    render(<PreviewBody entry={entry("/mock/home/a.yaml")} />);
    await waitFor(() => expect(screen.getByTestId("preview-yaml")).toBeTruthy());
    expect(mockRead).toHaveBeenCalledWith("/mock/home/a.yaml");
    await waitFor(() => expect(screen.getByText("name")).toBeTruthy());
  });

  it("toml → TomlView；读取文件并渲染键", async () => {
    mockRead.mockResolvedValueOnce({
      path: "/mock/home/Cargo.toml",
      localPath: "/mock/home/Cargo.toml",
      isTemp: false,
      lossy: false,
      text: 'name = "r-dir"\n[server]\nport = 8080\n',
      encoding: "UTF-8",
    });
    render(<PreviewBody entry={entry("/mock/home/Cargo.toml")} />);
    await waitFor(() => expect(screen.getByTestId("preview-toml")).toBeTruthy());
    expect(mockRead).toHaveBeenCalledWith("/mock/home/Cargo.toml");
    await waitFor(() => expect(screen.getByText("server")).toBeTruthy());
  });

  it("yaml / toml 超过 2MB → InfoCard，不读取文件", () => {
    mockRead.mockClear();
    render(<PreviewBody entry={entry("/mock/home/big.yaml", { size: 3 * 1024 * 1024 })} />);
    expect(screen.getByTestId("preview-info")).toBeTruthy();
    render(<PreviewBody entry={entry("/mock/home/big.toml", { size: 3 * 1024 * 1024 })} />);
    expect(screen.getAllByTestId("preview-info")).toHaveLength(2);
    expect(mockRead).not.toHaveBeenCalled();
  });
});

describe("PreviewBody 压缩包查看（v0.54 archive 分支）", () => {
  const archiveUi = {
    big: false,
    onOpenBrowse: vi.fn(),
    onConfirm: vi.fn().mockResolvedValue(true),
    onError: vi.fn(),
    onNotify: vi.fn(),
    onPickFiles: vi.fn().mockResolvedValue(null),
    onRefreshTarget: vi.fn(),
    targetDir: "/mock/home",
  };

  it("zip + 插件开启 → 小体积内嵌只读浏览器（不渲染信息卡）", async () => {
    render(<PreviewBody entry={entry("/mock/home/small.zip")} archiveUi={archiveUi} />);
    await waitFor(() => expect(document.querySelector('[data-archive-inline=""]')).toBeTruthy());
    expect(screen.queryByTestId("preview-info")).toBeNull();
    expect(screen.getByText("全部解压")).toBeTruthy();
  });

  it("zip 超 16MB → 紧凑信息 + 「打开浏览窗口」按钮回调", async () => {
    render(
      <PreviewBody
        entry={entry("/mock/home/big.zip", { size: 20 * 1024 * 1024 })}
        archiveUi={archiveUi}
      />,
    );
    const btn = (await waitFor(() => {
      const el = document.querySelector('[data-archive-open-browse=""]');
      expect(el).toBeTruthy();
      return el as HTMLElement;
    })) as unknown as HTMLElement;
    fireEvent.click(btn);
    expect(archiveUi.onOpenBrowse).toHaveBeenCalled();
    expect(screen.queryByTestId("preview-info")).toBeNull();
  });

  it("tar.gz（v0.54.1 tar 家族接入）→ 内嵌只读浏览器", async () => {
    render(
      <PreviewBody
        entry={entry("/mock/home/a.tar.gz", { extension: "gz" })}
        archiveUi={archiveUi}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-archive-inline=""]')).toBeTruthy());
    expect(screen.queryByTestId("preview-info")).toBeNull();
  });

  it("切换压缩包 → 重新挂载并按新路径列目录（不残留旧包内容）", async () => {
    const listing = (name: string) => ({
      kind: "tar",
      entries: [
        { name, isDir: false, size: 12, files: 0, modified: null, index: 0, encrypted: false },
      ],
      totalFiles: 1,
      totalBytes: 12,
      encrypted: false,
    });
    mockZipList.mockReset();
    mockZipList.mockResolvedValueOnce(listing("old.txt")).mockResolvedValueOnce(listing("new.txt"));
    const { rerender } = render(
      <PreviewBody entry={entry("/mock/home/a.tar", { extension: "tar" })} archiveUi={archiveUi} />,
    );
    await waitFor(() => expect(screen.getByText("old.txt")).toBeTruthy());
    rerender(
      <PreviewBody entry={entry("/mock/home/b.tar", { extension: "tar" })} archiveUi={archiveUi} />,
    );
    await waitFor(() => expect(screen.getByText("new.txt")).toBeTruthy());
    expect(screen.queryByText("old.txt")).toBeNull();
    expect(mockZipList).toHaveBeenCalledTimes(2);
    expect(mockZipList.mock.calls[0].slice(0, 2)).toEqual(["/mock/home/a.tar", ""]);
    expect(mockZipList.mock.calls[1].slice(0, 2)).toEqual(["/mock/home/b.tar", ""]);
    mockZipList.mockReset().mockResolvedValue({
      kind: "zip",
      entries: [],
      totalFiles: 0,
      totalBytes: 0,
      encrypted: false,
    });
  });

  it("rar（不可浏览）+ 插件开启 → 仍走信息卡", () => {
    render(
      <PreviewBody
        entry={entry("/mock/home/a.rar", { extension: "rar" })}
        archiveUi={archiveUi}
      />,
    );
    expect(screen.getByTestId("preview-info")).toBeTruthy();
    expect(document.querySelector('[data-archive-inline=""]')).toBeNull();
  });
});
