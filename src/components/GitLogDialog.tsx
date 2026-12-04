import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  History,
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/LanguageProvider";
import { isMac } from "@/lib/keymap";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";
import { visibleRange, ROW_HEIGHT } from "@/lib/virtual-scroll";
import {
  gitCommitChanges,
  gitFileDiff,
  gitLog,
  type GitChange,
  type GitCommit,
} from "@/lib/api";
import { STATUS_CLS } from "@/lib/git-status";

/** Git 日志面板请求对象（App 侧动作置值、关闭置 null）。 */
export interface GitLogRequest {
  dir: string;
  /** 文件模式：仅列触及该文件的提交 */
  file?: string;
  /** 初始选中提交（「与提交比较…」选中后带入选中态） */
  initialCommit?: string;
  /** 初始右栏模式：vsWorktree = 该提交⇄当前工作区 */
  initialMode?: "commit" | "vsWorktree";
}

/** ISO 作者日期 → "YYYY-MM-DD HH:mm"（git --date=iso 的作者本地时区墙钟） */
function shortDate(iso: string): string {
  return iso.length >= 16 ? iso.slice(0, 16).replace("T", " ") : iso;
}

/** git 空树对象（SHA-1 恒定，仓库无关）：根提交没有 `${short}~`，diff 的"父侧"用它 */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** 「父侧」引用：有父用 `${short}~`，根提交用空树对象 */
function parentSide(c: GitCommit): string {
  return c.parents ? `${c.short}~` : EMPTY_TREE;
}

/** 变更行：状态徽章 + 路径（重命名显示 old → new）。点击查看该文件差异。 */
function ChangeRow({
  change,
  onOpen,
}: {
  change: GitChange;
  onOpen: (c: GitChange) => void;
}) {
  const label =
    change.old_path != null ? `${change.old_path} → ${change.path}` : change.path;
  return (
    <button
      data-git-change-row=""
      onClick={() => onOpen(change)}
      className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[12px] hover:bg-accent"
      title={label}
    >
      <span
        className={`w-4 shrink-0 text-center font-mono text-[11px] font-semibold ${STATUS_CLS[change.status] ?? "text-muted-foreground"}`}
      >
        {change.status}
      </span>
      <span className="min-w-0 truncate font-mono">{label}</span>
    </button>
  );
}

/**
 * Git 日志面板（v0.54，最大化模态）：左栏提交列表（虚拟滚动 + 加载更多分页），
 * 右栏选中提交详情 + 「该提交变更｜与当前比较」切换 + 变更文件列表；
 * 点文件 → unified diff → TextDiffDialog（patchText，由 App 注入回调打开）。
 * 文件模式（req.file）：左栏仅该文件提交（--follow 跨重命名），右栏直接显示该提交
 * 时该文件的差异，附「与当前比较」。z-[82]：低于 TextDiffDialog(85)，diff 叠其上。
 */
export function GitLogDialog({
  req,
  onOpenDiff,
  onClose,
}: {
  req: GitLogRequest;
  /** 打开 unified diff 文本视图（App → TextDiffDialog patchText） */
  onOpenDiff: (title: string, text: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  useModalLayer("gitLog", 82, true);
  const { dir, file } = req;
  // 窗口最大化（F11 / mod+shift+F / Alt+Enter，同提交面板口径）。默认已近全屏
  // （94vw×92vh），最大化补满到视口 -24px；不持久化。
  const [maximized, setMaximized] = useState(false);
  const maximizeKeys = isMac ? "⌘⇧F / ⌥↩" : "F11 / Ctrl+Shift+F / Alt+Enter";

  // ---- 左栏提交列表（分页） ----
  const PAGE_SIZE = 200;
  const [commits, setCommits] = useState<GitCommit[]>([]);
  /** 最后一页条数：恰好整页取完但下一页为空时，不再显示「加载更多」 */
  const [lastPageLen, setLastPageLen] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(400);

  const loadPage = useCallback(
    (skip: number, replace: boolean) => {
      setListLoading(true);
      setListError(null);
      gitLog(dir, file, skip, PAGE_SIZE)
        .then((page) => {
          setLastPageLen(page.length);
          setCommits((prev) => (replace ? page : [...prev, ...page]));
          setListLoading(false);
        })
        .catch((e) => {
          setListError(String(e));
          setListLoading(false);
        });
    },
    [dir, file],
  );

  useEffect(() => {
    setCommits([]);
    setLastPageLen(0);
    setFilter("");
    setScrollTop(0);
    loadPage(0, true);
  }, [loadPage]);

  const hasMore = !listLoading && !listError && lastPageLen >= PAGE_SIZE;
  const loadMore = () => loadPage(commits.length, false);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return commits;
    return commits.filter((c) =>
      `${c.subject} ${c.short} ${c.hash} ${c.author}`.toLowerCase().includes(q),
    );
  }, [commits, filter]);

  // ---- 右栏：选中提交 + 模式 + 变更列表 ----
  const [selected, setSelected] = useState<GitCommit | null>(null);
  const [mode, setMode] = useState<"commit" | "vsWorktree">("commit");
  const [changes, setChanges] = useState<GitChange[] | null>(null);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 初始选中：req.initialCommit（与提交比较…带入）否则首页第一条
  const initAppliedRef = useRef(false);
  useEffect(() => {
    if (initAppliedRef.current || commits.length === 0) return;
    initAppliedRef.current = true;
    if (req.initialCommit) {
      const hit = commits.find((c) => c.hash.startsWith(req.initialCommit!));
      if (hit) setSelected(hit);
    }
    if (!selected) setSelected(commits[0]);
    if (req.initialMode) setMode(req.initialMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commits]);

  // 选中/模式变化 → 拉变更列表（文件模式拉该提交时该文件的 diff 交由下方 ViewDiff）
  useEffect(() => {
    if (!selected || file) {
      if (!file) setChanges(null);
      return;
    }
    let alive = true;
    setChanges(null);
    setChangesError(null);
    gitCommitChanges(dir, selected.hash, mode === "vsWorktree")
      .then((v) => {
        if (alive) setChanges(v);
      })
      .catch((e) => {
        if (alive) setChangesError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [dir, selected, mode, file]);

  /** 打开某条变更的 diff（commit 模式：父提交⇄该提交，根提交父侧=空树；vsWorktree：该提交⇄工作区） */
  const openChangeDiff = (c: GitChange) => {
    if (!selected) return;
    const from = mode === "vsWorktree" ? selected.hash : parentSide(selected);
    const to = mode === "vsWorktree" ? undefined : selected.short;
    setBusy(true);
    gitFileDiff(dir, from, to, c.path)
      .then((text) => {
        setBusy(false);
        const where = mode === "vsWorktree" ? t("工作区") : selected.short;
        onOpenDiff(`${c.path}（${selected.short} → ${where}）`, text);
      })
      .catch((e) => {
        setBusy(false);
        setChangesError(String(e));
      });
  };

  /** 文件模式：选中提交 → 该文件在该提交的差异（父提交⇄该提交）；根提交无父报错透出 */
  const [fileDiffError, setFileDiffError] = useState<string | null>(null);
  const openFileDiffAt = (c: GitCommit, vsWorktree = false) => {
    setBusy(true);
    setFileDiffError(null);
    const from = vsWorktree ? c.hash : parentSide(c);
    const to = vsWorktree ? undefined : c.short;
    gitFileDiff(dir, from, to, file)
      .then((text) => {
        setBusy(false);
        const where = vsWorktree ? t("工作区") : c.short;
        onOpenDiff(`${file}（${c.short} → ${where}）`, text);
      })
      .catch((e) => {
        setBusy(false);
        setFileDiffError(String(e));
      });
  };

  const viewWholePatch = () => {
    if (!selected) return;
    setBusy(true);
    setChangesError(null);
    gitFileDiff(dir, parentSide(selected), selected.short)
      .then((text) => {
        setBusy(false);
        onOpenDiff(`${t("提交")} ${selected.short} ${t("完整补丁")}`, text);
      })
      .catch((e) => {
        setBusy(false);
        setChangesError(String(e));
      });
  };

  const [copied, setCopied] = useState(false);
  const copyHash = () => {
    if (!selected) return;
    void navigator.clipboard?.writeText(selected.hash).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };

  // Esc 关闭 + 最大化切换（仅栈顶响应；TextDiffDialog 在其上层时 Esc 归 diff 管）
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopModalLayer("gitLog")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      const maximizeKey =
        e.key === "F11" ||
        (e.key === "F" && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey) ||
        (e.key === "Enter" && e.altKey);
      if (maximizeKey) {
        e.preventDefault();
        e.stopPropagation();
        setMaximized((m) => !m);
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);

  // 视口高度（虚拟滚动）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    setViewportH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const range = visibleRange(filtered.length, scrollTop, viewportH);
  const rows = filtered.slice(range.start, range.end);

  return (
    <div
      data-git-log=""
      className="fixed inset-0 z-[82] flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
        style={
          maximized
            ? { width: "calc((100vw - 24px) / var(--rdir-zoom, 1))", height: "calc((100vh - 24px) / var(--rdir-zoom, 1))" }
            : {
                width: "calc(94vw / var(--rdir-zoom, 1))",
                height: "calc(92vh / var(--rdir-zoom, 1))",
              }
        }
      >
        {/* 头部 */}
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <History className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-semibold">
            {file ? t("文件 Git 日志") : t("Git 日志")}
          </span>
          {file && (
            <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={file}>
              {file}
            </span>
          )}
          {!file && (
            <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={dir}>
              {dir}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <button
              data-testid="git-log-maximize"
              onClick={() => setMaximized((m) => !m)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title={maximized ? t("还原窗口（{keys}）", { keys: maximizeKeys }) : t("最大化（{keys}）", { keys: maximizeKeys })}
            >
              {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <Button variant="outline" size="sm" className="gap-1" onClick={() => loadPage(0, true)}>
              <RefreshCw className="h-3.5 w-3.5" /> {t("刷新")}
            </Button>
            <Button variant="outline" size="sm" onClick={onClose}>
              {t("关闭")}
            </Button>
          </div>
        </div>

        {/* 左列为主（提交列表 3 : 详情 1）。右轨道必须 minmax(0,1fr)——裸 fr 的自动
            最小尺寸 = 内容 min-content，选中长主题提交时右栏被撑爆、左栏挤到下限
            （dts feat-git_gitlog-left-col-shrink）；左轨道同理以固定 min 兜底。 */}
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,3fr)_minmax(0,1fr)]">
          {/* 左栏：提交列表 */}
          <div data-git-list-col="" className="flex min-h-0 flex-col border-r">
            <div className="border-b px-2 py-1.5">
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={t("过滤提交（主题 / hash / 作者）…")}
                className="w-full rounded border bg-muted/20 px-2 py-1 text-[12px] outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <div
              ref={scrollRef}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              className="min-h-0 flex-1 overflow-y-auto"
            >
              {listError ? (
                <div className="p-3 text-[12px] text-destructive">{listError}</div>
              ) : filtered.length === 0 && !listLoading ? (
                <div className="p-3 text-[12px] text-muted-foreground">
                  {commits.length === 0 ? t("没有提交（空仓库）") : t("无匹配提交")}
                </div>
              ) : (
                <div className="relative" style={{ height: filtered.length * ROW_HEIGHT }}>
                  <div style={{ transform: `translateY(${range.padTop}px)` }}>
                    {rows.map((c) => (
                      <button
                        key={c.hash}
                        data-git-commit-row={c.short}
                        onClick={() => {
                          setSelected(c);
                          if (file) setFileDiffError(null);
                        }}
                        className={`flex w-full items-center gap-2 px-2 text-left text-[12px] hover:bg-accent ${
                          selected?.hash === c.hash ? "bg-accent" : ""
                        }`}
                        style={{ height: ROW_HEIGHT }}
                        title={`${c.short} ${c.subject}`}
                      >
                        {c.is_head ? (
                          <GitBranch className="h-3 w-3 shrink-0 text-primary" />
                        ) : (
                          <span className="w-3 shrink-0" />
                        )}
                        <span className="w-14 shrink-0 font-mono text-[11px] text-muted-foreground">
                          {c.short}
                        </span>
                        <span className="min-w-0 truncate">{c.subject}</span>
                        <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                          {c.author} · {shortDate(c.date_iso)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {hasMore && (
                <div className="border-t px-2 py-2">
                  <Button variant="outline" size="sm" className="w-full" onClick={loadMore}>
                    {t("加载更多")}
                  </Button>
                </div>
              )}
              {listLoading && (
                <div className="p-2 text-[12px] text-muted-foreground">{t("读取中…")}</div>
              )}
            </div>
          </div>

          {/* 右栏：提交详情 */}
          <div data-git-detail-col="" className="flex min-h-0 flex-col">
            {!selected ? (
              <div className="flex flex-1 items-center justify-center text-[12px] text-muted-foreground">
                {t("选择左侧提交查看详情")}
              </div>
            ) : (
              <>
                <div className="border-b px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <GitCommitHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate text-[13px] font-medium" title={selected.subject}>
                      {selected.subject}
                    </span>
                    {selected.is_head && (
                      <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                        HEAD
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                    <span>{selected.author}</span>
                    <span>{shortDate(selected.date_iso)}</span>
                    <span className="font-mono" title={selected.hash}>
                      {selected.hash}
                    </span>
                    <button
                      onClick={copyHash}
                      className="rounded p-0.5 hover:bg-accent"
                      title={t("复制完整 hash")}
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    {copied && <span className="text-primary">{t("已复制")}</span>}
                    <div className="ml-auto flex items-center gap-1.5">
                      {!file && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="gap-1"
                          onClick={viewWholePatch}
                          disabled={busy}
                        >
                          <FileDiff className="h-3.5 w-3.5" /> {t("查看完整补丁")}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {file ? (
                  /* 文件模式：右栏直接展示该文件在该提交的差异入口 */
                  <div className="flex min-h-0 flex-1 flex-col items-start gap-2 overflow-y-auto p-4">
                    <Button
                      size="sm"
                      className="gap-1"
                      onClick={() => openFileDiffAt(selected)}
                      disabled={busy}
                    >
                      <FileDiff className="h-3.5 w-3.5" />
                      {t("查看此提交中该文件的变更（相对父提交）")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1"
                      onClick={() => openFileDiffAt(selected, true)}
                      disabled={busy}
                    >
                      <GitCompare className="h-3.5 w-3.5" />
                      {t("与当前比较（相对工作区）")}
                    </Button>
                    {fileDiffError && (
                      <div className="text-[12px] text-destructive">{fileDiffError}</div>
                    )}
                    {busy && <div className="text-[12px] text-muted-foreground">{t("读取中…")}</div>}
                  </div>
                ) : (
                  <>
                    {/* 模式切换：该提交变更（⇄父提交）/ 与当前比较（⇄工作区） */}
                    <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5">
                      <Button
                        variant={mode === "commit" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setMode("commit")}
                      >
                        {t("该提交变更")}
                      </Button>
                      <Button
                        variant={mode === "vsWorktree" ? "default" : "outline"}
                        size="sm"
                        className="gap-1"
                        onClick={() => setMode("vsWorktree")}
                      >
                        <GitCompare className="h-3.5 w-3.5" /> {t("与当前比较")}
                      </Button>
                      <span className="ml-auto text-[10px] text-muted-foreground">
                        {mode === "vsWorktree" ? t("不含未跟踪文件") : ""}
                      </span>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto p-2">
                      {changesError ? (
                        <div className="p-2 text-[12px] text-destructive">{changesError}</div>
                      ) : changes === null ? (
                        <div className="p-2 text-[12px] text-muted-foreground">{t("读取中…")}</div>
                      ) : changes.length === 0 ? (
                        <div className="p-2 text-[12px] text-muted-foreground">
                          {mode === "vsWorktree"
                            ? t("该提交与当前工作区无差异")
                            : t("该提交无变更（如为 merge 提交）")}
                        </div>
                      ) : (
                        changes.map((c) => <ChangeRow key={`${c.status}:${c.path}`} change={c} onOpen={openChangeDiff} />)
                      )}
                      {busy && (
                        <div className="p-2 text-[12px] text-muted-foreground">{t("读取中…")}</div>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
