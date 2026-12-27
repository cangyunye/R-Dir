import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowLeft,
  Check,
  ChevronDown,
  CloudDownload,
  GitBranch,
  LoaderCircle,
  Plus,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import type { GitRepoModel } from "@/hooks/useGitRepo";

/** Git 视图头部：标题 + 分支切换菜单 + Fetch / Pull / Push（Push 先弹待推送清单确认）。
 *  返回文件列表按钮是 R-Dir 窗格形态的补充（原型是可关闭的独立标签页）。 */
export function GitHeader({
  repo,
  onNewBranch,
  onExit,
}: {
  repo: GitRepoModel;
  onNewBranch: () => void;
  /** 退出 Git 视图回到文件列表（同工具栏「后退」） */
  onExit?: () => void;
}) {
  const t = useT();
  const [branchOpen, setBranchOpen] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);
  const branchWrapRef = useRef<HTMLDivElement>(null);
  const pushWrapRef = useRef<HTMLDivElement>(null);
  const branchBtnRef = useRef<HTMLButtonElement>(null);
  const pushBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!branchOpen && !pushOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (branchOpen && !branchWrapRef.current?.contains(target)) setBranchOpen(false);
      if (pushOpen && !pushWrapRef.current?.contains(target)) setPushOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (branchOpen) {
        event.stopPropagation();
        setBranchOpen(false);
        branchBtnRef.current?.focus();
      }
      if (pushOpen) {
        event.stopPropagation();
        setPushOpen(false);
        pushBtnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [branchOpen, pushOpen]);

  const title = repo.view === "changes" ? t("更改") : t("历史");
  const subtitle =
    repo.view === "changes"
      ? t("{branch} · {n} 个更改", { branch: repo.branch, n: repo.dirtyCount })
      : t("{branch} · {n} 个提交", { branch: repo.branch, n: repo.commits.length });
  const remote = repo.remoteName ?? "origin";

  const syncing = repo.syncing;
  const pushDisabled = repo.busy || repo.ahead === 0;

  async function confirmPush() {
    await repo.push();
    setPushOpen(false);
  }

  return (
    <header className="git-header flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-background px-4 py-2.5">
      {onExit ? (
        <GitButton
          variant="ghost"
          size="iconSm"
          data-git-exit=""
          onClick={onExit}
          title={t("返回文件列表")}
          aria-label={t("返回文件列表")}
        >
          <GitIcon icon={ArrowLeft} size={15} />
        </GitButton>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h1 className="text-[15px] font-semibold leading-5 tracking-[-0.01em] text-foreground">{title}</h1>
          <span className="git-truncate text-[11px] text-muted-foreground" title={subtitle}>
            {subtitle}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <div className="relative" ref={branchWrapRef}>
          <GitButton
            ref={branchBtnRef}
            variant="outline"
            size="sm"
            data-git-branch-trigger=""
            disabled={repo.busy}
            aria-haspopup="menu"
            aria-expanded={branchOpen}
            title={t("切换分支")}
            onClick={() => {
              setPushOpen(false);
              setBranchOpen((open) => !open);
            }}
            className="max-w-[186px]"
          >
            <GitIcon icon={GitBranch} size={14} className="text-git-strong" />
            <span className="git-truncate">{repo.branch}</span>
            <GitIcon icon={ChevronDown} size={13} className="text-muted-foreground" />
          </GitButton>

          {branchOpen ? (
            <div
              role="menu"
              aria-label={t("切换分支")}
              data-git-branch-menu=""
              className="popover-surface absolute left-0 top-[calc(100%+6px)] z-50 w-[300px] max-w-[calc(100vw-24px)] p-1.5"
            >
              <div className="px-2 pb-1 pt-1 text-[10px] font-semibold tracking-wide text-muted-foreground">
                {t("切换分支")}
              </div>
              {repo.branches.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  role="menuitemradio"
                  data-git-branch-item={item.name}
                  aria-checked={item.current}
                  disabled={repo.busy}
                  onClick={() => {
                    if (!item.current) void repo.switchBranch(item.name);
                    setBranchOpen(false);
                    requestAnimationFrame(() => branchBtnRef.current?.focus());
                  }}
                  className={cn(
                    "git-tr flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50",
                    item.current && "bg-accent/65",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-md",
                      item.current ? "bg-git-soft text-git-ink" : "bg-muted text-muted-foreground",
                    )}
                  >
                    <GitIcon icon={item.current ? Check : GitBranch} size={13} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="git-truncate text-xs font-medium text-foreground">{item.name}</span>
                      {item.current ? (
                        <span className="shrink-0 text-[9.5px] font-semibold text-primary">{t("当前")}</span>
                      ) : null}
                    </span>
                    <span className="git-truncate text-[10px] leading-4 text-muted-foreground">
                      {item.lastSubject || t("暂无提交")}
                    </span>
                  </span>
                  <span className="git-nowrap flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground">
                    {item.ahead > 0 ? <span title={t("领先 {n} 个提交", { n: item.ahead })}>↑{item.ahead}</span> : null}
                    {item.behind > 0 ? <span title={t("落后 {n} 个提交", { n: item.behind })}>↓{item.behind}</span> : null}
                  </span>
                </button>
              ))}
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                data-git-new-branch=""
                onClick={() => {
                  setBranchOpen(false);
                  onNewBranch();
                }}
                className="git-tr flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <GitIcon icon={Plus} size={14} className="text-muted-foreground" />
                {t("新建分支…")}
              </button>
            </div>
          ) : null}
        </div>

        <span className="mx-0.5 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />

        <div className="flex items-center gap-0.5" role="group" aria-label={t("同步与远端操作")}>
          <GitButton
            variant="ghost"
            size="sm"
            data-git-fetch=""
            disabled={repo.busy}
            onClick={() => void repo.fetch()}
            title={t("Fetch：获取远端更新（不合并）")}
            aria-label={t("Fetch 获取远端更新")}
            aria-busy={syncing === "fetch"}
          >
            <GitIcon
              icon={syncing === "fetch" ? LoaderCircle : CloudDownload}
              size={14}
              className={syncing === "fetch" ? "animate-spin" : undefined}
            />
            <span className="sync-label">{syncing === "fetch" ? t("获取中") : "Fetch"}</span>
          </GitButton>

          <GitButton
            variant={repo.behind > 0 ? "soft" : "ghost"}
            size="sm"
            data-git-pull=""
            disabled={repo.busy}
            onClick={() => void repo.pull()}
            title={
              !repo.hasUpstream
                ? t("Pull：当前分支还没有上游分支")
                : repo.behind > 0
                  ? t("Pull：拉取并快进 {n} 个提交", { n: repo.behind })
                  : t("Pull：拉取远端更新")
            }
            aria-label={repo.behind > 0 ? t("Pull 拉取 {n} 个提交", { n: repo.behind }) : t("Pull 拉取远端更新")}
            aria-busy={syncing === "pull"}
          >
            <GitIcon
              icon={syncing === "pull" ? LoaderCircle : ArrowDown}
              size={14}
              className={syncing === "pull" ? "animate-spin" : undefined}
            />
            <span className="sync-label">{syncing === "pull" ? t("拉取中") : "Pull"}</span>
            {repo.behind > 0 ? (
              <span data-git-behind={repo.behind} className="ml-0.5 rounded bg-primary/10 px-1 font-mono text-[10px] font-semibold text-primary tabular-nums">
                {repo.behind}
              </span>
            ) : null}
          </GitButton>

          <div className="relative" ref={pushWrapRef}>
            <GitButton
              ref={pushBtnRef}
              variant={repo.ahead > 0 ? "soft" : "ghost"}
              size="sm"
              data-git-push=""
              disabled={pushDisabled}
              onClick={() => {
                setBranchOpen(false);
                setPushOpen((open) => !open);
              }}
              title={repo.ahead === 0 ? t("没有待推送的提交") : t("Push：推送 {n} 个本地提交", { n: repo.ahead })}
              aria-label={repo.ahead > 0 ? t("Push 推送 {n} 个提交", { n: repo.ahead }) : t("Push 没有待推送的提交")}
              aria-haspopup="dialog"
              aria-expanded={pushOpen}
              aria-busy={syncing === "push"}
            >
              <GitIcon
                icon={syncing === "push" ? LoaderCircle : ArrowUp}
                size={14}
                className={syncing === "push" ? "animate-spin" : undefined}
              />
              <span className="sync-label">{syncing === "push" ? t("推送中") : "Push"}</span>
              {repo.ahead > 0 ? (
                <span data-git-ahead={repo.ahead} className="ml-0.5 rounded bg-primary/10 px-1 font-mono text-[10px] font-semibold text-primary tabular-nums">
                  {repo.ahead}
                </span>
              ) : null}
            </GitButton>

            {pushOpen ? (
              <div
                role="dialog"
                aria-label={t("确认推送")}
                data-git-push-confirm=""
                className="popover-surface absolute right-0 top-[calc(100%+6px)] z-50 w-[326px] max-w-[calc(100vw-24px)] p-3"
              >
                <div className="flex items-start gap-2.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-git-soft text-git-ink">
                    <GitIcon icon={UploadCloud} size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-xs font-semibold text-foreground">
                      {t("推送到 {remote}/{branch}", { remote, branch: repo.branch })}
                    </h2>
                    <p className="mt-0.5 text-[10.5px] leading-4 text-muted-foreground">
                      {repo.hasUpstream
                        ? t("以下提交将推送至远端分支。")
                        : t("这是该分支的首次推送，完成后会自动建立上游关联。")}
                    </p>
                  </div>
                </div>

                <ul data-git-pending-list="" className="mt-2.5 space-y-1 rounded-md border bg-muted/35 p-1.5">
                  {repo.pendingCommits.slice(0, 3).map((commit) => (
                    <li key={commit.hash} className="flex min-w-0 items-center gap-2 px-1 py-0.5">
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{commit.short}</span>
                      <span className="git-truncate min-w-0 flex-1 text-[11px] text-foreground">{commit.subject}</span>
                    </li>
                  ))}
                  {repo.pendingCommits.length === 0 ? (
                    <li className="px-1 text-[10px] text-muted-foreground">{t("待推送提交尚未读取")}</li>
                  ) : null}
                  {repo.ahead > 3 ? (
                    <li className="px-1 text-[10px] text-muted-foreground">
                      {t("另有 {n} 个提交", { n: repo.ahead - 3 })}
                    </li>
                  ) : null}
                </ul>

                {/* 按钮行可换行、主按钮限宽截断：德 / 西 / 葡 / 日的「推送并关联上游」比中文长得多，
                    nowrap 按钮不兜底会溢出定宽弹层 */}
                <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
                  <GitButton
                    variant="ghost"
                    size="xs"
                    disabled={repo.busy}
                    onClick={() => {
                      setPushOpen(false);
                      requestAnimationFrame(() => pushBtnRef.current?.focus());
                    }}
                  >
                    {t("取消")}
                  </GitButton>
                  <GitButton
                    variant="primary"
                    size="xs"
                    data-git-push-confirm-button=""
                    disabled={repo.busy}
                    className="min-w-0 max-w-full"
                    onClick={() => void confirmPush()}
                  >
                    <GitIcon
                      icon={syncing === "push" ? LoaderCircle : RefreshCw}
                      size={12}
                      className={syncing === "push" ? "animate-spin" : undefined}
                    />
                    <span className="git-truncate">
                      {syncing === "push"
                        ? t("正在推送…")
                        : repo.hasUpstream
                          ? t("推送 {n} 个提交", { n: repo.ahead })
                          : t("推送 {n} 个提交并关联上游", { n: repo.ahead })}
                    </span>
                  </GitButton>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
