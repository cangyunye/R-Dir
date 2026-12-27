import { useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileDiff,
  GitBranch,
  Globe,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Tag,
} from "lucide-react";
import { GitIcon } from "./GitIcon";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { fetchAgePhrase, type GitRepoModel } from "@/hooks/useGitRepo";

function NavButton({
  icon,
  label,
  count,
  active,
  collapsed,
  onClick,
  testId,
}: {
  icon: typeof FileDiff;
  label: string;
  count?: number;
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      data-git-nav={testId}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      title={collapsed ? `${label}${count !== undefined ? `（${count}）` : ""}` : undefined}
      className={cn(
        "git-tr sidebar-row relative flex h-8 w-full items-center gap-2 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        active ? "bg-accent font-medium text-accent-foreground" : "text-foreground hover:bg-muted",
        collapsed && "justify-center px-0",
      )}
    >
      <GitIcon icon={icon} size={15} className={active ? "" : "text-muted-foreground"} />
      {!collapsed ? (
        <>
          <span className="flex-1 text-left">{label}</span>
          {count !== undefined ? (
            <span
              className={cn(
                "git-nowrap shrink-0 rounded px-1 font-mono text-[10px] tabular-nums",
                active ? "bg-background/65 text-accent-foreground" : "text-muted-foreground",
              )}
            >
              {count}
            </span>
          ) : null}
        </>
      ) : count !== undefined && count > 0 ? (
        <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-git-strong" aria-hidden="true" />
      ) : null}
    </button>
  );
}

function SidebarSection({
  title,
  count,
  open,
  onToggle,
  action,
  children,
}: {
  title: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex items-center gap-1 px-0.5 pb-1">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="git-tr flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <GitIcon icon={open ? ChevronDown : ChevronRight} size={12} />
          <span>{title}</span>
          {count !== undefined ? <span className="font-normal tabular-nums opacity-75">{count}</span> : null}
        </button>
        {action}
      </div>
      {open ? children : null}
    </section>
  );
}

/** Git 视图侧栏：仓库卡、更改 / 历史导航、分支（切换 + 新建）、远程摘要、标签跳转；
 *  窄窗格自动收成图标栏。 */
export function GitSidebar({
  repo,
  collapsed,
  onNewBranch,
  onToggleCollapsed,
  hideCollapseControl = false,
}: {
  repo: GitRepoModel;
  collapsed: boolean;
  onNewBranch: () => void;
  onToggleCollapsed: () => void;
  hideCollapseControl?: boolean;
}) {
  const t = useT();
  const [branchesOpen, setBranchesOpen] = useState(true);
  const [remotesOpen, setRemotesOpen] = useState(true);
  const [tagsOpen, setTagsOpen] = useState(true);
  const remote = repo.remoteName ?? "origin";
  const fetchedPhrase = fetchAgePhrase(t, repo.lastFetched);

  return (
    <aside
      className="git-sidebar flex shrink-0 flex-col border-r bg-sidebar select-none"
      data-collapsed={collapsed ? "true" : "false"}
      style={{ width: collapsed ? 48 : 196 }}
      aria-label={t("Git 仓库导航")}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn("flex flex-col", collapsed ? "items-center gap-2 p-1.5" : "gap-3 p-2")}>
          <div
            className={cn("flex w-full items-center gap-2", collapsed ? "justify-center py-1" : "px-1 pt-0.5")}
          >
            <span
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-git/25 bg-git-soft text-git-ink"
              title={`${repo.repoName} · ${t("Git 仓库")}`}
            >
              <GitIcon icon={GitBranch} size={15} />
            </span>
            {!collapsed ? (
              <div className="min-w-0 flex-1">
                <div className="git-truncate text-xs font-semibold leading-4 text-foreground">{repo.repoName}</div>
                <div className="git-truncate text-[10px] leading-4 text-muted-foreground">{t("Git 仓库")}</div>
              </div>
            ) : null}
          </div>

          {!collapsed ? (
            <div className="git-truncate px-1.5 font-mono text-[9.5px] leading-4 text-muted-foreground" title={repo.root}>
              {repo.root}
            </div>
          ) : null}

          <nav aria-label={t("Git 视图")} className={cn("flex w-full flex-col gap-0.5", collapsed && "items-center")}>
            <NavButton
              icon={FileDiff}
              testId="changes"
              label={t("更改")}
              count={repo.dirtyCount}
              active={repo.view === "changes"}
              collapsed={collapsed}
              onClick={() => repo.changeView("changes")}
            />
            <NavButton
              icon={History}
              testId="history"
              label={t("历史")}
              active={repo.view === "history"}
              collapsed={collapsed}
              onClick={() => repo.changeView("history")}
            />
          </nav>

          <div className="h-px w-full bg-border" aria-hidden="true" />

          {collapsed ? (
            <div className="flex flex-col items-center gap-1.5" aria-label={t("仓库摘要")}>
              <span
                className="grid h-8 w-8 place-items-center rounded-md bg-git-soft text-git-ink"
                title={t("当前分支：{branch}", { branch: repo.branch })}
              >
                <GitIcon icon={GitBranch} size={15} />
              </span>
              <span className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground" title={`${remote} · ${fetchedPhrase}`}>
                <GitIcon icon={Globe} size={15} />
              </span>
            </div>
          ) : (
            <div className="flex w-full flex-col gap-3">
              <SidebarSection
                title={t("分支")}
                count={repo.branches.length}
                open={branchesOpen}
                onToggle={() => setBranchesOpen((v) => !v)}
                action={
                  <button
                    type="button"
                    data-git-new-branch=""
                    onClick={onNewBranch}
                    aria-label={t("新建分支")}
                    title={t("新建分支")}
                    className="git-tr grid h-5 w-5 shrink-0 place-items-center rounded text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    <GitIcon icon={Plus} size={13} />
                  </button>
                }
              >
                <div className="flex flex-col gap-0.5">
                  {repo.branches.map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      data-git-side-branch={item.name}
                      aria-current={item.current ? "true" : undefined}
                      disabled={repo.busy}
                      title={item.current ? t("当前分支：{name}", { name: item.name }) : t("切换到 {name}", { name: item.name })}
                      onClick={() => {
                        if (!item.current) void repo.switchBranch(item.name);
                      }}
                      className={cn(
                        "git-tr sidebar-row flex w-full items-center gap-2 rounded px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-55",
                        item.current ? "bg-git-soft font-medium text-git-ink" : "text-foreground hover:bg-muted",
                      )}
                    >
                      <GitIcon
                        icon={item.current ? Check : GitBranch}
                        size={13}
                        className={item.current ? "text-git-strong" : "text-muted-foreground"}
                      />
                      <span className="git-truncate min-w-0 flex-1 text-[11.5px]">{item.name}</span>
                      <span className="git-nowrap flex shrink-0 items-center gap-1 font-mono text-[9.5px] leading-4 text-muted-foreground">
                        {item.ahead > 0 ? <span title={t("领先 {n} 个提交", { n: item.ahead })}>↑{item.ahead}</span> : null}
                        {item.behind > 0 ? <span title={t("落后 {n} 个提交", { n: item.behind })}>↓{item.behind}</span> : null}
                      </span>
                    </button>
                  ))}
                </div>
              </SidebarSection>

              <SidebarSection
                title={t("远程")}
                count={1}
                open={remotesOpen}
                onToggle={() => setRemotesOpen((v) => !v)}
              >
                <div className="px-2" data-git-remote-section="">
                  <div className="flex items-center gap-2 py-1 text-[11.5px]">
                    <GitIcon icon={Globe} size={13} className="text-muted-foreground" />
                    <span className="font-medium text-foreground">{remote}</span>
                    <span className="git-nowrap ml-auto shrink-0 text-[9.5px] text-muted-foreground">{fetchedPhrase}</span>
                  </div>
                  <div
                    className="git-truncate px-0.5 pb-1 font-mono text-[9.5px] leading-4 text-muted-foreground"
                    title={repo.originUrl ?? undefined}
                  >
                    {repo.originUrl ?? t("未配置远端地址")}
                  </div>
                </div>
              </SidebarSection>

              <SidebarSection
                title={t("标签")}
                count={repo.tags.length}
                open={tagsOpen}
                onToggle={() => setTagsOpen((v) => !v)}
              >
                <div className="flex flex-col gap-0.5">
                  {repo.tags.length === 0 ? (
                    <div className="px-2 py-1 text-[10.5px] text-muted-foreground">{t("暂无标签")}</div>
                  ) : (
                    repo.tags.slice(0, 60).map((tag) => {
                      const active = repo.view === "history" && repo.filter === tag.name;
                      return (
                        <button
                          key={tag.name}
                          type="button"
                          data-git-tag={tag.name}
                          onClick={() => repo.selectTag(tag)}
                          title={t("查看标签 {name} 对应的提交", { name: tag.name })}
                          className={cn(
                            "git-tr sidebar-row flex w-full items-center gap-2 rounded px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                            active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                          )}
                        >
                          <GitIcon icon={Tag} size={13} className="text-muted-foreground" />
                          <span className="git-truncate min-w-0 flex-1 font-mono text-[11px]">{tag.name}</span>
                          <span className="git-nowrap shrink-0 font-mono text-[9.5px] text-muted-foreground">{tag.short}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </SidebarSection>
            </div>
          )}
        </div>
      </div>

      {!hideCollapseControl ? (
        <button
          type="button"
          data-git-sidebar-toggle=""
          onClick={onToggleCollapsed}
          aria-label={collapsed ? t("展开侧栏") : t("收起侧栏")}
          title={collapsed ? t("展开侧栏") : t("收起侧栏")}
          className={cn(
            "git-tr flex h-8 shrink-0 items-center gap-2 border-t text-[11px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60",
            collapsed ? "justify-center px-0" : "px-3",
          )}
        >
          <GitIcon icon={collapsed ? PanelLeftOpen : PanelLeftClose} size={14} />
          {!collapsed ? <span>{t("收起侧栏")}</span> : null}
        </button>
      ) : null}
    </aside>
  );
}
