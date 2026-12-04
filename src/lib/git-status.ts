/** git 状态字母/提示的共享口径：详情列表角标、提交面板、日志面板三处复用。
 *  XY 语义与后端 status_entries_from_z 契约一致（porcelain v1）：
 *  X=index 侧，Y=工作树侧，'?'=未跟踪，' '为空位。 */
import type { GitStatusEntry } from "@/lib/api";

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

/** index 侧提示键（{id,label} 数组形态：label 字面量供 L10n extract-keys 提取） */
const STAGED_TIPS = [
  { id: "A", label: "已暂存新增" },
  { id: "M", label: "已暂存修改" },
  { id: "D", label: "已暂存删除" },
  { id: "R", label: "已暂存的重命名" },
  { id: "C", label: "已暂存新增" },
  { id: "T", label: "已暂存修改" },
];

/** 工作树侧提示键（porcelain 不会给工作树侧 R/C） */
const WORKTREE_TIPS = [
  { id: "M", label: "未暂存的修改" },
  { id: "D", label: "未暂存的删除" },
];

/** 目录聚合行的提示（子树内出现任意状态字母时统一用这一条） */
const SUBDIR_TIP = { id: "sub", label: "子目录有改动" };

const stagedTip = (x: string): string | undefined => STAGED_TIPS.find((t) => t.id === x)?.label;
const worktreeTip = (y: string): string | undefined =>
  WORKTREE_TIPS.find((t) => t.id === y)?.label;

export interface GitRowStatus {
  /** 展示字母（statusLetter 推导） */
  letter: string;
  /** 提示文案的 i18n 键序列（渲染端 t() 后用 " · " 连接） */
  tipKeys: string[];
  /** rename/copy 原路径（title 追加原文） */
  old_path?: string;
}

/** 目录聚合的字母优先级：冲突最高，其后修改/新增/重命名……未跟踪垫底 */
const LETTER_PRIORITY = ["U", "M", "A", "R", "T", "D", "C", "?"];

/** 目录级状态条目 → 行角标映射（key = 当前目录直接子项名）。
 *  - 直接子项（path 无 `/`）按名入表；
 *  - 嵌套改动（`子目录/…` 前缀）折到该子目录行，字母按优先级取子树内出现过的一个，
 *    提示统一「子目录有改动」。
 *  - 已删除文件不会出现在目录列表中，天然无角标。 */
export function buildGitStatusMap(entries: GitStatusEntry[]): Map<string, GitRowStatus> {
  const map = new Map<string, GitRowStatus>();
  const agg = new Map<string, Set<string>>();
  for (const e of entries) {
    const slash = e.path.indexOf("/");
    const top = slash === -1 ? e.path : e.path.slice(0, slash);
    if (slash === -1) {
      const letter = statusLetter(e);
      const tipKeys: string[] = [];
      if (e.index_status === "?") {
        tipKeys.push("未跟踪");
      } else {
        if (e.index_status !== " ") {
          const k = stagedTip(e.index_status);
          if (k) tipKeys.push(k);
        }
        if (e.worktree_status !== " " && e.worktree_status !== "?") {
          const k = worktreeTip(e.worktree_status);
          if (k) tipKeys.push(k);
        }
      }
      map.set(top, { letter, tipKeys, old_path: e.old_path ?? undefined });
    } else {
      const letter = statusLetter(e);
      if (letter) {
        const set = agg.get(top) ?? new Set<string>();
        set.add(letter);
        agg.set(top, set);
      }
    }
  }
  for (const [name, letters] of agg) {
    if (map.has(name)) continue; // 目录自身也是直接状态条目时以直接条目为准
    const letter = LETTER_PRIORITY.find((l) => letters.has(l)) ?? "?";
    map.set(name, { letter, tipKeys: [SUBDIR_TIP.label] });
  }
  return map;
}
