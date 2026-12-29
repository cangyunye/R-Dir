import { describe, it, expect } from "vitest";
import { resolveDragOp } from "./drag-op";

describe("resolveDragOp", () => {
  it("本地 → 本地：默认移动（剪切），按住 Alt 复制", () => {
    expect(resolveDragOp(["/mock/home/a.txt"], "/mock/home/Documents", false)).toBe("move");
    expect(resolveDragOp(["/mock/home/a.txt"], "/mock/home/Documents", true)).toBe("copy");
    expect(resolveDragOp(["C:\\data\\a.txt"], "D:\\backup", false)).toBe("move");
  });

  it("本地 ↔ SFTP：始终复制语义（上传/下载不删源）", () => {
    expect(resolveDragOp(["/mock/home/a.txt"], "sftp://u@h:22/remote", false)).toBe("copy");
    expect(resolveDragOp(["/mock/home/a.txt"], "sftp://u@h:22/remote", true)).toBe("copy");
    expect(resolveDragOp(["sftp://u@h:22/remote/a.txt"], "/mock/home", false)).toBe("copy");
    expect(resolveDragOp(["sftp://u@h:22/remote/a.txt"], "/mock/home", true)).toBe("copy");
  });

  it("SFTP → SFTP：默认复制，按住 Alt 才移动（保留同服务器 move 能力）", () => {
    expect(resolveDragOp(["sftp://u@h:22/remote/a.txt"], "sftp://u@h:22/other", false)).toBe("copy");
    expect(resolveDragOp(["sftp://u@h:22/remote/a.txt"], "sftp://u@h:22/other", true)).toBe("move");
  });

  it("尚未命中落点时按源类型给临时操作", () => {
    expect(resolveDragOp(["/mock/home/a.txt"], null, false)).toBe("move");
    expect(resolveDragOp(["/mock/home/a.txt"], null, true)).toBe("copy");
    expect(resolveDragOp(["sftp://u@h:22/remote/a.txt"], null, false)).toBe("copy");
  });
});
