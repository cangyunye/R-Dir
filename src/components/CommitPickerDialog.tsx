import { useEffect, useState } from "react";
import { GitCommitHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/LanguageProvider";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";
import { gitLog, type GitCommit } from "@/lib/api";

/** 提交选择条目（选中的提交轻量快照） */
export interface CommitPick {
  hash: string;
  short: string;
  subject: string;
  author: string;
  date_iso: string;
}

function toPick(c: GitCommit): CommitPick {
  return { hash: c.hash, short: c.short, subject: c.subject, author: c.author, date_iso: c.date_iso };
}

function shortDate(iso: string): string {
  return iso.length >= 16 ? iso.slice(0, 16).replace("T", " ") : iso;
}

/** 单列提交列表（双列模式两列共用）：filter 可选；includeWorktree 在顶部加「工作区」。 */
function CommitList({
  commits,
  selectedHash,
  worktreeSelected,
  includeWorktree,
  onSelect,
  onDouble,
}: {
  commits: GitCommit[];
  selectedHash: string | null;
  worktreeSelected: boolean;
  includeWorktree: boolean;
  onSelect: (c: GitCommit | null) => void;
  onDouble?: (c: GitCommit) => void;
}) {
  const t = useT();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto rounded border">
      {includeWorktree && (
        <button
          data-git-pick-worktree=""
          onClick={() => onSelect(null)}
          className={`flex w-full items-center gap-2 px-2 py-1 text-left text-[12px] hover:bg-accent ${
            worktreeSelected ? "bg-accent" : ""
          }`}
        >
          <GitCommitHorizontal className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span>{t("工作区（当前内容）")}</span>
        </button>
      )}
      {commits.map((c) => (
        <button
          key={c.hash}
          data-git-pick-row={c.short}
          onClick={() => onSelect(c)}
          onDoubleClick={() => onDouble?.(c)}
          className={`flex w-full items-center gap-2 px-2 py-1 text-left text-[12px] hover:bg-accent ${
            selectedHash === c.hash ? "bg-accent" : ""
          }`}
          title={`${c.short} ${c.subject}`}
        >
          <span className="w-14 shrink-0 font-mono text-[11px] text-muted-foreground">
            {c.short}
          </span>
          <span className="min-w-0 truncate">{c.subject}</span>
          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
            {shortDate(c.date_iso)}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * 提交选择器（v0.54，仿 ComparePickDialog）：
 * - 单选（仓库级「与提交比较…」）：选一个提交 → GitLogDialog 右栏「与当前比较」；
 * - 双列（文件「与提交比较此文件…」）：基线（默认 HEAD）+ 目标（默认工作区）
 *   → App 侧 git_file_diff → TextDiffDialog。
 * 每列固定拉最近 200 条提交（git log 一页），够日常选基线用。
 */
export function CommitPickerDialog({
  dir,
  fileName,
  pair,
  onPick,
  onPickPair,
  onClose,
}: {
  dir: string;
  /** 文件名（双列模式标题用） */
  fileName?: string;
  /** true = 双列文件版本比较；false = 单选 */
  pair?: boolean;
  onPick?: (c: CommitPick) => void;
  onPickPair?: (base: CommitPick, target: CommitPick | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  useModalLayer("commitPicker", 88, true);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [baseHash, setBaseHash] = useState<string | null>(null);
  const [targetSel, setTargetSel] = useState<GitCommit | null>(null); // null = 工作区

  useEffect(() => {
    let alive = true;
    gitLog(dir, undefined, 0, 200)
      .then((v) => {
        if (!alive) return;
        setCommits(v);
        setBaseHash(v[0]?.hash ?? null); // 默认基线 = HEAD
        setLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        setError(String(e));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [dir]);

  // Esc 关闭
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTopModalLayer("commitPicker")) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);

  const base = commits.find((c) => c.hash === baseHash) ?? null;
  const confirmPair = () => {
    if (!base || !onPickPair) return;
    onPickPair(toPick(base), targetSel ? toPick(targetSel) : null);
  };
  const confirmSingle = () => {
    if (!base || !onPick) return;
    onPick(toPick(base));
  };

  return (
    <div
      data-git-commit-picker=""
      className="fixed inset-0 z-[88] flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
        style={{
          width: pair
            ? "calc(min(920px, 95vw) / var(--rdir-zoom, 1))"
            : "calc(min(560px, 95vw) / var(--rdir-zoom, 1))",
          height: "calc(64vh / var(--rdir-zoom, 1))",
        }}
      >
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <GitCommitHorizontal className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-semibold">
            {pair ? t("文件版本比较") : t("与提交比较 — 选择基线提交")}
          </span>
          {pair && fileName && (
            <span className="truncate font-mono text-[11px] text-muted-foreground">{fileName}</span>
          )}
          <button
            onClick={onClose}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={t("关闭")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 p-3">
          {error ? (
            <div className="text-[12px] text-destructive">{error}</div>
          ) : loading ? (
            <div className="text-[12px] text-muted-foreground">{t("读取中…")}</div>
          ) : commits.length === 0 ? (
            <div className="text-[12px] text-muted-foreground">{t("没有提交（空仓库）")}</div>
          ) : pair ? (
            <div className="grid h-full min-h-0 grid-cols-2 gap-3">
              <div className="flex min-h-0 flex-col gap-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {t("基线 commit")}
                </div>
                <CommitList
                  commits={commits}
                  selectedHash={baseHash}
                  worktreeSelected={false}
                  includeWorktree={false}
                  onSelect={(c) => setBaseHash(c?.hash ?? null)}
                />
              </div>
              <div className="flex min-h-0 flex-col gap-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {t("目标 commit")}
                </div>
                <CommitList
                  commits={commits}
                  selectedHash={targetSel?.hash ?? null}
                  worktreeSelected={targetSel === null}
                  includeWorktree
                  onSelect={setTargetSel}
                />
              </div>
            </div>
          ) : (
            <CommitList
              commits={commits}
              selectedHash={baseHash}
              worktreeSelected={false}
              includeWorktree={false}
              onSelect={(c) => setBaseHash(c?.hash ?? null)}
              onDouble={confirmSingle}
            />
          )}
        </div>
        <div className="flex items-center gap-2 border-t px-4 py-2">
          <span className="text-[11px] text-muted-foreground">
            {pair
              ? t("基线默认 HEAD、目标默认工作区；选中提交即比较该时点的文件内容")
              : t("选中提交后将列出该提交与当前工作区的全部文件差异")}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              {t("取消")}
            </Button>
            <Button size="sm" disabled={!base} onClick={pair ? confirmPair : confirmSingle}>
              {pair ? t("比较") : t("确定")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
