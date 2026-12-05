import { useEffect, useRef, useState } from "react";
import { Check, Copy, Minus, X } from "lucide-react";
import { useT } from "@/lib/LanguageProvider";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";
import type { GitTaskState } from "@/components/TaskPanel";

/**
 * Git 命令输出窗口（v0.54，v0.54.1 活流化）：pull/push 启动即弹出（不再等命令
 * 结束），输出随 `git-output` 事件逐行实时流入（task.lines 由 App 侧聚合）；
 * 约 10 行可视高度、右侧滚动条上下拉、自动滚底；可一键复制全部输出。
 * 「最小化」收起到左下角任务面板行（点击行随时重开）；Esc 亦为最小化。
 */
export function GitOutputDialog({
  task,
  onMinimize,
  onClose,
}: {
  task: GitTaskState;
  /** 最小化：窗口收起，任务保留在左下角面板（可点击重开） */
  onMinimize: () => void;
  /** 关闭：窗口收起（已完成任务随后自动清除） */
  onClose: () => void;
}) {
  const t = useT();
  useModalLayer("gitOutput", 75, true);
  const [copied, setCopied] = useState(false);
  const textRef = useRef<HTMLPreElement>(null);

  // 新行到达自动滚底（用户手动上滚查看历史时不打扰）
  const linesKey = task.lines.length;
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [linesKey]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopModalLayer("gitOutput")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onMinimize();
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onMinimize]);

  const repo = task.dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || task.dir;
  const text = task.lines.join("\n");
  const copyAll = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };

  return (
    <div
      data-git-output=""
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onMinimize();
      }}
    >
      <div
        className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
        style={{
          width: "calc(min(720px, 92vw) / var(--rdir-zoom, 1))",
          height: "calc(min(340px, 62vh) / var(--rdir-zoom, 1))",
        }}
      >
        {/* 头部：动作名 + 仓库名 + 状态 + 最小化/复制/关闭 */}
        <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
          <span className="text-sm font-semibold">{task.title}</span>
          <span
            className="min-w-0 truncate text-[11px] text-muted-foreground"
            title={task.dir}
          >
            {repo}
          </span>
          {task.done && !task.failed && (
            <span className="shrink-0 text-[10px] text-ok">{t("完成")}</span>
          )}
          {task.failed && (
            <span className="shrink-0 text-[10px] text-destructive">{t("失败")}</span>
          )}
          {!task.done && (
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {t("进行中…")}
            </span>
          )}
          <button
            type="button"
            data-git-output-minimize=""
            onClick={onMinimize}
            title={t("最小化到任务面板")}
            className="ml-auto flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-xs hover:bg-muted"
          >
            <Minus className="h-3 w-3" /> {t("最小化")}
          </button>
          <button
            type="button"
            data-git-output-copy=""
            onClick={copyAll}
            title={t("复制全部")}
            className="flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-xs hover:bg-muted"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-ok" /> {t("已复制")}
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" /> {t("复制全部")}
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t("关闭")}
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {/* 输出正文：实时流入，超出右侧滚动 */}
        <pre
          data-testid="git-output-text"
          ref={textRef}
          className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-relaxed text-foreground"
        >
          {text || t("（正在启动 git…）")}
        </pre>
      </div>
    </div>
  );
}
