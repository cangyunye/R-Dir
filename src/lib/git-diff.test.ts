import { describe, expect, it } from "vitest";
import { isBinaryPatch, parsePatch, tokenizeCode } from "./git-diff";

/** 后端 git_file_diff 的原样输出（含文件头） */
const PATCH = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 4a7ff8f..9f89fad 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -10,4 +10,6 @@ export function a() {",
  " const one = 1;",
  "-const two = 2;",
  "+const two = 22;",
  "+const three = 3;",
  " const four = 4;",
  "\\ No newline at end of file",
].join("\n");

describe("unified diff 解析（parsePatch）", () => {
  it("跳过文件头，从首个 hunk 开始；增删行带正确的新旧行号", () => {
    const rows = parsePatch(PATCH);
    // 1 hunk + 5 行；文件头 4 行与 `\\ No newline` 元行都不出现
    expect(rows.length).toBe(6);
    expect(rows[0]).toEqual({
      kind: "hunk",
      text: "@@ -10,4 +10,6 @@ export function a() {",
      oldNo: null,
      newNo: null,
    });
    expect(rows.slice(1).map((r) => r.kind)).toEqual(["ctx", "del", "add", "add", "ctx"]);
    expect(rows[1]).toMatchObject({ text: "const one = 1;", oldNo: 10, newNo: 10 });
    expect(rows[2]).toMatchObject({ text: "const two = 2;", oldNo: 11, newNo: null });
    expect(rows[3]).toMatchObject({ text: "const two = 22;", oldNo: null, newNo: 11 });
    expect(rows[4]).toMatchObject({ text: "const three = 3;", oldNo: null, newNo: 12 });
    expect(rows[5]).toMatchObject({ text: "const four = 4;", oldNo: 12, newNo: 13 });
  });

  it("新增文件（--no-index /dev/null）整文件为增行；CRLF 归一", () => {
    const rows = parsePatch(
      [
        "diff --git a/new.txt b/new.txt",
        "new file mode 100644",
        "index 0000000..e69de29",
        "--- /dev/null",
        "+++ b/new.txt",
        "@@ -0,0 +1,2 @@",
        "+hello",
        "+world",
      ].join("\r\n"),
    );
    expect(rows.map((r) => r.kind)).toEqual(["hunk", "add", "add"]);
    expect(rows[2]).toMatchObject({ newNo: 2, oldNo: null });
  });

  it("多文件补丁：下一个文件的 --- / +++ 头不当成增删行", () => {
    const rows = parsePatch(
      ["@@ -1 +1 @@", "+a", "diff --git a/b.ts b/b.ts", "--- a/b.ts", "+++ b/b.ts", "@@ -2,0 +3 @@", "+b"].join("\n"),
    );
    expect(rows.filter((r) => r.kind === "hunk").length).toBe(2);
    expect(rows.filter((r) => r.kind !== "hunk").map((r) => r.text)).toEqual(["a", "b"]);
  });

  it("后端截断标记行处停止；空补丁 / 纯文件头给空表", () => {
    const rows = parsePatch("@@ -1 +1 @@\n+x\n……（diff 过大，已截断显示）\n+y");
    expect(rows.map((r) => r.kind)).toEqual(["hunk", "add"]);
    expect(parsePatch("")).toEqual([]);
    expect(parsePatch("diff --git a/x b/x\nindex 1..2 100644\n")).toEqual([]);
  });

  it("二进制补丁判定", () => {
    expect(isBinaryPatch("diff --git a/a.png b/a.png\nindex 1..2 100644\nBinary files a/a.png and b/a.png differ\n")).toBe(true);
    expect(isBinaryPatch("GIT binary patch\ndelta 1\n")).toBe(true);
    expect(isBinaryPatch(PATCH)).toBe(false);
    // 正文里出现同形文字不算（只认行首整行）
    expect(isBinaryPatch("@@ -1 +1 @@\n+Binary files x and y differ here")).toBe(false);
  });
});

describe("轻量代码着色（tokenizeCode）", () => {
  it("关键字 / 字符串 / 注释 / 数字 / 类型 / 函数 / 其余原样，拼回等于原文", () => {
    const text = 'const s: Thing = "hi"; // note\n  call(1);';
    const tokens = tokenizeCode(text);
    expect(tokens.map((t) => t.value).join("")).toBe(text);
    const kinds = new Map(tokens.map((t) => [t.value, t.kind]));
    expect(kinds.get("const")).toBe("kw");
    expect(kinds.get('"hi"')).toBe("str");
    expect(kinds.get("// note")).toBe("com");
    expect(kinds.get("call")).toBe("fn");
    expect(kinds.get("1")).toBe("num");
    expect(kinds.get("Thing")).toBe("type");
  });

  it("注释不吞换行后的代码；引号不跨行配对；关键字 / 类型名不命中标识符中段", () => {
    const text = '/* a\n b */let x1 = MyType.create(); // tail\n consty = "unterminated\nlet y = 2;';
    const tokens = tokenizeCode(text);
    expect(tokens.map((t) => t.value).join("")).toBe(text);
    const kinds = new Map(tokens.map((t) => [t.value, t.kind]));
    expect(kinds.get("/* a\n b */")).toBe("com");
    expect(kinds.get("let")).toBe("kw");
    expect(kinds.get("MyType")).toBe("type");
    expect(kinds.get("create")).toBe("fn");
    expect(kinds.get("// tail")).toBe("com");
    // `consty` 不是关键字也不是函数调用——关键字不命中标识符中段，`of` 这类关键字也不被函数名规则抢走
    expect(tokens.filter((tk) => tk.kind === "kw").map((tk) => tk.value)).toEqual(["let", "let"]);
    expect(tokens.filter((tk) => tk.kind === "fn").map((tk) => tk.value)).toEqual(["create"]);
    expect(kinds.get("2")).toBe("num");
  });

  it("方法名若是关键字（MyType.of()）按关键字着色", () => {
    const tokens = tokenizeCode("MyType.of()");
    expect(tokens.map((tk) => `${tk.kind}:${tk.value}`)).toEqual(["type:MyType", "plain:.", "kw:of", "plain:()"]);
  });

  it("空串与纯符号给空表 / 单个 plain", () => {
    expect(tokenizeCode("")).toEqual([]);
    expect(tokenizeCode("   ")).toEqual([{ kind: "plain", value: "   " }]);
  });
});
