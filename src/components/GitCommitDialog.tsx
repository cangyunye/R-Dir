import { useCallback, useEffect, useMemo, useState } from "react";
import { GitBranch, GitCommitHorizontal, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/LanguageProvider";
import { isMac } from "@/lib/keymap";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";
import {
  gitCommit,
  gitFileDiff,
  gitStage,
  gitStatusBrief,
  gitStatusFull,
  type GitStatusEntry,
} from "@/lib/api";
import { STATUS_CLS, statusLetter } from "@/lib/git-status";

/** 条目是否处于已暂存（X 位非空格且非未跟踪 '?'） */
function isStaged(e: GitStatusEntry): boolean {
  return e.index_status !== " " && e.index_status !== "?";
}

/** 分组行小标题 */
function GroupHead({ label, count }: { label: string; count: number }) {
  return (
    <div
      data-git-group={label}
      className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground"
    >
      {label}
      <span className="rounded bg-muted px-1 text-[10px]">{count}</span>
    </div>
  );
}

/**
 * Git 提交面板（v0.54）：左栏工作区变更（已暂存 / 未暂存 / 未跟踪三组，勾选 ⇔ 暂存态，
 * 点勾选即 git add / restore --staged），双击行预览该文件 diff（git diff HEAD -- 文件，
 * 未跟踪无 diff）；右栏提交信息 + 提交（提交已暂存内容）。
 * z-[80]：高于普通确认层，低于 TextDiffDialog(85)——预览 diff 叠在本面板上。
 */
export function GitCommitDialog({
  dir,
  onCommitted,
  onOpenDiff,
  onClose,
}: {
  dir: string;
  /** 提交成功（App：轻提示 + 刷新窗格 + 关面板） */
  onCommitted: (short: string) => void;
  /** 预览 diff（App → TextDiffDialog patchText） */
  onOpenDiff: (title: string, text: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  useModalLayer("gitCommit", 80, true);

  const [entries, setEntries] = useState<GitStatusEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // 窗口最大化（F11 / mod+shift+F / Alt+Enter，同批量改名与比对窗口口径 + git 面板
  // 补的 Alt+Enter；搜索面板的 Ctrl+Enter 在此被「提交」占用不能复用）。不持久化。
  const [maximized, setMaximized] = useState(false);
  const maximizeKeys = isMac ? "⌘⇧F / ⌥↩" : "F11 / Ctrl+Shift+F / Alt+Enter";

  const reload = useCallback(() => {
    setLoadError(null);
    gitStatusFull(dir)
      .then(setEntries)
      .catch((e) => {
        setEntries([]);
        setLoadError(String(e));
      });
    gitStatusBrief(dir)
      .then((b) => setBranch(b?.branch ?? null))
      .catch(() => setBranch(null));
  }, [dir]);

  useEffect(() => {
    reload();
  }, [reload]);

  const staged = useMemo(() => (entries ?? []).filter((e) => isStaged(e)), [entries]);
  const unstaged = useMemo(
    () =>
      (entries ?? []).filter(
        (e) => !isStaged(e) && e.worktree_status !== " " && e.worktree_status !== "?",
      ),
    [entries],
  );
  const untracked = useMemo(() => (entries ?? []).filter((e) => e.index_status === "?"), [entries]);

  /** 勾选 ⇔ 暂存态切换（成功后重拉状态；期间禁点防双击竞态） */
  const toggleStaged = (e: GitStatusEntry) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    gitStage(dir, [e.path], isStaged(e))
      .then(reload)
      .catch((err) => setActionError(String(err)))
      .finally(() => setBusy(false));
  };

  const stageAll = (unstage: boolean) => {
    if (busy) return;
    // 取消暂存 = 已暂存组（含误 add 的新文件，restore --staged 把它退回工作区）。
    // 不能捎带未跟踪条目——对 index/HEAD 都没有的路径 restore --staged 直接报错
    // （实证 pathspec did not match）。
    // 全部暂存 = 未暂存 + 未跟踪 + 已暂存但工作区又有增量（X/Y 双 M）的路径：
    // 双 M 文件不单独成组，git add 一并刷新其暂存内容。
    const paths = unstage
      ? staged.map((e) => e.path)
      : [
          ...unstaged,
          ...untracked,
          ...staged.filter((e) => e.worktree_status !== " "),
        ].map((e) => e.path);
    if (paths.length === 0) return;
    setBusy(true);
    setActionError(null);
    gitStage(dir, paths, unstage)
      .then(reload)
      .catch((err) => setActionError(String(err)))
      .finally(() => setBusy(false));
  };

  const previewDiff = (e: GitStatusEntry) => {
    if (busy || e.index_status === "?") return;
    setActionError(null);
    gitFileDiff(dir, "HEAD", undefined, e.path)
      .then((text) => onOpenDiff(`${e.path}（HEAD → 工作区）`, text))
      .catch((err) => setActionError(String(err)));
  };

  const commit = () => {
    if (busy || staged.length === 0 || !message.trim()) return;
    setBusy(true);
    setActionError(null);
    gitCommit(dir, message)
      .then((res) => {
        setBusy(false);
        onCommitted(res.short);
      })
      .catch((err) => {
        setBusy(false);
        setActionError(String(err));
      });
  };

  // Esc 关闭 + 最大化切换（TextDiffDialog 预览在上层时 Esc 归它管；最大化仅栈顶响应）
  useEffect(() => {
    const h = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (!isTopModalLayer("gitCommit")) return;
      if (ev.key === "Escape") {
        ev.stopPropagation();
        onClose();
        return;
      }
      const maximizeKey =
        ev.key === "F11" ||
        (ev.key === "F" && ev.shiftKey && (ev.metaKey || ev.ctrlKey) && !ev.altKey) ||
        (ev.key === "Enter" && ev.altKey);
      if (maximizeKey) {
        ev.preventDefault();
        ev.stopPropagation();
        setMaximized((m) => !m);
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);

  const renderRow = (e: GitStatusEntry, checked: boolean) => {
    const letter = statusLetter(e);
    const label = e.old_path != null ? `${e.old_path} → ${e.path}` : e.path;
    return (
      <div
        key={`${e.index_status}${e.worktree_status}:${e.path}`}
        data-git-status-row={e.path}
        className="flex items-center gap-2 rounded px-2 py-0.5 hover:bg-accent"
        title={label}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={busy}
          onChange={() => toggleStaged(e)}
          className="h-3.5 w-3.5 shrink-0"
          aria-label={label}
        />
        <span
          className={`w-4 shrink-0 text-center font-mono text-[11px] font-semibold ${STATUS_CLS[letter] ?? "text-muted-foreground"}`}
        >
          {letter}
        </span>
        <button
          onClick={() => previewDiff(e)}
          onDoubleClick={() => previewDiff(e)}
          disabled={e.index_status === "?"}
          className="min-w-0 flex-1 truncate text-left font-mono text-[12px] disabled:cursor-default"
          title={e.index_status === "?" ? t("未跟踪文件无 diff 可预览") : t("点击预览该文件 diff")}
        >
          {label}
        </button>
      </div>
    );
  };

  return (
    <div
      data-git-commit=""
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
        style={
          maximized
            ? { width: "calc((100vw - 24px) / var(--rdir-zoom, 1))", height: "calc((100vh - 24px) / var(--rdir-zoom, 1))" }
            : {
                width: "calc(min(980px, 95vw) / var(--rdir-zoom, 1))",
                height: "calc(72vh / var(--rdir-zoom, 1))",
              }
        }
      >
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <GitCommitHorizontal className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-semibold">{t("Git 提交")}</span>
          {branch && (
            <span className="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground">
              <GitBranch className="h-3 w-3" /> {branch}
            </span>
          )}
          <span className="truncate font-mono text-[11px] text-muted-foreground" title={dir}>
            {dir}
          </span>
          <button
            data-testid="git-commit-maximize"
            onClick={() => setMaximized((m) => !m)}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={maximized ? t("还原窗口（{keys}）", { keys: maximizeKeys }) : t("最大化（{keys}）", { keys: maximizeKeys })}
          >
            {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            onClick={reload}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={t("刷新状态")}
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={t("关闭")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[3fr_2fr]">
          {/* 左栏：变更列表 */}
          <div className="flex min-h-0 flex-col border-r">
            <div className="flex items-center gap-1.5 border-b px-2 py-1.5">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => stageAll(false)}>
                {t("全部暂存")}
              </Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => stageAll(true)}>
                {t("全部取消暂存")}
              </Button>
              <span className="ml-auto text-[10px] text-muted-foreground">
                {t("勾选 = 暂存；点击文件名预览 diff")}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
              {loadError ? (
                <div className="p-2 text-[12px] text-destructive">{loadError}</div>
              ) : entries === null ? (
                <div className="p-2 text-[12px] text-muted-foreground">{t("读取中…")}</div>
              ) : entries.length === 0 ? (
                <div className="p-2 text-[12px] text-muted-foreground">
                  {t("工作区干净，没有可提交的变更")}
                </div>
              ) : (
                <>
                  {staged.length > 0 && (
                    <>
                      <GroupHead label={t("已暂存")} count={staged.length} />
                      {staged.map((e) => renderRow(e, true))}
                    </>
                  )}
                  {unstaged.length > 0 && (
                    <>
                      <GroupHead label={t("未暂存")} count={unstaged.length} />
                      {unstaged.map((e) => renderRow(e, false))}
                    </>
                  )}
                  {untracked.length > 0 && (
                    <>
                      <GroupHead label={t("未跟踪")} count={untracked.length} />
                      {untracked.map((e) => renderRow(e, false))}
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {/* 右栏：提交信息 */}
          <div className="flex min-h-0 flex-col p-3">
            <label className="mb-1 text-[11px] font-medium text-muted-foreground">
              {t("提交信息")}
            </label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
              }}
              placeholder={t("概述本次变更…（Ctrl+Enter 提交）")}
              className="min-h-0 flex-1 resize-none rounded border bg-muted/20 p-2 text-[12px] outline-none focus:ring-1 focus:ring-primary"
              spellCheck={false}
            />
            {actionError && (
              <div className="mt-1 max-h-24 overflow-y-auto text-[11px] text-destructive">
                {actionError}
              </div>
            )}
            <div className="mt-2 flex items-center gap-2">
              <span className="text-[11px] text-muted-foreground">
                {t("已暂存 {n} 个文件", { n: staged.length })}
              </span>
              <Button
                size="sm"
                className="ml-auto gap-1"
                disabled={busy || staged.length === 0 || !message.trim()}
                onClick={commit}
              >
                <GitCommitHorizontal className="h-3.5 w-3.5" />
                {t("提交 ({n})", { n: staged.length })}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
