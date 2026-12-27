/**
 * Git 视图 diff 解析与轻量代码着色（纯函数，便于单测）。
 * parsePatch 吃的是后端 git_file_diff / git_untracked_diff 的原样 unified diff——
 * 含 `diff --git` / `index` / `---` / `+++` 文件头，解析从首个 hunk 头开始。
 */

export type DiffRowKind = "hunk" | "ctx" | "add" | "del";

export interface DiffRow {
  kind: DiffRowKind;
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
/** 后端 file_diff_core 超限截断时追加的标记行 */
const TRUNCATED_MARK = "……（diff 过大，已截断显示）";

/** unified diff → 带旧 / 新行号的行。跳过文件头（多文件补丁里每个文件的头都跳过）、
 *  `\ No newline at end of file` 元行；截断标记行处停止。 */
export function parsePatch(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const raw of patch.replace(/\r\n/g, "\n").split("\n")) {
    if (raw.startsWith(TRUNCATED_MARK)) break;
    if (!inHunk) {
      const hunk = raw.match(HUNK_RE);
      if (!hunk) continue;
      inHunk = true;
      oldLine = Number.parseInt(hunk[1], 10);
      newLine = Number.parseInt(hunk[2], 10);
      rows.push({ kind: "hunk", text: raw, oldNo: null, newNo: null });
      continue;
    }
    if (raw.startsWith("\\")) continue;
    if (raw.startsWith("diff --git ")) {
      // 下一个文件：其后的 --- / +++ 头不是增删行
      inHunk = false;
      continue;
    }
    if (raw.startsWith("+")) {
      rows.push({ kind: "add", text: raw.slice(1), oldNo: null, newNo: newLine });
      newLine += 1;
    } else if (raw.startsWith("-")) {
      rows.push({ kind: "del", text: raw.slice(1), oldNo: oldLine, newNo: null });
      oldLine += 1;
    } else if (raw.startsWith(" ")) {
      rows.push({ kind: "ctx", text: raw.slice(1), oldNo: oldLine, newNo: newLine });
      oldLine += 1;
      newLine += 1;
    } else if (raw.length > 0) {
      // 空上下文行个别 git 配置下省略前导空格
      rows.push({ kind: "ctx", text: raw, oldNo: oldLine, newNo: newLine });
      oldLine += 1;
      newLine += 1;
    }
  }
  return rows;
}

/** 补丁是否二进制（无文本 hunk：`Binary files … differ` / `GIT binary patch`） */
export function isBinaryPatch(patch: string): boolean {
  return /^(Binary files .* differ|GIT binary patch)$/m.test(patch.replace(/\r\n/g, "\n"));
}

export type TokenKind = "plain" | "kw" | "str" | "num" | "com" | "type" | "fn";

export interface CodeToken {
  kind: TokenKind;
  value: string;
}

const TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|(?<![\w$])(?:import|from|export|default|function|const|let|var|if|else|return|true|false|null|undefined|interface|type|extends|new|await|async|switch|case|break|for|of|in|as|class|void|public|private|readonly|while|continue)(?![\w$])|(?<![\w$])[a-zA-Z_$][\w$]*(?=\s*\()|(?<![\w$])[A-Z][A-Za-z0-9_]*(?![\w$])|(?<![\w$])\d+(?:\.\d+)?(?![\w$]))/g;

/** 轻量代码着色：关键字 / 字符串 / 注释 / 类型 / 函数名 / 数字，其他原样输出 */
export function tokenizeCode(text: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let last = 0;
  TOKEN_RE.lastIndex = 0;
  let match = TOKEN_RE.exec(text);
  while (match) {
    if (match.index > last) {
      tokens.push({ kind: "plain", value: text.slice(last, match.index) });
    }
    const value = match[0];
    let kind: TokenKind = "plain";
    if (value.startsWith("//") || value.startsWith("/*")) kind = "com";
    else if (/^['"`]/.test(value)) kind = "str";
    else if (/^\d/.test(value)) kind = "num";
    else if (
      /^(import|from|export|default|function|const|let|var|if|else|return|true|false|null|undefined|interface|type|extends|new|await|async|switch|case|break|for|of|in|as|class|void|public|private|readonly|while|continue)$/.test(
        value,
      )
    )
      kind = "kw";
    else if (/^[A-Z]/.test(value)) kind = "type";
    else kind = "fn";
    tokens.push({ kind, value });
    last = match.index + value.length;
    match = TOKEN_RE.exec(text);
  }
  if (last < text.length) tokens.push({ kind: "plain", value: text.slice(last) });
  return tokens;
}
