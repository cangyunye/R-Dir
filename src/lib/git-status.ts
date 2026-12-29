/** git 状态字母/提示的共享口径：提交面板、日志面板复用。
 *  XY 语义与后端 status_entries_from_z 契约一致（porcelain v1）：
 *  X=index 侧，Y=工作树侧，'?'=未跟踪，' '为空位。 */

/** 状态字母配色（A 新增绿 / M 修改琥珀 / D 删除红 / R·C 重命名拷贝天蓝 / T 类型变更紫 / U 冲突红） */
export const STATUS_CLS: Record<string, string> = {
  A: "text-emerald-600",
  M: "text-amber-600",
  D: "text-destructive",
  R: "text-sky-600",
  C: "text-sky-600",
  T: "text-violet-600",
  U: "text-destructive",
};

/** XY → 展示字母：index 侧优先（非空格且非未跟踪），否则工作树侧，未跟踪显示 ? */
export function statusLetter(e: { index_status: string; worktree_status: string }): string {
  if (e.index_status === "?") return "?";
  if (e.index_status !== " ") return e.index_status;
  return e.worktree_status === " " ? "" : e.worktree_status;
}
