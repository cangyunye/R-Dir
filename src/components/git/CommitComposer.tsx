import { GitCommitHorizontal, LoaderCircle } from "lucide-react";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { useT } from "@/lib/LanguageProvider";

/** 提交说明长度上限（字符；对齐常规 subject 宽度） */
export const COMMIT_MESSAGE_MAX = 72;

/** 提交区：说明输入（Ctrl/⌘ + Enter 提交）+ 提交按钮（已暂存才可用） */
export function CommitComposer({
  branch,
  stagedCount,
  unstagedCount,
  draft,
  onDraftChange,
  onCommit,
  committing,
  disabled,
}: {
  branch: string;
  stagedCount: number;
  unstagedCount: number;
  draft: string;
  onDraftChange: (value: string) => void;
  onCommit: () => Promise<boolean>;
  committing: boolean;
  disabled: boolean;
}) {
  const t = useT();
  const canCommit = stagedCount > 0 && draft.trim().length > 0 && !disabled;
  const hint =
    stagedCount > 0
      ? unstagedCount > 0
        ? t("已暂存 {a} 个文件，另有 {b} 个未暂存", { a: stagedCount, b: unstagedCount })
        : t("已暂存 {n} 个文件", { n: stagedCount })
      : t("先勾选要提交的文件");

  return (
    <div data-git-composer="" className="shrink-0 border-t bg-background p-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor="git-commit-message" className="text-[11px] font-semibold text-foreground">
          {t("提交说明")}
        </label>
        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
          {draft.length}/{COMMIT_MESSAGE_MAX}
        </span>
      </div>
      <textarea
        id="git-commit-message"
        data-git-commit-input=""
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            if (canCommit) void onCommit();
          }
        }}
        rows={3}
        maxLength={COMMIT_MESSAGE_MAX}
        disabled={committing}
        placeholder={t("简要描述这次更改…")}
        aria-describedby="git-commit-hint"
        className="git-tr block w-full resize-none rounded-md border border-input bg-background px-2.5 py-2 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:opacity-60"
      />
      <div
        id="git-commit-hint"
        className="mt-1.5 flex min-h-4 items-center justify-between gap-2 text-[10.5px] text-muted-foreground"
      >
        <span className="git-truncate">{hint}</span>
        <span className="shrink-0 font-mono text-[10px] opacity-80">Ctrl/⌘ + ↵</span>
      </div>
      <GitButton
        variant="primary"
        size="sm"
        data-git-commit-button=""
        className="mt-2 w-full min-w-0"
        disabled={!canCommit}
        onClick={() => void onCommit()}
        aria-label={t("提交到 {branch}", { branch })}
      >
        {committing ? (
          <GitIcon icon={LoaderCircle} size={14} className="animate-spin" />
        ) : (
          <GitIcon icon={GitCommitHorizontal} size={14} />
        )}
        <span className="git-truncate">
          {committing
            ? t("正在提交…")
            : stagedCount > 0
              ? t("提交到 {branch}", { branch })
              : t("暂存文件后提交")}
        </span>
      </GitButton>
    </div>
  );
}
