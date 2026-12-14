/**
 * 源码文本搜索（XML 源码态）：在已渲染的源码行上做大小写不敏感的子串匹配，
 * 产出可直接用于 <mark> 高亮与滚动定位的命中区间（行 + 列 + 长度）。
 *
 * 与树搜索（lib/xml-tree.ts 的 searchHits）是两套模型，各管一态：
 * - 树命中是 rowId（节点/属性行），只覆盖 outline 里的 tag / attr / text；
 * - 源码态按文本算，注释、CDATA、以及超出 outline 截断上限的内容同样能搜到，
 *   并且带行列位置，可以直接滚到命中处。
 */

export interface TextHit {
  /** 0 起行下标（与传入 lines 的下标一致） */
  line: number;
  /** 行内起始列（UTF-16 code unit，可直接用于 slice） */
  start: number;
  /** 命中长度 */
  length: number;
}

/** 两个整数的命中区间（行内偏移） */
export interface HitRange {
  start: number;
  length: number;
}

/**
 * 一行内的全部命中（trim 查询词、大小写不敏感、不重叠），语义与树行的
 * highlightRanges 一致，便于两态观感统一。
 */
export function lineHitRanges(haystack: string, query: string): HitRange[] {
  const q = query.trim();
  if (!q) return [];
  // 小写化改变长度（个别 Unicode 字符）时列号会错位：整行退化为原样比较
  const lower = haystack.toLowerCase();
  const needle = q.toLowerCase();
  const exact = lower.length === haystack.length && needle.length === q.length;
  const text = exact ? lower : haystack;
  const find = exact ? needle : q;
  const out: HitRange[] = [];
  let cursor = 0;
  while (cursor + find.length <= text.length) {
    const at = text.indexOf(find, cursor);
    if (at < 0) break;
    out.push({ start: at, length: find.length });
    cursor = at + find.length;
  }
  return out;
}

/** 逐行扫描的全部命中；空查询（或全空白）返回空数组 */
export function findTextHits(lines: readonly string[], query: string): TextHit[] {
  if (!query.trim()) return [];
  const out: TextHit[] = [];
  lines.forEach((line, index) => {
    for (const range of lineHitRanges(line, query)) {
      out.push({ line: index, ...range });
    }
  });
  return out;
}

/**
 * 按命中把一段文本切成 [普通 | 命中] 段，渲染 <mark> 用。
 * @param offset 这段文本在整行里的起始列（源码态逐 token 渲染时用）
 * @param ranges 整行的命中原区间（升序、不重叠）
 */
export function splitByHits(
  text: string,
  offset: number,
  ranges: readonly HitRange[],
): { text: string; hit: boolean }[] {
  const end = offset + text.length;
  const parts: { text: string; hit: boolean }[] = [];
  let cursor = offset;
  for (const range of ranges) {
    const hitStart = Math.max(range.start, offset);
    const hitEnd = Math.min(range.start + range.length, end);
    if (hitEnd <= hitStart) continue; // 与这段不相交
    if (hitStart > cursor) {
      parts.push({ text: text.slice(cursor - offset, hitStart - offset), hit: false });
    }
    parts.push({ text: text.slice(hitStart - offset, hitEnd - offset), hit: true });
    cursor = hitEnd;
  }
  if (cursor < end) parts.push({ text: text.slice(cursor - offset), hit: false });
  return parts.length ? parts : [{ text, hit: false }];
}
