/** 最近搜索（v0.59）：每个 tab 独立保存，去重（忽略大小写）、最新在前、上限 8 条。 */
export const RECENT_SEARCH_MAX = 8;

export function pushRecentSearch(
  list: readonly string[],
  query: string,
  max = RECENT_SEARCH_MAX,
): string[] {
  const q = query.trim();
  if (!q) return [...list];
  const lower = q.toLowerCase();
  return [q, ...list.filter((x) => x.trim() && x.toLowerCase() !== lower)].slice(0, max);
}
