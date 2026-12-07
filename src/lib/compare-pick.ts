/**
 * 「比较所选两个文件」快捷比较的选中解析（v0.56，纯函数，便于单测）。
 *
 * 支持两种取选方式：
 * 1. 活动窗格恰好选中 2 项（v0.47 语义，同目录多选）
 * 2. 活动窗格选中 1 项，且同一标签内恰好还有一个路径窗格选中 1 项
 *    —— 左右分屏各选一个文件（最常见的跨目录比对姿势；此前只认活动窗格，
 *       跨窗格选择时快捷键静默失效）
 *
 * 返回 null 表示选中数量不符 / 候选窗格不唯一，由调用方给出提示。
 * 目录与重复路径由调用方在解析出真实 FileEntry 后再判定（提示文案更准确）。
 */
export interface ComparePaneSelection {
  id: number;
  selection: string[];
  /** 虚拟标签目录不参与比较（其条目不是真实文件路径） */
  tagId?: string;
}

export interface ComparePick {
  paneId: number;
  path: string;
}

export function pickComparePaths(
  active: ComparePaneSelection,
  others: ComparePaneSelection[],
): [ComparePick, ComparePick] | null {
  if (active.selection.length === 2) {
    return [
      { paneId: active.id, path: active.selection[0] },
      { paneId: active.id, path: active.selection[1] },
    ];
  }
  if (active.selection.length !== 1) return null;
  const oneEach = others.filter((p) => !p.tagId && p.selection.length === 1);
  if (oneEach.length !== 1) return null;
  return [
    { paneId: active.id, path: active.selection[0] },
    { paneId: oneEach[0].id, path: oneEach[0].selection[0] },
  ];
}
