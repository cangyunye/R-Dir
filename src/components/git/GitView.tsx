import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import { GitSidebar } from "./GitSidebar";
import { GitHeader } from "./GitHeader";
import { ChangesView } from "./ChangesView";
import { HistoryView } from "./HistoryView";
import { BranchDialog } from "./BranchDialog";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { useGitRepo, type GitToastInput, type GitViewHost, type ToastTone } from "@/hooks/useGitRepo";
import type { GitView as GitViewKind } from "@/lib/git-path";
import "./git.css";

/** 窄窗格断点（按窗格自身宽度，分屏时各窗格独立；原型按窗口宽度的等价折算） */
const STACK_BELOW = 720;
const COLLAPSE_BELOW = 940;
const HIDE_SIDEBAR_BELOW = 560;

interface ToastItem extends GitToastInput {
  id: number;
}

const TONE_ICON = {
  success: CheckCircle2,
  info: Info,
  error: CircleAlert,
} as const;

const TONE_COLOR: Record<ToastTone, string> = {
  success: "var(--ok-ink)",
  info: "var(--primary)",
  error: "var(--destructive)",
};

/** Git 视图内的操作通知（右下角、状态栏之上；可带一个动作按钮，如提交后的「查看历史」） */
function GitToasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  const t = useT();
  return (
    <div
      data-git-toasts=""
      className="pointer-events-none absolute bottom-3 right-3 z-40 flex w-[min(340px,calc(100%-24px))] flex-col gap-2"
      aria-live="polite"
      aria-label={t("操作通知")}
    >
      {toasts.map((toast) => {
        const Glyph = TONE_ICON[toast.tone];
        return (
          <div
            key={toast.id}
            data-git-toast={toast.tone}
            role={toast.tone === "error" ? "alert" : "status"}
            className="toast-card pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-popover px-3 py-2.5 text-popover-foreground shadow-elevate"
          >
            <span className="mt-0.5 shrink-0" style={{ color: TONE_COLOR[toast.tone] }}>
              <GitIcon icon={Glyph} size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-xs leading-5 text-foreground">{toast.message}</p>
              {toast.action ? (
                <button
                  type="button"
                  data-git-toast-action=""
                  onClick={() => {
                    toast.action?.onClick();
                    onDismiss(toast.id);
                  }}
                  className="git-tr mt-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  {toast.action.label}
                </button>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={t("关闭")}
              onClick={() => onDismiss(toast.id)}
              className="git-tr -mr-1 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <GitIcon icon={X} size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** 绝对 / 根相对的聚焦路径 → 仓库根相对（与 porcelain 路径同基准）。
 *  比较时两边都去掉首尾斜杠——POSIX 根 `/srv/repo` 带首斜杠而归一后的聚焦路径不带，
 *  只剥一边会让前缀永远对不上。 */
function relFocus(focus: string, root: string): string {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const f = norm(focus);
  const r = norm(root);
  const ci = r !== "" && f.toLowerCase().startsWith(`${r.toLowerCase()}/`);
  return ci ? f.slice(r.length + 1) : f;
}

/**
 * Git 视图（v0.66，`git://` 虚拟窗格）：Git 侧栏 + 头部（分支 / Fetch / Pull / Push）+
 * 更改 / 历史双视图 + 视图内通知 + 新建分支对话框。
 * 宿主在 SplitView 的窗格里（pane.path = 真实仓库目录），对外只经 GitViewHost 与
 * App 交互（刷新窗格 / 确认切换 / 网络任务 / 错误留底）。
 */
export function GitView({
  root,
  initialView = "changes",
  focus,
  focusKey,
  refreshKey,
  host,
  onExit,
  onViewChange,
  onBranchDialogChange,
}: {
  /** 仓库目录（窗格 pane.path） */
  root: string;
  /** 初始子视图（入口 / 会话快照带入） */
  initialView?: GitViewKind;
  /** 打开后聚焦的更改文件（右键文件 → Git 提交…；绝对路径或仓库根相对） */
  focus?: string;
  /** 聚焦请求的时间戳：视图已开着时再次聚焦同一文件，focus 字符串不变，靠它识别新请求 */
  focusKey?: number;
  /** 窗格刷新键：F5 / fs_watch 触发整仓重拉 */
  refreshKey: number;
  host: GitViewHost;
  /** 返回文件列表（头部返回按钮） */
  onExit: () => void;
  /** 子视图切换（App 写回窗格状态，随会话保存） */
  onViewChange?: (view: GitViewKind) => void;
  /** 分支对话框开合（App 据此暂停全局快捷键） */
  onBranchDialogChange?: (open: boolean) => void;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [branchDialogOpen, setBranchDialogOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  const toastTimers = useRef<number[]>([]);

  const addToast = useCallback((input: GitToastInput) => {
    const id = (toastSeq.current += 1);
    setToasts((prev) => [...prev.slice(-2), { ...input, id }]);
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, input.action ? 6500 : 4200);
    toastTimers.current.push(timer);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    return () => {
      toastTimers.current.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  // 窗格宽度 → 布局档位
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 1200);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const repo = useGitRepo(root, refreshKey, initialView, addToast, host);

  useEffect(() => {
    onViewChange?.(repo.view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo.view]);

  useEffect(() => {
    onBranchDialogChange?.(branchDialogOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchDialogOpen]);

  // 入口指定的子视图变化时跟随切换：视图已开着时又被导航（地址栏 git://…?view=、
  // 状态栏芯片 → 历史、复用另一窗格的视图）。自己切视图后 App 把 repo.view 写回窗格，
  // prop 回声与当前视图相同——不动作，否则会把刚设好的标签筛选清掉。
  const lastInitialViewRef = useRef(initialView);
  useEffect(() => {
    if (initialView === lastInitialViewRef.current) return;
    lastInitialViewRef.current = initialView;
    if (initialView !== repo.view) repo.changeView(initialView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialView]);

  // 「打开后聚焦某文件」：工作区首次读取完成后处理一次；focus 变化（视图已开着时又从
  // 另一个文件右键进来）重新处理。命中即选中，未命中提示。
  const lastFocusRef = useRef<string | undefined>(undefined);
  const lastFocusKeyRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!focus || !repo.loaded) return;
    if (lastFocusRef.current === focus && lastFocusKeyRef.current === focusKey) return;
    lastFocusRef.current = focus;
    lastFocusKeyRef.current = focusKey;
    const rel = relFocus(focus, root);
    const hit =
      repo.changes.find((c) => c.path === rel) ??
      repo.changes.find((c) => c.path.toLowerCase() === rel.toLowerCase());
    if (hit) {
      repo.changeView("changes");
      repo.selectChange(hit.path);
    } else if (!repo.loadError) {
      addToast({ tone: "info", message: t("「{name}」没有未提交的更改", { name: rel.split("/").pop() ?? rel }) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, focusKey, repo.loaded, repo.changes]);

  const narrow = width < STACK_BELOW;
  const effectiveCollapsed = sidebarCollapsed || width < COLLAPSE_BELOW;
  const hideSidebar = width < HIDE_SIDEBAR_BELOW;

  return (
    <div
      ref={rootRef}
      data-git-view=""
      data-git-root={root}
      data-narrow={narrow ? "true" : "false"}
      className="git-view relative"
    >
      {repo.loadError ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-lg bg-destructive/10 text-destructive">
            <GitIcon icon={CircleAlert} size={24} />
          </span>
          <div className="space-y-1">
            <h3 data-git-view-error="" className="text-sm font-semibold text-foreground">
              {t("无法打开 Git 视图")}
            </h3>
            <p className="max-w-[420px] font-mono text-xs leading-relaxed text-muted-foreground">
              {repo.root}
            </p>
            <p className="max-w-[420px] text-xs leading-relaxed text-muted-foreground">{repo.loadError}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <GitButton variant="outline" size="sm" data-git-view-retry="" onClick={() => repo.refresh()}>
              {t("重试")}
            </GitButton>
            <GitButton variant="primary" size="sm" data-git-view-exit="" onClick={onExit}>
              {t("返回文件列表")}
            </GitButton>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1">
          {!hideSidebar ? (
            <GitSidebar
              repo={repo}
              collapsed={effectiveCollapsed}
              onNewBranch={() => setBranchDialogOpen(true)}
              onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
              hideCollapseControl={narrow}
            />
          ) : null}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <GitHeader repo={repo} onNewBranch={() => setBranchDialogOpen(true)} onExit={onExit} />
            <div className={cn("git-body", !repo.loaded && "opacity-70")}>
              {repo.view === "changes" ? <ChangesView repo={repo} /> : <HistoryView repo={repo} />}
            </div>
          </main>
        </div>
      )}

      <BranchDialog
        open={branchDialogOpen}
        currentBranch={repo.branch}
        onClose={() => setBranchDialogOpen(false)}
        onCreate={repo.createBranch}
      />

      <GitToasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
