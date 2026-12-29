import type { FileTags } from "./persist";

export interface AddPathsToTagResult {
  next: FileTags;
  added: string[];
  already: string[];
}

/**
 * 纯函数：把 paths 追加进 tagId 标签。
 * - 不修改入参、不写持久化；空路径忽略，重复路径只处理一次；
 * - 已有该标签的路径记入 already，不重复追加；保留其它标签；
 * - 没有新增时 next === fileTags，调用方可跳过写盘。
 */
export function addPathsToTag(
  fileTags: FileTags,
  tagId: string,
  paths: readonly string[],
): AddPathsToTagResult {
  const unique = [...new Set(paths.filter((p) => p.length > 0))];
  const added: string[] = [];
  const already: string[] = [];
  const next: FileTags = { ...fileTags };
  for (const path of unique) {
    const cur = next[path] ?? [];
    if (cur.includes(tagId)) {
      already.push(path);
      continue;
    }
    next[path] = [...cur, tagId];
    added.push(path);
  }
  return added.length > 0 ? { next, added, already } : { next: fileTags, added, already };
}

/** 左侧标签投放命中：标签行带 data-tag-drop-id（展开态与收起态同款）。 */
export function resolveTagDropTarget(el: Element | null): string | null {
  const tagEl = el?.closest("[data-tag-drop-id]") as HTMLElement | null;
  return tagEl?.dataset.tagDropId || null;
}

/** 以视口坐标命中当前指针下的标签。 */
export function tagDropAt(x: number, y: number): string | null {
  return resolveTagDropTarget(document.elementFromPoint(x, y));
}
