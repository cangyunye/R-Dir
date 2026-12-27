import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CloudDownload, Copy, Hash, History, LoaderCircle, Search, SearchX, Tag, X } from "lucide-react";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import {
  commitAge,
  commitDateLabel,
  hashMatches,
  type CommitAge,
  type DiffFile,
  type GitRepoModel,
} from "@/hooks/useGitRepo";
import { DiffViewer } from "./DiffViewer";

interface CommitLabel {
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function dirName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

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

/** 作者头像位：拉丁名取词首字母（最多 2 个），CJK 名取首字 */
function initialsOf(author: string): string {
  const words = author.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2 && /^[A-Za-z]/.test(words[0]) && /^[A-Za-z]/.test(words[words.length - 1])) {
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  }
  const first = [...author.trim()][0] ?? "?";
  return /^[A-Za-z]$/.test(first) ? first.toUpperCase() : first;
}

function ageLabel(t: (k: string, p?: Record<string, string | number>) => string, age: CommitAge): string {
  switch (age.kind) {
    case "now":
      return t("刚刚");
    case "minutes":
      return t("{n} 分钟前", { n: age.n });
    case "hours":
      return t("{n} 小时前", { n: age.n });
    case "days":
      return t("{n} 天前", { n: age.n });
    default:
      return age.text;
  }
}

function CommitLabels({ labels, className }: { labels: CommitLabel[]; className?: string }) {
  if (!labels.length) return null;
  return (
    <span className={cn("flex flex-wrap items-center gap-1", className)}>
      {labels.map((label) => (
        <span key={`${label.kind}:${label.name}`} className="commit-chip" data-kind={label.kind}>
          {label.kind === "tag" ? <GitIcon icon={Tag} size={9} /> : null}
          <span className="git-truncate">{label.name}</span>
        </span>
      ))}
    </span>
  );
}

/** 历史视图：左栏提交时间线（HEAD / 分支 / 远端 / 标签标记 + 筛选 + 待拉取行），
 *  右栏选中提交详情 + 变更文件 + 内嵌 diff */
export function HistoryView({ repo }: { repo: GitRepoModel }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const labelsByCommit = useMemo(() => {
    const map = new Map<string, CommitLabel[]>();
    repo.commits.forEach((commit) => {
      const labels: CommitLabel[] = [];
      if (commit.is_head) {
        labels.push({ name: "HEAD", kind: "head" });
        // 游离 HEAD 不给分支标签
        if (repo.branch !== "HEAD") labels.push({ name: repo.branch, kind: "branch" });
      }
      for (const b of repo.branches) {
        if (!b.current && b.lastHash && hashMatches(commit, b.lastHash)) {
          labels.push({ name: b.name, kind: "branch" });
        }
      }
      if (repo.upstreamShort && repo.upstream && hashMatches(commit, repo.upstreamShort)) {
        labels.push({ name: repo.upstream, kind: "remote" });
      }
      for (const tag of repo.tags) {
        if (hashMatches(commit, tag.short)) labels.push({ name: tag.name, kind: "tag" });
      }
      map.set(commit.hash, labels);
    });
    return map;
  }, [repo.commits, repo.branch, repo.branches, repo.upstream, repo.upstreamShort, repo.tags]);

  const query = repo.filter.trim().toLowerCase();
  const filteredCommits = useMemo(() => {
    if (!query) return repo.commits;
    return repo.commits.filter((commit) => {
      const labelText = (labelsByCommit.get(commit.hash) ?? []).map((l) => l.name).join(" ");
      const haystack =
        `${commit.subject} ${commit.author} ${commit.short} ${commit.hash} ${labelText}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [repo.commits, query, labelsByCommit]);

  const selected = repo.selectedCommit;
  const selectedLabels = selected ? labelsByCommit.get(selected.hash) ?? [] : [];
  const pendingRemote = repo.hasUpstream && repo.behind > 0 && !query;

  // 筛选后若当前提交已不在结果中，详情跟随选中第一条可见提交
  useEffect(() => {
    if (!query || filteredCommits.length === 0 || repo.commitsLoading) return;
    if (!selected || !filteredCommits.some((commit) => commit.hash === selected?.hash)) {
      repo.selectCommit(filteredCommits[0].hash);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filteredCommits, selected?.hash, repo.commitsLoading]);

  useEffect(() => {
    setCopied(false);
  }, [selected?.hash]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  async function handleCopyHash() {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(selected.hash);
      setCopied(true);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* 剪贴板不可用：静默（Web 无权限场景） */
    }
  }

  const totalAdd = repo.commitFiles.reduce((sum, file) => sum + file.additions, 0);
  const totalDel = repo.commitFiles.reduce((sum, file) => sum + file.deletions, 0);

  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (repo.hasMore && !repo.commitsLoading && el.scrollHeight - el.scrollTop - el.clientHeight < 80) {
      repo.loadMore();
    }
  };

  return (
    <div className="git-history-layout">
      <section className="git-list-pane" aria-label={t("提交历史")}>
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
              placeholder={t("筛选提交、作者或哈希…")}
              aria-label={t("筛选提交历史")}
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

        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[10.5px] text-muted-foreground">
          <span className="git-truncate">
            {query ? t("筛选结果 · {n} 个提交", { n: filteredCommits.length }) : t("{branch} 的提交", { branch: repo.branch })}
          </span>
          <span className="shrink-0 tabular-nums">{t("{n} 个提交", { n: repo.commits.length })}</span>
        </div>

        <div
          ref={scrollRef}
          onScroll={onListScroll}
          className="min-h-0 flex-1 overflow-y-auto"
          role="list"
          aria-label={t("提交列表")}
        >
          {pendingRemote ? (
            <div className="remote-pending" data-git-remote-pending="">
              <span className="graph-cell" aria-hidden="true">
                <span className="graph-node" data-remote="true" />
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-2 pr-1">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="commit-chip" data-kind="remote">
                      <GitIcon icon={CloudDownload} size={9} />
                      <span className="git-truncate">
                        {repo.remoteName ?? "origin"}/{repo.branch}
                      </span>
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                    {t("远端有 {n} 个新提交待拉取", { n: repo.behind })}
                  </p>
                </div>
                <GitButton
                  variant="soft"
                  size="xs"
                  disabled={repo.busy}
                  data-git-pull-button=""
                  onClick={() => void repo.pull()}
                  aria-label={t("拉取 {n} 个远端提交", { n: repo.behind })}
                >
                  <GitIcon icon={repo.syncing === "pull" ? LoaderCircle : CloudDownload} size={12} className={repo.syncing === "pull" ? "animate-spin" : undefined} />
                  {repo.syncing === "pull" ? t("拉取中") : t("拉取")}
                </GitButton>
              </div>
            </div>
          ) : null}

          {repo.commitsLoading && repo.commits.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center text-muted-foreground">
              <GitIcon icon={LoaderCircle} size={16} className="animate-spin" />
              <p className="text-xs">{t("读取中…")}</p>
            </div>
          ) : repo.commitsError ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
              <p className="max-w-[280px] text-xs leading-relaxed text-destructive">{repo.commitsError}</p>
              <GitButton variant="outline" size="xs" onClick={() => repo.refresh()}>
                {t("重试")}
              </GitButton>
            </div>
          ) : filteredCommits.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
              <GitIcon icon={SearchX} size={20} className="text-muted-foreground" />
              <p className="text-xs text-muted-foreground">
                {query ? t("没有匹配「{query}」的提交", { query: repo.filter }) : t("没有提交（空仓库）")}
              </p>
              {query ? (
                <button
                  type="button"
                  onClick={() => repo.setFilter("")}
                  className="git-tr rounded px-2 py-1 text-[11px] font-medium text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  {t("清除筛选")}
                </button>
              ) : null}
            </div>
          ) : (
            <>
              {filteredCommits.map((commit) => {
                const isFirst = commit.hash === repo.commits[0]?.hash;
                const isLast = commit.hash === repo.commits[repo.commits.length - 1]?.hash;
                const showLineAbove = !isFirst || pendingRemote;
                const labels = labelsByCommit.get(commit.hash) ?? [];
                const hasTag = labels.some((l) => l.kind === "tag");
                return (
                  <button
                    key={commit.hash}
                    type="button"
                    data-git-commit-row={commit.short}
                    data-selected={selected?.hash === commit.hash ? "true" : "false"}
                    aria-pressed={selected?.hash === commit.hash}
                    onClick={() => repo.selectCommit(commit.hash)}
                    className={cn(
                      "history-row hover-row outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60",
                      showLineAbove ? "" : "graph-row-first",
                      isLast ? "graph-row-last" : "",
                      isLast && !showLineAbove ? "graph-row-single" : "",
                    )}
                  >
                    <span className="graph-cell" aria-hidden="true">
                      <span
                        className="graph-node"
                        data-head={isFirst ? "true" : undefined}
                        data-tag={hasTag ? "true" : undefined}
                      />
                    </span>
                    <span className="min-w-0 flex-1 pr-1">
                      <CommitLabels labels={labels} className="mb-1" />
                      <span className="git-clamp-2 text-xs font-medium leading-[17px] text-foreground">
                        {commit.subject}
                      </span>
                      <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[10.5px] leading-4 text-muted-foreground">
                        <span className="git-truncate">{commit.author}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0 font-mono">{commit.short}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{ageLabel(t, commitAge(commit.date_iso))}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
              {repo.hasMore ? (
                <div className="border-t px-3 py-2">
                  <GitButton
                    variant="outline"
                    size="xs"
                    className="w-full"
                    data-git-load-more=""
                    disabled={repo.commitsLoading}
                    onClick={() => repo.loadMore()}
                  >
                    {repo.commitsLoading ? (
                      <GitIcon icon={LoaderCircle} size={12} className="animate-spin" />
                    ) : null}
                    {repo.commitsLoading ? t("读取中…") : t("加载更多")}
                  </GitButton>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>

      <section className="git-detail-pane" aria-label={t("提交详情")}>
        {selected ? (
          <div className="min-h-0 flex-1 overflow-y-auto" data-git-history-detail="">
            <div className="border-b px-4 pb-3.5 pt-4">
              <CommitLabels labels={selectedLabels} className="mb-2" />
              <h2 className="git-clamp-2 text-[15px] font-semibold leading-snug text-foreground" title={selected.subject}>
                {selected.subject}
              </h2>

              <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-muted-foreground">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-semibold"
                    style={{ background: "var(--git-soft)", color: "var(--git-ink)" }}
                    aria-hidden="true"
                  >
                    {initialsOf(selected.author)}
                  </span>
                  <span className="git-truncate font-medium text-foreground">{selected.author}</span>
                </span>
                <span className="git-nowrap">{commitDateLabel(selected.date_iso)}</span>
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0">{t("父提交")}</span>
                  {selected.parents.length > 0 ? (
                    selected.parents.map((parent) => {
                      const hit = repo.commits.find((c) => c.hash === parent);
                      return hit ? (
                        <button
                          key={parent}
                          type="button"
                          onClick={() => repo.selectCommit(parent)}
                          className="git-tr rounded font-mono text-[10.5px] text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring/60"
                          title={t("查看父提交 {hash}", { hash: parent.slice(0, 7) })}
                        >
                          {parent.slice(0, 7)}
                        </button>
                      ) : (
                        <code key={parent} className="font-mono text-[10.5px]">
                          {parent.slice(0, 7)}
                        </code>
                      );
                    })
                  ) : (
                    <span>{t("无（根提交）")}</span>
                  )}
                </span>
              </div>

              <div className="mt-2.5 flex min-w-0 items-center gap-2 rounded-md border bg-muted/45 px-2.5 py-1.5">
                <GitIcon icon={Hash} size={12} className="shrink-0 text-muted-foreground" />
                <code className="git-truncate min-w-0 flex-1 font-mono text-[10.5px] text-muted-foreground" title={selected.hash}>
                  {selected.hash}
                </code>
                <button
                  type="button"
                  data-git-copy-hash=""
                  onClick={() => void handleCopyHash()}
                  title={copied ? t("已复制完整哈希") : t("复制完整哈希")}
                  aria-label={copied ? t("已复制完整哈希") : t("复制完整哈希")}
                  className="git-tr inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <GitIcon icon={copied ? Check : Copy} size={11} />
                  {copied ? t("已复制") : t("复制")}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
              <h3 className="text-[11px] font-semibold text-foreground">
                {t("变更文件")}
                <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{repo.commitFiles.length}</span>
              </h3>
              <span className="git-nowrap flex shrink-0 items-center gap-2 font-mono text-[10.5px] font-semibold">
                <span style={{ color: "var(--diff-add-fg)" }}>+{totalAdd}</span>
                <span style={{ color: "var(--diff-del-fg)" }}>−{totalDel}</span>
              </span>
            </div>

            <div role="group" aria-label={t("该提交修改的文件")}>
              {repo.commitFilesError ? (
                <div className="px-4 py-3 text-xs text-destructive">{repo.commitFilesError}</div>
              ) : repo.commitFiles.length === 0 ? (
                <div className="px-4 py-3 text-xs text-muted-foreground">
                  {t("该提交无变更（如为 merge 提交）")}
                </div>
              ) : (
                repo.commitFiles.map((file) => {
                  const active = repo.selectedHistoryFile?.path === file.path;
                  const label = statusLabel(t, file.status);
                  return (
                    <button
                      key={file.path}
                      type="button"
                      data-git-change-row={file.path}
                      onClick={() => repo.selectHistoryFile(file.path)}
                      aria-pressed={active}
                      title={file.old_path ? `${file.old_path} → ${file.path}` : file.path}
                      className={cn(
                        "git-tr flex w-full items-center gap-2 border-t px-4 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60",
                        active && "bg-accent/70",
                      )}
                    >
                      <span className="status-badge" data-s={file.status} aria-label={label} title={label}>
                        {file.status}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="git-truncate text-xs font-medium leading-[17px] text-foreground">
                          {baseName(file.path)}
                        </span>
                        <span className="git-truncate font-mono text-[10px] leading-4 text-muted-foreground">
                          {dirName(file.path) || t("仓库根目录")}
                        </span>
                      </span>
                      {!file.binary ? (
                        <span className="git-nowrap flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-medium tabular-nums">
                          {file.additions > 0 ? <span style={{ color: "var(--diff-add-fg)" }}>+{file.additions}</span> : null}
                          {file.deletions > 0 ? <span style={{ color: "var(--diff-del-fg)" }}>−{file.deletions}</span> : null}
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-1 border-t">
              <DiffViewer
                file={repo.selectedHistoryFile}
                patch={repo.historyPatch}
                variant="history"
                embedded
                emptyState="select"
              />
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
            <GitIcon icon={History} size={24} />
            <p className="text-xs">{t("选择一条提交查看详情")}</p>
          </div>
        )}
      </section>
    </div>
  );
}
