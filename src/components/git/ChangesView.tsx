import { useEffect, useMemo, useState } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronRight, LoaderCircle, Search, SearchX, X } from "lucide-react";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { useT } from "@/lib/LanguageProvider";
import type { DiffFile, GitRepoModel, WorkingFile } from "@/hooks/useGitRepo";
import { DiffViewer } from "./DiffViewer";
import { CommitComposer } from "./CommitComposer";

function statusLabel(t: (k: string) => string, s: DiffFile["status"]): string {
  switch (s) {
    case "M":
      return t("已修改");
    case "A":
      return t("新增文件");
    case "D":
      return t("已删除");
    case "R":
      return t("重命名");
    case "C":
      return t("复制");
    case "T":
      return t("类型变更");
    case "U":
      return t("冲突");
    default:
      return t("未跟踪");
  }
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function dirName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

/** 暂存勾选框：勾选 = git add，取消 = restore --staged（点一下发一次命令） */
function StageCheckbox({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      data-git-stage-check=""
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={checked ? t("取消暂存") : t("暂存此文件")}
      disabled={disabled}
      onClick={onToggle}
      className="git-tr stage-check outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:opacity-45"
    >
      {checked ? <GitIcon icon={Check} size={11} strokeWidth={2.6} /> : null}
    </button>
  );
}

function FileRow({
  file,
  selected,
  busy,
  onSelect,
  onToggleStage,
}: {
  file: WorkingFile;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onToggleStage: () => void;
}) {
  const t = useT();
  const dir = dirName(file.path);
  const label = statusLabel(t, file.status);
  return (
    <div className="file-row hover-row" data-git-status-row={file.path} data-selected={selected ? "true" : "false"}>
      <StageCheckbox
        checked={file.staged}
        disabled={busy}
        label={file.staged ? t("取消暂存 {path}", { path: file.path }) : t("暂存 {path}", { path: file.path })}
        onToggle={onToggleStage}
      />
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        title={file.old_path ? `${file.old_path} → ${file.path}` : file.path}
        className="git-tr flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="status-badge" data-s={file.status} aria-label={label} title={label}>
          {file.status === "?" ? "?" : file.status}
        </span>
        <span className="min-w-0 flex-1">
          <span className="git-truncate text-xs font-medium leading-[17px] text-foreground">
            {baseName(file.path)}
          </span>
          <span className="git-truncate font-mono text-[10px] leading-4 text-muted-foreground">
            {dir || t("仓库根目录")}
          </span>
        </span>
        {!file.binary ? (
          <span className="git-nowrap flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-medium tabular-nums">
            {file.additions > 0 ? <span style={{ color: "var(--diff-add-fg)" }}>+{file.additions}</span> : null}
            {file.deletions > 0 ? <span style={{ color: "var(--diff-del-fg)" }}>−{file.deletions}</span> : null}
          </span>
        ) : null}
      </button>
    </div>
  );
}

function GroupHeader({
  label,
  count,
  collapsed,
  actionLabel,
  actionDisabled,
  onToggle,
  onAction,
}: {
  label: string;
  count: number;
  collapsed: boolean;
  actionLabel: string;
  actionDisabled: boolean;
  onToggle: () => void;
  onAction: () => void;
}) {
  return (
    <div className="group-head" data-git-group={label}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm py-1 pl-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <GitIcon icon={collapsed ? ChevronRight : ChevronDown} size={13} />
        <span>{label}</span>
        <span className="tabular-nums opacity-80">{count}</span>
      </button>
      <button
        type="button"
        data-git-group-action={label}
        className="git-tr group-action outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        onClick={onAction}
        disabled={actionDisabled}
      >
        {actionLabel}
      </button>
    </div>
  );
}

/** 更改视图：左栏筛选 + 已暂存 / 未暂存两组 + 提交区；右栏选中文件的 diff */
export function ChangesView({ repo }: { repo: GitRepoModel }) {
  const t = useT();
  const [collapsed, setCollapsed] = useState({ staged: false, unstaged: false });

  const query = repo.filter.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      query
        ? repo.changes.filter((file) => file.path.toLowerCase().includes(query))
        : repo.changes,
    [repo.changes, query],
  );
  const staged = filtered.filter((file) => file.staged);
  const unstaged = filtered.filter((file) => !file.staged);

  // 筛选后若当前选中文件已被隐藏，同步选中列表中的第一个可见文件
  useEffect(() => {
    if (!query || filtered.length === 0 || repo.changesLoading) return;
    if (!repo.selectedChange || !filtered.some((file) => file.path === repo.selectedChange?.path)) {
      repo.selectChange(filtered[0].path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filtered, repo.selectedChange, repo.changesLoading]);

  return (
    <div className="git-changes-layout">
      <section className="git-list-pane" aria-label={t("工作区更改")}>
        <div className="shrink-0 border-b bg-background/55 p-2">
          <div className="relative flex items-center">
            <span className="pointer-events-none absolute left-2.5 text-muted-foreground">
              <GitIcon icon={Search} size={13} />
            </span>
            <input
              type="text"
              data-git-filter=""
              value={repo.filter}
              onChange={(event) => repo.setFilter(event.target.value)}
              placeholder={t("筛选文件…")}
              aria-label={t("筛选更改文件")}
              spellCheck={false}
              className="git-tr h-7 w-full rounded-md border border-input bg-background pl-7 pr-7 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20"
            />
            {repo.filter ? (
              <button
                type="button"
                aria-label={t("清除筛选")}
                title={t("清除筛选")}
                onClick={() => repo.setFilter("")}
                className="git-tr absolute right-1.5 grid h-5 w-5 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <GitIcon icon={X} size={12} />
              </button>
            ) : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto" role="list" aria-label={t("更改文件列表")}>
          {repo.changesLoading && repo.changes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-8 text-center text-muted-foreground">
              <GitIcon icon={LoaderCircle} size={16} className="animate-spin" />
              <p className="text-xs">{t("读取中…")}</p>
            </div>
          ) : repo.changesError ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-8 text-center">
              <p className="max-w-[280px] text-xs leading-relaxed text-destructive">{repo.changesError}</p>
              <GitButton variant="outline" size="xs" onClick={() => repo.refresh()}>
                {t("重试")}
              </GitButton>
            </div>
          ) : repo.changes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-8 text-center">
              <span
                className="grid h-9 w-9 place-items-center rounded-md"
                style={{ background: "var(--status-add-bg)", color: "var(--status-add-fg)" }}
              >
                <GitIcon icon={CheckCircle2} size={18} />
              </span>
              <p className="text-xs font-medium text-foreground">{t("没有未提交的更改")}</p>
              <p className="text-[11px] text-muted-foreground">{t("工作区与当前分支保持一致")}</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-8 text-center">
              <GitIcon icon={SearchX} size={20} className="text-muted-foreground" />
              <p className="text-xs text-muted-foreground">{t("没有匹配「{query}」的文件", { query: repo.filter })}</p>
              <button
                type="button"
                onClick={() => repo.setFilter("")}
                className="git-tr rounded px-2 py-1 text-[11px] font-medium text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                {t("清除筛选")}
              </button>
            </div>
          ) : (
            <>
              {staged.length > 0 ? (
                <>
                  <GroupHeader
                    label={t("已暂存")}
                    count={staged.length}
                    collapsed={collapsed.staged}
                    actionLabel={t("全部取消")}
                    actionDisabled={repo.busy}
                    onToggle={() => setCollapsed((c) => ({ ...c, staged: !c.staged }))}
                    onAction={() => void repo.unstageAll()}
                  />
                  {!collapsed.staged
                    ? staged.map((file) => (
                        <FileRow
                          key={file.path}
                          file={file}
                          selected={repo.selectedChange?.path === file.path}
                          busy={repo.busy}
                          onSelect={() => repo.selectChange(file.path)}
                          onToggleStage={() => void repo.toggleStage(file.path)}
                        />
                      ))
                    : null}
                </>
              ) : null}
              {unstaged.length > 0 ? (
                <>
                  <GroupHeader
                    label={t("未暂存")}
                    count={unstaged.length}
                    collapsed={collapsed.unstaged}
                    actionLabel={t("全部暂存")}
                    actionDisabled={repo.busy}
                    onToggle={() => setCollapsed((c) => ({ ...c, unstaged: !c.unstaged }))}
                    onAction={() => void repo.stageAll()}
                  />
                  {!collapsed.unstaged
                    ? unstaged.map((file) => (
                        <FileRow
                          key={file.path}
                          file={file}
                          selected={repo.selectedChange?.path === file.path}
                          busy={repo.busy}
                          onSelect={() => repo.selectChange(file.path)}
                          onToggleStage={() => void repo.toggleStage(file.path)}
                        />
                      ))
                    : null}
                </>
              ) : null}
            </>
          )}
        </div>

        <CommitComposer
          branch={repo.branch}
          stagedCount={repo.stagedCount}
          unstagedCount={repo.unstagedCount}
          draft={repo.draft}
          onDraftChange={repo.setDraft}
          onCommit={repo.commit}
          committing={repo.committing}
          disabled={repo.busy}
        />
      </section>

      <section className="git-detail-pane" aria-label={t("文件差异")}>
        <DiffViewer
          file={repo.selectedChange}
          patch={repo.changePatch}
          variant="working"
          emptyState={repo.changes.length === 0 && !repo.changesLoading ? "clean" : "select"}
          onGoHistory={() => repo.changeView("history")}
          onToggleStage={() => {
            if (repo.selectedChange) void repo.toggleStage(repo.selectedChange.path);
          }}
          disabled={repo.busy}
        />
      </section>
    </div>
  );
}
