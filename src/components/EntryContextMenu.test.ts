import { describe, it, expect } from "vitest";
import { adminRunVisible, quickToolsForEntry } from "./EntryContextMenu";
import type { QuickToolItem } from "@/lib/openerApi";

const tool = (id: string, name = id): QuickToolItem => ({
  id,
  name,
  exec: `/mock/${id}`,
  args: "",
  detected: true,
});

const tools = [tool("vscode", "Visual Studio Code"), tool("imageglass", "ImageGlass")];
const entry = (extension: string, is_dir = false) => ({
  is_dir,
  extension,
  is_symlink: false,
});

describe("quickToolsForEntry（v0.55 常用条按类型过滤）", () => {
  it("文本 / 代码 / 目录保留全部工具（含 VSCode 磁贴）", () => {
    for (const ext of ["txt", "md", "rs", "json", "yml", ""]) {
      expect(quickToolsForEntry(tools, entry(ext)).map((t) => t.id)).toEqual([
        "vscode",
        "imageglass",
      ]);
    }
    expect(quickToolsForEntry(tools, entry("", true)).map((t) => t.id)).toEqual([
      "vscode",
      "imageglass",
    ]);
  });

  it("xlsx / docx / zip / 图片只过滤 VSCode，其余工具照常", () => {
    for (const ext of ["xlsx", "docx", "pptx", "zip", "png", "pdf", "exe"]) {
      expect(quickToolsForEntry(tools, entry(ext)).map((t) => t.id)).toEqual(["imageglass"]);
    }
  });

  it("CSV / SVG 是纯文本，VSCode 磁贴保留", () => {
    expect(quickToolsForEntry(tools, entry("csv")).map((t) => t.id)).toEqual([
      "vscode",
      "imageglass",
    ]);
    expect(quickToolsForEntry(tools, entry("svg")).map((t) => t.id)).toEqual([
      "vscode",
      "imageglass",
    ]);
  });

  it("仅有 VSCode 一个工具时，二进制条目过滤后为空（调用方据此整条不渲染）", () => {
    expect(quickToolsForEntry([tool("vscode")], entry("xlsx"))).toEqual([]);
  });
});

// ---- v0.63 右键「以管理员身份运行」显隐 ----
describe("adminRunVisible（v0.63 提权入口）", () => {
  const local = (extension: string, is_dir = false, path = `/mock/${extension || "noext"}`) => ({
    is_dir,
    extension,
    path,
  });

  it("未提权一律不显示（前提是 R-Dir 以管理员启动）", () => {
    for (const ext of ["exe", "bat", "cmd", "com", "msi"]) {
      expect(adminRunVisible(false, local(ext))).toBe(false);
    }
  });

  it("提权后仅本地可执行文件显示（大小写不敏感）", () => {
    for (const ext of ["exe", "EXE", "bat", "cmd", "com", "msi"]) {
      expect(adminRunVisible(true, local(ext))).toBe(true);
    }
    for (const ext of ["txt", "ps1", "lnk", "xlsx", ""]) {
      expect(adminRunVisible(true, local(ext))).toBe(false);
    }
    expect(adminRunVisible(true, local("exe", true))).toBe(false);
  });

  it("远程路径不显示", () => {
    for (const path of ["sftp://u@h/a.exe", "nfs://h/a.exe", "http://h/a.exe"]) {
      expect(adminRunVisible(true, local("exe", false, path))).toBe(false);
    }
  });
});
