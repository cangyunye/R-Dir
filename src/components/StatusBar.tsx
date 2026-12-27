import { AlertCircle, Crosshair, FolderOpen, GitBranch, Layers, X , Share2 } from "lucide-react";
import { formatSize } from "@/lib/format";
import { useT } from "@/lib/LanguageProvider";
import { SyncDiffStatusBar, type SyncDiffSummary } from "@/components/SyncDiffPanel";

export function StatusBar({
  path,
  total,
  selected,
  selectedSize,
  showHidden,
  error,
  notice,
  gitView = false,
  onSharePanel,
  syncDiff,
  compareBase,
  baseHint,
  git,
  onGitOpen,
}: {
  path: string;
  total: number;
  selected: string[];
  selectedSize: number;
  showHidden: boolean;
  error: string | null;
  notice: string | null;
  /** v0.66 活动窗格是 Git 视图：左段路径配 GitBranch 图标、隐藏「n 项」条目计数 */
  gitView?: boolean;
  /** v0.7：打开分享管理面板 */
  onSharePanel?: () => void;
  /** v0.18.2 同步比对摘要段（无链接时不传）：点击打开结果模态 */
  syncDiff?: {
    summary: SyncDiffSummary;
    onOpen: () => void;
  };
  /** v0.19 文本比较基准芯片（未设置时不传） */
  compareBase?: {
    name: string;
    path: string;
    onClear: () => void;
  };
  /** v0.19 设/清基准的瞬时提示（右下角，App 侧定时清除） */
  baseHint?: string | null;
  /** Git 集成：当前目录分支芯片（非 git 仓库 / 插件停用时不传） */
  git?: {
    branch: string;
    dirty: number;
    ahead: number;
    behind: number;
  };
  /** 芯片点击 → 打开 Git 视图的历史页（App 侧携带活动窗格目录） */
  onGitOpen?: () => void;
}) {
  const t = useT();
  // v0.54 传输进度指示已迁往左下角任务面板（TaskPanel），左段回归 通知/错误/路径
  return (
    <div data-statusbar="" className="relative shrink-0">
      <div className="flex h-6 items-center justify-between gap-4 border-t bg-sidebar px-3 text-[11px] text-muted-foreground select-none">
        <div className="flex min-w-0 items-center gap-2">
          {notice ? (
            <span className="flex items-center gap-1 truncate text-amber-600">
              <AlertCircle className="h-3 w-3 shrink-0" /> {notice}
            </span>
          ) : error ? (
            <span className="flex items-center gap-1 truncate text-destructive">
              <AlertCircle className="h-3 w-3 shrink-0" /> {error}
            </span>
          ) : (
            <>
              {gitView ? (
                <GitBranch className="h-3 w-3 shrink-0 text-git-strong" />
              ) : (
                <FolderOpen className="h-3 w-3 shrink-0" />
              )}
              <span className="truncate" title={path}>{path}</span>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {baseHint && (
            <span className="max-w-52 truncate text-primary" title={baseHint}>
              {baseHint}
            </span>
          )}
          {compareBase && (
            <span
              className="flex items-center gap-1 rounded border border-primary/40 px-1.5 py-0.5 text-primary"
              title={t("文本比较基准：{path}", { path: compareBase.path })}
            >
              <Crosshair className="h-3 w-3 shrink-0" />
              <span className="max-w-32 truncate">{compareBase.name}</span>
              <button
                onClick={compareBase.onClear}
                title={t("清除比较基准")}
                className="shrink-0 hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {git && (
            <button
              data-git-chip=""
              onClick={onGitOpen}
              className="flex items-center gap-1 rounded border px-1.5 py-0.5 hover:bg-muted"
              title={
                [
                  t("Git 分支：{branch}", { branch: git.branch }),
                  git.dirty > 0 ? t("未提交修改 {n} 处", { n: git.dirty }) : null,
                  git.ahead > 0 ? t("领先上游 {n} 个提交", { n: git.ahead }) : null,
                  git.behind > 0 ? t("落后上游 {n} 个提交", { n: git.behind }) : null,
                  onGitOpen ? t("点击查看 Git 历史") : null,
                ]
                  .filter(Boolean)
                  .join("\n")
              }
            >
              <GitBranch className="h-3 w-3 shrink-0" />
              <span className="max-w-32 truncate">{git.branch}</span>
              {git.dirty > 0 && (
                <span className="shrink-0 text-amber-600" aria-label={t("未提交修改 {n} 处", { n: git.dirty })}>
                  ●{git.dirty}
                </span>
              )}
              {git.ahead > 0 && (
                <span data-git-ahead={git.ahead} className="shrink-0 text-primary" aria-label={t("领先上游 {n} 个提交", { n: git.ahead })}>
                  ↑{git.ahead}
                </span>
              )}
              {git.behind > 0 && (
                <span data-git-behind={git.behind} className="shrink-0 text-primary" aria-label={t("落后上游 {n} 个提交", { n: git.behind })}>
                  ↓{git.behind}
                </span>
              )}
            </button>
          )}
          {syncDiff && <SyncDiffStatusBar summary={syncDiff.summary} onOpen={syncDiff.onOpen} />}
          {onSharePanel && (
            <button
              onClick={onSharePanel}
              title={t("分享管理")}
              className="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] hover:bg-muted"
            >
              <Share2 className="h-3 w-3" /> {t("分享")}
            </button>
          )}
          {!gitView && (
            <span>
              {t("{n} 项", { n: total })}
              {showHidden ? t("（含隐藏）") : ""}
            </span>
          )}
          {selected.length > 0 && (
            <span className="flex items-center gap-1">
              <Layers className="h-3 w-3" />
              {t("已选 {n} 项 · {size}", {
                n: selected.length,
                size: formatSize(selectedSize),
              })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
