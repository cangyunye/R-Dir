import { describe, it, expect } from "vitest";
import { resolvePasteSource, samePathList, systemClipboardKey } from "./clipboard-source";
import type { ClipboardState } from "./types";
import type { ClipboardFiles } from "./api";

const A = ["C:\\Users\\me\\A.txt"];
const B = ["C:\\Users\\me\\B.txt"];
const X = ["D:\\old\\X.txt"];
const SFTP = ["sftp://me@host/srv/a.txt"];

/** 应用内复制/剪切后的快照：系统剪贴板此刻的文件列表 */
function app(op: "copy" | "cut", paths: string[], sys: ClipboardFiles | null): ClipboardState {
  return { op, paths, sysKey: systemClipboardKey(sys) };
}
function sys(paths: string[], cut: boolean | null = false): ClipboardFiles {
  return { paths, cut };
}

describe("systemClipboardKey / samePathList", () => {
  it("读不到系统剪贴板时指纹为 null（与「读到了但为空」区分）", () => {
    expect(systemClipboardKey(null)).toBeNull();
    expect(systemClipboardKey(undefined)).toBeNull();
    expect(systemClipboardKey({ paths: undefined as unknown as string[], cut: false })).toBeNull();
    expect(systemClipboardKey(sys([]))).not.toBeNull();
  });
  it("剪切语义参与指纹", () => {
    expect(systemClipboardKey(sys(A, true))).not.toBe(systemClipboardKey(sys(A, false)));
  });
  it("samePathList 逐项按序比较", () => {
    expect(samePathList([...A, ...B], [...A, ...B])).toBe(true);
    expect(samePathList([...A, ...B], [...B, ...A])).toBe(false);
    expect(samePathList(A, [])).toBe(false);
  });
});

describe("resolvePasteSource：系统剪贴板读不到", () => {
  it("退回应用内剪贴板（web 模式 / 不支持的平台）", () => {
    expect(resolvePasteSource(app("cut", A, null), null)).toEqual({
      kind: "files",
      op: "cut",
      paths: A,
      fresh: false,
    });
  });
  it("应用内也为空 → 无可粘贴", () => {
    expect(resolvePasteSource(null, null)).toEqual({ kind: "none" });
  });
});

describe("resolvePasteSource：外部复制/剪切要能粘进来", () => {
  it("应用内为空：资源管理器复制的文件 → 系统，按复制", () => {
    expect(resolvePasteSource(null, sys(B))).toEqual({
      kind: "files",
      op: "copy",
      paths: B,
      fresh: true,
    });
  });
  it("资源管理器剪切 → 按移动", () => {
    expect(resolvePasteSource(null, sys(B, true))).toMatchObject({ kind: "files", op: "cut" });
  });
  it("应用内复制过 A，之后资源管理器复制 B → 粘 B 而不是应用内记录的 A", () => {
    const st = app("copy", A, sys(A));
    expect(resolvePasteSource(st, sys(B))).toEqual({
      kind: "files",
      op: "copy",
      paths: B,
      fresh: true,
    });
  });
  it("应用内剪切过 A（置灰），之后资源管理器剪切 B → 粘 B 且按移动", () => {
    const st = app("cut", A, sys(A, true));
    expect(resolvePasteSource(st, sys(B, true))).toEqual({
      kind: "files",
      op: "cut",
      paths: B,
      fresh: true,
    });
  });
  it("同一批文件：应用内是复制，资源管理器后来剪切 → 按资源管理器的移动", () => {
    const st = app("copy", A, sys(A));
    expect(resolvePasteSource(st, sys(A, true))).toMatchObject({ kind: "files", op: "cut" });
  });
});

describe("resolvePasteSource：系统剪贴板没被别的应用动过", () => {
  it("应用内复制，系统还是写入的那份 → 用应用内", () => {
    const st = app("copy", A, sys(A));
    expect(resolvePasteSource(st, sys(A))).toEqual({
      kind: "files",
      op: "copy",
      paths: A,
      fresh: false,
    });
  });
  it("应用内剪切，系统还是写入的那份（带剪切标志）→ 用应用内", () => {
    const st = app("cut", A, sys(A, true));
    expect(resolvePasteSource(st, sys(A, true))).toMatchObject({ op: "cut", fresh: false });
  });
  it("应用内写系统剪贴板失败（系统里是更早的外部文件 X）→ 仍用应用内", () => {
    const st = app("copy", A, sys(X));
    expect(resolvePasteSource(st, sys(X))).toMatchObject({ op: "copy", paths: A, fresh: false });
  });
  it("SFTP 复制只占应用内剪贴板：系统里更早的本地文件列表 X 不会顶掉它", () => {
    const st = app("copy", SFTP, sys(X));
    expect(resolvePasteSource(st, sys(X))).toMatchObject({ paths: SFTP, fresh: false });
  });
  it("SFTP 复制之后资源管理器复制了 Y → 以系统为准", () => {
    const st = app("copy", SFTP, sys(X));
    expect(resolvePasteSource(st, sys(B))).toMatchObject({ paths: B, fresh: true });
  });
});

describe("resolvePasteSource：系统里没有文件列表", () => {
  it("被文本覆盖：沿用应用内剪贴板（应用内复制不受之后复制文本影响）", () => {
    const st = app("copy", A, sys(A));
    expect(resolvePasteSource(st, sys([]))).toMatchObject({ op: "copy", paths: A, fresh: false });
  });
  it("应用内也为空 → 无可粘贴", () => {
    expect(resolvePasteSource(null, sys([]))).toEqual({ kind: "none" });
  });
});

describe("resolvePasteSource：macOS 系统剪贴板不表达剪切（cut=null）", () => {
  it("快照一致 → 应用内剪切仍按移动", () => {
    const st = app("cut", A, sys(A, null));
    expect(resolvePasteSource(st, sys(A, null))).toMatchObject({ op: "cut", fresh: false });
  });
  it("快照对不上但同一批路径 → 沿用应用内剪切语义", () => {
    const st: ClipboardState = { op: "cut", paths: A, sysKey: null };
    expect(resolvePasteSource(st, sys(A, null))).toMatchObject({ kind: "files", op: "cut" });
  });
  it("Finder 里复制了别的文件 → 按复制", () => {
    const st = app("cut", A, sys(A, null));
    expect(resolvePasteSource(st, sys(B, null))).toMatchObject({ op: "copy", paths: B, fresh: true });
  });
});

describe("resolvePasteSource：快照还没拍完", () => {
  it("sysKey 未定且系统里就是这批文件 → 以系统为准，结果等价", () => {
    const st: ClipboardState = { op: "cut", paths: A, sysKey: undefined };
    expect(resolvePasteSource(st, sys(A, true))).toMatchObject({ op: "cut", paths: A, fresh: true });
  });
});
