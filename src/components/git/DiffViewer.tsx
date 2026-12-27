import { useMemo } from "react";
import { CheckCircle2, FileDiff, History, LoaderCircle, Minus, Plus } from "lucide-react";
import { GitIcon } from "./GitIcon";
import { GitButton } from "./GitButton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { parsePatch, tokenizeCode } from "@/lib/git-diff";
import type { DiffFile, PatchState, WorkingFile } from "@/hooks/useGitRepo";

/** 超大补丁只渲染前这么多行（后端 8MB 上限的补丁可达数十万行，逐行着色会卡） */
const MAX_RENDER_ROWS = 4000;

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function dirName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

function CodeLine({ text }: { text: string }) {
  const tokens = tokenizeCode(text);
  if (!tokens.length) return <>{'\u00A0'}</>;
  return (
    <>
      {tokens.map((token, idx) =>
        token.kind === "plain" ? (
          <span key={idx}>{token.value}</span>
        ) : (
          <span key={idx} className={`tok-${token.kind}`}>
            {token.value}
          </span>
        ),
      )}
    </>
  );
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

/**
 * Git 视图的统一 diff 渲染（工作区更改与提交详情共用）：行号双栏 + 增删底色 +
 * hunk 头 + 轻量语法着色。补丁文本由数据层按选中文件异步取回（patch），这里只渲染。
 */
export function DiffViewer({
  file,
  patch,
  variant = "working",
  embedded = false,
  onToggleStage,
  emptyState = "select",
  onGoHistory,
  disabled = false,
}: {
  file: DiffFile | WorkingFile | null;
  patch: PatchState | null;
  variant?: "working" | "history";
  embedded?: boolean;
  onToggleStage?: () => void;
  emptyState?: "clean" | "select";
  onGoHistory?: () => void;
  disabled?: boolean;
}) {
  const t = useT();
  const rows = useMemo(
    () => (patch && patch.status === "ready" ? parsePatch(patch.text) : []),
    [patch],
  );

  if (!file) {
    if (emptyState === "clean") {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <div
            className="git-tr grid h-12 w-12 place-items-center rounded-lg"
            style={{ background: "var(--status-add-bg)", color: "var(--status-add-fg)" }}
          >
            <GitIcon icon={CheckCircle2} size={24} />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">{t("工作区很干净")}</h3>
            <p className="max-w-[300px] text-xs leading-relaxed text-muted-foreground">
              {t("所有更改都已提交，可以继续查看历史，或回到 R-Dir 的文件列表。")}
            </p>
          </div>
          {onGoHistory ? (
            <GitButton variant="outline" size="sm" onClick={onGoHistory}>
              <GitIcon icon={History} size={14} />
              {t("查看历史")}
            </GitButton>
          ) : null}
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center text-muted-foreground">
        <GitIcon icon={FileDiff} size={24} />
        <p className="text-xs">{t("选择一个文件查看差异")}</p>
      </div>
    );
  }

  const label = statusLabel(t, file.status);
  const staged = "staged" in file ? file.staged : false;

  return (
    // 非内嵌（更改页右栏）：撑满详情栏剩余高度，diff 区自己滚动；内嵌（历史详情）随内容撑开
    <div className={cn("flex min-h-0 min-w-0 flex-col", embedded ? "min-h-0" : "flex-1")}>
      <div className="flex shrink-0 flex-wrap items-start gap-x-3 gap-y-2 border-b bg-background px-4 py-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="status-badge mt-0.5" data-s={file.status} title={label} aria-label={label}>
            {file.status === "?" ? "?" : file.status}
          </span>
          <div className="min-w-0 flex-1">
            <div className="git-truncate text-[13px] font-semibold leading-5 text-foreground">
              {baseName(file.path)}
            </div>
            <div className="git-truncate font-mono text-[10.5px] leading-4 text-muted-foreground" title={file.path}>
              {file.old_path ? `${file.old_path} → ` : ""}
              {dirName(file.path) ? `${dirName(file.path)}/` : ""}
              {baseName(file.path)}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {!file.binary ? (
            <>
              <span className="git-nowrap font-mono text-[11px] font-semibold" style={{ color: "var(--diff-add-fg)" }}>
                +{file.additions}
              </span>
              <span className="git-nowrap font-mono text-[11px] font-semibold" style={{ color: "var(--diff-del-fg)" }}>
                −{file.deletions}
              </span>
            </>
          ) : (
            <span className="git-nowrap text-[10.5px] text-muted-foreground">{t("二进制")}</span>
          )}
          {variant === "working" && onToggleStage ? (
            <GitButton
              variant={staged ? "outline" : "soft"}
              size="xs"
              onClick={onToggleStage}
              disabled={disabled}
              aria-label={staged ? t("取消暂存 {path}", { path: file.path }) : t("暂存 {path}", { path: file.path })}
            >
              <GitIcon icon={staged ? Minus : Plus} size={12} />
              {staged ? t("取消暂存") : t("暂存")}
            </GitButton>
          ) : null}
        </div>
      </div>

      {!patch || patch.path !== file.path ? (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 px-6 py-12 text-xs text-muted-foreground">
          <GitIcon icon={LoaderCircle} size={14} className="animate-spin" /> {t("读取中…")}
        </div>
      ) : patch.status === "loading" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 px-6 py-12 text-xs text-muted-foreground">
          <GitIcon icon={LoaderCircle} size={14} className="animate-spin" /> {t("读取中…")}
        </div>
      ) : patch.status === "error" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-12 text-center text-xs text-destructive">
          {patch.message}
        </div>
      ) : patch.binary ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-12 text-center text-xs text-muted-foreground">
          {t("二进制文件，没有可显示的文本差异")}
        </div>
      ) : rows.length > 0 ? (
        <>
          <div
            className="diff-scroll"
            data-embedded={embedded ? "true" : "false"}
            role="region"
            aria-label={t("{path} 的差异", { path: file.path })}
            tabIndex={0}
          >
            <div className="diff-table">
              {rows.slice(0, MAX_RENDER_ROWS).map((row, idx) => {
                if (row.kind === "hunk") {
                  return (
                    <div key={idx} className="diff-hunk">
                      <span>{row.text}</span>
                    </div>
                  );
                }
                return (
                  <div key={idx} className="diff-row" data-kind={row.kind}>
                    <span className="diff-gutter" aria-hidden="true">
                      {row.oldNo ?? ""}
                    </span>
                    <span className="diff-gutter" aria-hidden="true">
                      {row.newNo ?? ""}
                    </span>
                    <span className="diff-sign" aria-hidden="true">
                      {row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}
                    </span>
                    <code className="diff-code">
                      <CodeLine text={row.text} />
                    </code>
                  </div>
                );
              })}
            </div>
          </div>
          {rows.length > MAX_RENDER_ROWS && (
            <div className="shrink-0 border-t px-4 py-1.5 text-[10.5px] text-muted-foreground">
              {t("补丁过大，仅显示前 {n} 行", { n: MAX_RENDER_ROWS })}
            </div>
          )}
        </>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-12 text-center text-xs text-muted-foreground">
          {t("这个文件没有可显示的文本差异")}
        </div>
      )}
    </div>
  );
}
