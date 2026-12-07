/**
 * R-Dir · JSON 原文态高亮（v0.58）。
 *
 * 与 TextView 的 hljs 渐进高亮不同：JSON 原文态展示的是 JSON.stringify 后的
 * pretty 文本，且切到原文时用户要的是「立刻有颜色」。这里用一个单遍正则把
 * key/string/number/boolean/null 包成 span，产物只含 .jv-* 类，直接注入。
 * 正则先匹配完整字符串，所以字符串里的数字/关键字不会被误判；其余文本统一转义。
 */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

export function escapeJsonHtml(text: string): string {
  return text.replace(/[&<>]/g, (ch) => ESCAPES[ch] ?? ch);
}

const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)|("(?:\\.|[^"\\])*")|\b(true|false)\b|\bnull\b|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

/** pretty JSON → 带 .jv-key/.jv-string/... span 的 HTML（外部输入先转义） */
export function highlightJsonSource(source: string): string {
  let out = '';
  let last = 0;
  JSON_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = JSON_TOKEN.exec(source)) !== null) {
    out += escapeJsonHtml(source.slice(last, match.index));
    if (match[1] !== undefined) {
      out += '<span class="jv-key">' + escapeJsonHtml(match[1]) + '</span>'
        + '<span class="jv-punct">' + escapeJsonHtml(match[2]) + '</span>';
    } else if (match[3] !== undefined) {
      out += '<span class="jv-string">' + escapeJsonHtml(match[3]) + '</span>';
    } else if (match[4] !== undefined) {
      out += '<span class="jv-boolean">' + escapeJsonHtml(match[4]) + '</span>';
    } else if (match[5] !== undefined) {
      out += '<span class="jv-number">' + escapeJsonHtml(match[5]) + '</span>';
    } else {
      out += '<span class="jv-null">' + escapeJsonHtml(match[0]) + '</span>';
    }
    last = match.index + match[0].length;
  }
  out += escapeJsonHtml(source.slice(last));
  return out;
}
