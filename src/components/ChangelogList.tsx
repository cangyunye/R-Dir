import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw, Tag } from "lucide-react";
import { useT } from "@/lib/LanguageProvider";
import { cn } from "@/lib/utils";
import type { ChangelogKind, ChangelogVersion } from "@/lib/changelog";
import { getEmbeddedChangelog } from "@/lib/changelogEmbedded";
import { loadFullChangelog, olderChangelogVersions } from "@/lib/changelogRemote";
import { compareVersions } from "@/lib/update";
import { loadChangelogSeenVersion } from "@/lib/persist";

/** 每次「加载更多」追加的更老版本数量（与内置 5 个版本保持一致） */
const OLDER_PAGE_SIZE = 5;

export interface ChangelogListProps {
  currentVersion: string;
  onOpenChangelog: () => void;
  /** 测试注入：默认使用构建期内置的最近 5 个版本 */
  embedded?: ChangelogVersion[];
  /** 测试注入：默认缓存优先加载完整 CHANGELOG */
  loadFull?: () => Promise<ChangelogVersion[]>;
}

const KIND_LABEL: Record<Exclude<ChangelogKind, "dev">, string> = {
  added: "新增",
  improved: "优化",
  fixed: "修复",
  other: "其他",
};

const KIND_CLASS: Record<Exclude<ChangelogKind, "dev">, string> = {
  added: "text-emerald-600 dark:text-emerald-400",
  improved: "text-sky-600 dark:text-sky-400",
  fixed: "text-amber-600 dark:text-amber-400",
  other: "text-muted-foreground",
};

/**
 * 设置 → 关于 → 更新日志（v0.72）。
 * - 最近 5 个版本随应用内置（虚拟模块），离线可见；
 * - 更老版本点「加载更多」时按需加载：优先读本地缓存的完整 CHANGELOG.md，没有才下载一次；
 * - NEW 徽标：版本号大于本地记录的已读版本（见 persist.loadChangelogSeenVersion）。
 */
export function ChangelogList({
  currentVersion,
  onOpenChangelog,
  embedded,
  loadFull = loadFullChangelog,
}: ChangelogListProps) {
  const t = useT();
  const embeddedList = useMemo(() => embedded ?? getEmbeddedChangelog(), [embedded]);
  const [seen] = useState(() => loadChangelogSeenVersion() ?? (currentVersion || null));
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(embeddedList[0] ? [embeddedList[0].version] : []),
  );
  const [remoteOlder, setRemoteOlder] = useState<ChangelogVersion[] | null>(null);
  const [shownOlder, setShownOlder] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visible = useMemo(() => {
    if (remoteOlder === null) return embeddedList;
    return [...embeddedList, ...remoteOlder.slice(0, shownOlder)];
  }, [embeddedList, remoteOlder, shownOlder]);

  const exhausted = remoteOlder !== null && shownOlder >= remoteOlder.length;

  const toggle = (version: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      return next;
    });
  };

  const handleLoadMore = async () => {
    if (loading) return;
    setError(null);
    if (remoteOlder !== null) {
      setShownOlder((n) => Math.min(n + OLDER_PAGE_SIZE, remoteOlder.length));
      return;
    }
    setLoading(true);
    try {
      const full = await loadFull();
      const older = olderChangelogVersions(
        full,
        embeddedList.map((v) => v.version),
        currentVersion,
      );
      setRemoteOlder(older);
      setShownOlder(Math.min(OLDER_PAGE_SIZE, older.length));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const isNew = (version: string) => {
    if (!seen || !/^\d+\.\d+\.\d+/.test(currentVersion)) return false;
    return (
      compareVersions(version, seen) > 0 && compareVersions(version, currentVersion) <= 0
    );
  };

  return (
    <div className="space-y-2" data-changelog-list="">
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {t("最近 {n} 个版本已随应用内置，更早版本从 GitHub 加载。", {
          n: String(embeddedList.length),
        })}
      </p>

      <div className="overflow-hidden rounded-md border bg-card">
        {visible.map((v) => {
          const open = expanded.has(v.version);
          const fresh = isNew(v.version);
          return (
            <div
              key={v.version}
              data-changelog-version={v.version}
              className="border-b last:border-b-0"
            >
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(v.version)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/50"
              >
                <Tag className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="rounded border px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
                  v{v.version}
                </span>
                {fresh && (
                  <span
                    data-changelog-new="true"
                    className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground"
                  >
                    NEW
                  </span>
                )}
                {v.date && (
                  <span className="text-[11px] text-muted-foreground">
                    {t("发布于 {date}", { date: v.date })}
                  </span>
                )}
                {open ? (
                  <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
              </button>
              {open && (
                <div className="border-t px-3 py-2.5">
                  {v.summary && (
                    <p className="mb-2 text-xs leading-relaxed text-foreground">{v.summary}</p>
                  )}
                  {v.sections.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      {t("此版本仅包含内部改进")}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {v.sections.map((sec) => (
                        <div key={sec.kind} data-changelog-section={sec.kind}>
                          <div
                            className={cn(
                              "mb-1 text-[11px] font-semibold",
                              KIND_CLASS[sec.kind],
                            )}
                          >
                            {t(KIND_LABEL[sec.kind])}
                          </div>
                          <ul className="space-y-1">
                            {sec.items.map((it, i) => (
                              <li
                                key={`${sec.kind}-${i}`}
                                className="flex gap-1.5 text-xs leading-relaxed text-muted-foreground"
                              >
                                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />
                                <span className="min-w-0 break-words">
                                  <span className="font-medium text-foreground">{it.title}</span>
                                  {it.body && <span>：{it.body}</span>}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="text-[11px] leading-relaxed text-destructive">
          {t("加载更新日志失败：{msg}", { msg: error })}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {exhausted ? (
          <span className="mr-auto text-[11px] text-muted-foreground">{t("已显示全部版本")}</span>
        ) : (
          <button
            type="button"
            onClick={() => void handleLoadMore()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            {loading ? t("加载中…") : error ? t("重试") : t("加载更多")}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenChangelog}
          className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent"
        >
          <ExternalLink className="h-3.5 w-3.5" /> {t("在 GitHub 查看")}
        </button>
      </div>
    </div>
  );
}
