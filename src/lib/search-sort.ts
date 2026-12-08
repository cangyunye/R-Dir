/**
 * 搜索结果排序（v0.59）。
 *
 * 语义：
 * - 目录始终排在文件前（与文件列表 / 当前层结果一致），排序键只在同类之间比较；
 * - 大小 / 修改时间未知（null / 0）按「排在最后」处理，不因升序降序改变；
 * - 主键相同时按路径升序兜底，保证结果稳定、可复现。
 */

export type SearchSortKey = "path" | "name" | "size" | "modified";
export type SearchSortDir = "asc" | "desc";

export interface SearchSort {
  key: SearchSortKey;
  dir: SearchSortDir;
}

/** 排序输入：三种引擎结果归一后的最小字段集 */
export interface SearchSortable {
  path: string;
  name: string;
  isDir: boolean;
  /** 字节数；null / undefined = 未知（目录不参与大小排序） */
  size?: number | null;
  /** 修改时间（Unix 毫秒）；null / 0 = 未知 */
  mtime?: number | null;
}

export const DEFAULT_SEARCH_SORT: SearchSort = { key: "path", dir: "asc" };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function textCmp(a: string, b: string): number {
  return collator.compare(a, b);
}

/** 数值比较：未知值恒排最后；方向只作用于两个已知值（0 是否为未知由调用方归一） */
function numCmp(a: number | null | undefined, b: number | null | undefined, dir: SearchSortDir): number {
  const av = a == null ? null : a;
  const bv = b == null ? null : b;
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  return dir === "asc" ? av - bv : bv - av;
}

export function compareSearchRows(a: SearchSortable, b: SearchSortable, sort: SearchSort): number {
  const dirFirst = Number(b.isDir) - Number(a.isDir);
  if (dirFirst !== 0) return dirFirst;

  let primary = 0;
  switch (sort.key) {
    case "path":
      primary = textCmp(a.path, b.path);
      break;
    case "name":
      primary = textCmp(a.name, b.name);
      break;
    case "size":
      // 目录大小无意义：同一分组内全部视为未知，靠路径兜底
      primary = numCmp(a.isDir ? null : a.size, b.isDir ? null : b.size, sort.dir);
      break;
    case "modified": {
      // 0 = 未知（索引 / fd 无法读取 stat 时的占位）
      const am = a.mtime == null || a.mtime === 0 ? null : a.mtime;
      const bm = b.mtime == null || b.mtime === 0 ? null : b.mtime;
      primary = numCmp(am, bm, sort.dir);
      break;
    }
  }
  if (primary !== 0) {
    // 数值比较已经在 numCmp 内应用方向；文本键在此应用
    if (sort.key === "path" || sort.key === "name") {
      return sort.dir === "desc" ? -primary : primary;
    }
    return primary;
  }
  return textCmp(a.path, b.path);
}

export interface SearchGroup<T> {
  dir: string;
  rows: T[];
}

/** 按目录分组（v0.59）：组间按目录名升序，组内按当前排序键排序。 */
export function groupSearchRows<T>(
  rows: T[],
  sort: SearchSort,
  toSortable: (row: T) => SearchSortable,
  dirOf: (row: T) => string,
): SearchGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const dir = dirOf(row);
    const list = map.get(dir);
    if (list) list.push(row);
    else map.set(dir, [row]);
  }
  return [...map.entries()]
    .map(([dir, groupRows]) => ({ dir, rows: sortSearchRows(groupRows, sort, toSortable) }))
    .sort((a, b) => textCmp(a.dir, b.dir));
}

/** 排序副本（不改原数组）；toSortable 只调用一次/行，500 行上限内开销可忽略 */
export function sortSearchRows<T>(
  rows: T[],
  sort: SearchSort,
  toSortable: (row: T) => SearchSortable,
): T[] {
  return rows
    .map((row) => ({ row, sortable: toSortable(row) }))
    .sort((a, b) => compareSearchRows(a.sortable, b.sortable, sort))
    .map((d) => d.row);
}
