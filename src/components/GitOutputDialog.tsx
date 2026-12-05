import { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { useT } from "@/lib/LanguageProvider";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";

export interface GitOutputRequest {
  /** 标题（拉取仓库 / 推送到远端……，复用既有动作键） */
  title: string;
  /** 仓库目录（副标题展示仓库名） */
  dir: string;
  /** 命令完整输出 */
  summary: string;
}

/**
 * Git 命令输出窗口（v0.54）：pull/push 等长输出不再塞操作气泡（气泡只显示
 * 首行 120 字符，长输出憋在一起）——紧凑窗口：约 10 行高、右侧滚动条上下拉、
 * 等宽字体长行折行、一键复制全部输出。z-75：高于常规弹层、低于 gitLog/diff 系。
 */
export function GitOutputDialog({
  req,
  onClose,
}: {
  req: GitOutputRequest;
  onClose: () => void;
}) {
  const t = useT();
  useModalLayer("gitOutput", 75, true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopModalLayer("gitOutput")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);

  const repo =
    req.dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || req.dir;
  const copyAll = () => {
    void navigator.clipboard?.writeText(req.summary).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };

  return (
    <div
      data-git-output=""
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
        style={{
          width: "calc(min(720px, 92vw) / var(--rdir-zoom, 1))",
          height: "calc(min(340px, 62vh) / var(--rdir-zoom, 1))",
        }}
      >
        {/* 头部：动作名 + 仓库名 + 复制全部/关闭 */}
        <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
          <span className="text-sm font-semibold">{req.title}</span>
          <span
            className="min-w-0 truncate text-[11px] text-muted-foreground"
            title={req.dir}
          >
            {repo}
          </span>
          <button
            type="button"
            data-git-output-copy=""
            onClick={copyAll}
            title={t("复制全部")}
            className="ml-auto flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-xs hover:bg-muted"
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
        {/* 输出正文：约 10 行可视高度，超出右侧滚动 */}
        <pre
          data-testid="git-output-text"
          className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-relaxed text-foreground"
        >
          {req.summary || t("（无输出）")}
        </pre>
      </div>
    </div>
  );
}
