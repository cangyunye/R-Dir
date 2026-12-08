/**
 * 搜索结果筛选（v0.59）：大小 / 修改时间两个维度，三种引擎共用一套语义。
 *
 * - 大小只对文件生效（目录不递归统计大小），设置大小筛选时目录一律不命中；
 * - 时间按本地日历边界计算（今天 / 最近 7 天 / 最近 30 天 / 今年 / 更早），
 *   mtime 未知（0 / null）在有时间筛选时一律不命中；
 * - 后端 fd / 全盘索引在 500 条截断前应用同一组区间，避免「筛掉的都是前 500 条之外」。
 */

export type SizeFilter = "any" | "empty" | "small" | "medium" | "large";
export type TimeFilter = "any" | "today" | "week" | "month" | "year" | "older";

export interface SearchFilter {
  size: SizeFilter;
  time: TimeFilter;
}

export const DEFAULT_SEARCH_FILTER: SearchFilter = { size: "any", time: "any" };

const MB = 1024 * 1024;

/** 大小区间：min 含、max 不含（字节） */
export function sizeRange(filter: SizeFilter): { min?: number; max?: number } {
  switch (filter) {
    case "empty":
      return { min: 0, max: 1 };
    case "small":
      return { min: 1, max: MB + 1 };
    case "medium":
      return { min: MB + 1, max: 100 * MB + 1 };
    case "large":
      return { min: 100 * MB + 1 };
    default:
      return {};
  }
}

/** 本地今天 00:00 的毫秒时间戳 */
export function startOfToday(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 本地今年 1 月 1 日 00:00 的毫秒时间戳 */
function startOfYear(now: number): number {
  const d = new Date(now);
  d.setMonth(0, 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 时间区间：after 含、before 不含（Unix 毫秒） */
export function timeRange(filter: TimeFilter, now = Date.now()): { after?: number; before?: number } {
  switch (filter) {
    case "today":
      return { after: startOfToday(now) };
    case "week": {
      const d = new Date(startOfToday(now));
      d.setDate(d.getDate() - 6);
      return { after: d.getTime() };
    }
    case "month": {
      const d = new Date(startOfToday(now));
      d.setDate(d.getDate() - 29);
      return { after: d.getTime() };
    }
    case "year":
      return { after: startOfYear(now) };
    case "older":
      return { before: startOfYear(now) };
    default:
      return {};
  }
}

export function filterActive(filter: SearchFilter): boolean {
  return filter.size !== "any" || filter.time !== "any";
}

/** 当前层前端过滤：与后端 fd / 索引同语义 */
export function matchesSearchFilter(
  entry: { is_dir: boolean; size: number; modified: number | null },
  filter: SearchFilter,
  now = Date.now(),
): boolean {
  if (filter.size !== "any") {
    if (entry.is_dir) return false;
    const { min, max } = sizeRange(filter.size);
    if (min != null && entry.size < min) return false;
    if (max != null && entry.size >= max) return false;
  }
  if (filter.time !== "any") {
    const m = entry.modified;
    if (m == null || m <= 0) return false;
    const { after, before } = timeRange(filter.time, now);
    if (after != null && m < after) return false;
    if (before != null && m >= before) return false;
  }
  return true;
}
