import { useEffect, useRef, useState, type FormEvent } from "react";
import { CircleAlert, GitBranch, LoaderCircle, Plus } from "lucide-react";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";

/**
 * 新建分支对话框（v0.66 Git 视图）：名称即时校验 + 后端报错就地显示，成功即已切换到
 * 新分支。z-[60]：与删除确认同档；弹层栈登记后仅栈顶响应 Esc（回车 = 提交表单）。
 */
export function BranchDialog({
  open,
  currentBranch,
  onClose,
  onCreate,
}: {
  open: boolean;
  currentBranch: string;
  onClose: () => void;
  /** 返回错误文案；成功返回 null（并已切换到新分支） */
  onCreate: (name: string) => Promise<string | null>;
}) {
  const t = useT();
  useModalLayer("gitBranch", 60, open);
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // 打开即清空并聚焦（等弹层挂载一帧）
  useEffect(() => {
    if (!open) return;
    setName("");
    setError(null);
    setSubmitting(false);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Esc：仅栈顶响应；capture 拦截并阻断传播，免得同一按键冒泡到全局 keymap
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopModalLayer("gitBranch")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [open, onClose]);

  if (!open) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const message = await onCreate(name);
      if (message) {
        setError(message);
        inputRef.current?.focus();
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-git-branch-dialog=""
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-new-branch-title"
        className="popover-surface w-[420px] max-w-[92vw] p-4"
      >
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-git-soft text-git-ink">
            <GitIcon icon={GitBranch} size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="git-new-branch-title" className="text-sm font-semibold leading-5 text-foreground">
              {t("新建分支")}
            </h2>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
              {t("将基于当前分支「{branch}」创建并立即切换过去，未提交的更改会保留在工作区。", {
                branch: currentBranch,
              })}
            </p>
          </div>
        </div>

        <div className="mt-4">
          <label htmlFor="git-new-branch-name" className="block text-[11px] font-semibold text-foreground">
            {t("分支名称")}
          </label>
          <input
            ref={inputRef}
            id="git-new-branch-name"
            data-git-branch-input=""
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError(null);
            }}
            placeholder={t("例如 feat/git-empty-state")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "git-new-branch-error" : "git-new-branch-help"}
            className={cn(
              "git-tr mt-1.5 h-8 w-full rounded-md border bg-background px-2.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:ring-2",
              error
                ? "border-destructive focus:border-destructive focus:ring-destructive/20"
                : "border-input focus:border-ring focus:ring-ring/20",
            )}
          />
          {error ? (
            <p id="git-new-branch-error" role="alert" className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-4 text-destructive">
              <GitIcon icon={CircleAlert} size={13} className="mt-0.5" />
              <span>{error}</span>
            </p>
          ) : (
            <p id="git-new-branch-help" className="mt-1.5 text-[10.5px] leading-4 text-muted-foreground">
              {t("建议使用 feat/、fix/ 前缀；名称不能包含空格或 ..")}
            </p>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-1.5">
          <GitButton variant="ghost" size="sm" data-git-branch-cancel="" onClick={onClose} disabled={submitting}>
            {t("取消")}
          </GitButton>
          <GitButton variant="primary" size="sm" type="submit" data-git-branch-submit="" disabled={submitting}>
            <GitIcon icon={submitting ? LoaderCircle : Plus} size={14} className={submitting ? "animate-spin" : undefined} />
            {submitting ? t("正在创建…") : t("创建并切换")}
          </GitButton>
        </div>
      </form>
    </div>
  );
}
