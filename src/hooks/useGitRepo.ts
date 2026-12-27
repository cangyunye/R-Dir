/**
 * Git 视图数据层（v0.66，`git://` 虚拟窗格）：把原型 `useGitRepo` 的内存状态机
 * 换成真实 `git_*` 命令。一个实例 = 一个仓库窗格；`refreshKey`（窗格刷新 / fs_watch
 * 兜底）变化即整仓重拉。所有写操作成功后都从后端重取状态，不在前端推演计数。
 *
 * 竞态：每类请求各持一个世代号，晚到的旧响应按世代丢弃；补丁请求另带 alive 标记。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  gitCommit,
  gitCommitChanges,
  gitCreateBranch,
  gitFetch,
  gitFileDiff,
  gitLog,
  gitNumstat,
  gitPull,
  gitPush,
  gitRepoInfo,
  gitStage,
  gitStatusFull,
  gitUntrackedDiff,
  type GitChange,
  type GitCommit,
  type GitNumStat,
  type GitRepoInfo,
  type GitStatusEntry,
  type GitTagInfo,
} from "@/lib/api";
import { isBinaryPatch } from "@/lib/git-diff";
import type { GitView } from "@/lib/git-path";
import { statusLetter } from "@/lib/git-status";
import { terr } from "@/lib/i18n";
import { useT } from "@/lib/LanguageProvider";

/** 仓库根相对路径（porcelain / diff-tree 契约） */
export type FileStatus = "M" | "A" | "D" | "R" | "C" | "T" | "U" | "?";

export interface DiffFile {
  path: string;
  old_path: string | null;
  status: FileStatus;
  additions: number;
  deletions: number;
  /** 行数不可统计（二进制 / 未跟踪） */
  binary: boolean;
}

export interface WorkingFile extends DiffFile {
  staged: boolean;
  /** 已暂存且工作树又有增量（XY 双改）——「全部暂存」要一并刷新 */
  worktreeDirty: boolean;
}

export interface CommitItem {
  hash: string;
  short: string;
  author: string;
  date_iso: string;
  subject: string;
  is_head: boolean;
  /** 父提交 hash；根提交为空数组 */
  parents: string[];
}

export interface BranchSummary {
  name: string;
  current: boolean;
  upstream: string | null;
  hasUpstream: boolean;
  ahead: number;
  behind: number;
  lastSubject: string;
  lastHash: string;
}

export type SyncAction = "fetch" | "pull" | "push";

export type PatchState =
  | { status: "loading"; path: string }
  | { status: "ready"; path: string; text: string; binary: boolean }
  | { status: "error"; path: string; message: string };

/** 「最近 fetch」时间的描述（渲染端按语言出文案） */
export type FetchAge =
  | { kind: "never" }
  | { kind: "now" }
  | { kind: "minutes" | "hours"; n: number }
  | { kind: "date"; text: string };

export type ToastTone = "success" | "info" | "error";
export interface GitToastInput {
  tone: ToastTone;
  message: string;
  action?: { label: string; onClick: () => void };
}
export type AddToast = (input: GitToastInput) => void;

/** 宿主（App）提供的能力：视图不直接碰全局状态 */
export interface GitViewHost {
  /** 仓库工作树被写操作改动（提交 / 切换分支 / 拉取 / 新建分支）→ 刷新浏览该树的窗格 */
  workspaceChanged: (dir: string) => void;
  /** 切换分支：脏工作树确认在宿主；用户取消返回 false（不提示），失败 reject（原始错误串） */
  checkout: (dir: string, branch: string) => Promise<boolean>;
  /** 网络类任务（fetch / pull / push）：任务面板行 + 失败时输出窗口；返回完整输出 */
  runNet: (title: string, dir: string, run: (id: string) => Promise<string>) => Promise<string>;
  /** 错误留底到状态栏（原始 `CODE|详情` 串） */
  reportError: (raw: string) => void;
}

const LOG_PAGE = 100;
/** 点标签时目标提交不在已加载页里 → 继续翻页查找的上限 */
const MAX_TAG_PAGE_CHASE = 8;

/** 提交时间线的相对时间描述（同 FetchAge 口径，另含「天」） */
export type CommitAge =
  | { kind: "now" }
  | { kind: "minutes" | "hours" | "days"; n: number }
  | { kind: "date"; text: string };

/** ISO 作者日期 → 相对时间描述；超过 30 天回落 "YYYY-MM-DD" */
export function commitAge(iso: string, now: number = Date.now()): CommitAge {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return { kind: "date", text: iso.slice(0, 10) };
  const diff = Math.max(0, now - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return { kind: "now" };
  if (min < 60) return { kind: "minutes", n: min };
  const h = Math.floor(min / 60);
  if (h < 24) return { kind: "hours", n: h };
  const d = Math.floor(h / 24);
  if (d <= 30) return { kind: "days", n: d };
  return { kind: "date", text: iso.slice(0, 10) };
}

/** Unix 毫秒 → 「最近 fetch」描述（超过一天只给日期） */
export function fetchAge(ms: number | null, now: number = Date.now()): FetchAge {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return { kind: "never" };
  const diff = Math.max(0, now - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return { kind: "now" };
  if (min < 60) return { kind: "minutes", n: min };
  const h = Math.floor(min / 60);
  if (h < 24) return { kind: "hours", n: h };
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { kind: "date", text: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
}

/** ISO 作者日期 → "YYYY-MM-DD HH:mm"（作者本地时区墙钟） */
export function commitDateLabel(iso: string): string {
  return iso.length >= 16 ? iso.slice(0, 16).replace("T", " ") : iso;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** 「最近 fetch」描述 → 文案（"刚刚" / "12 分钟前" / 日期 / "从未"） */
export function fetchAgeLabel(t: Translate, age: FetchAge): string {
  switch (age.kind) {
    case "never":
      return t("从未");
    case "now":
      return t("刚刚");
    case "minutes":
      return t("{n} 分钟前", { n: age.n });
    case "hours":
      return t("{n} 小时前", { n: age.n });
    default:
      return age.text;
  }
}

/** 「最近 fetch」完整短语（"刚刚获取" / "从未获取"） */
export function fetchAgePhrase(t: Translate, age: FetchAge): string {
  return age.kind === "never" ? t("从未获取") : t("{ago}获取", { ago: fetchAgeLabel(t, age) });
}

/** 短 hash 与完整 hash 是否同一提交（两处缩写长度可能不同，按前缀互判） */
export function hashMatches(commit: { hash: string; short: string }, short: string): boolean {
  return commit.hash.startsWith(short) || short.startsWith(commit.short);
}

/** 错误串 → 可读详情（剥 `CODE|` 前缀并按语言包翻译码） */
export function gitErrText(e: unknown): string {
  return terr(String(e));
}

function toWorkingFiles(entries: GitStatusEntry[], stats: GitNumStat[]): WorkingFile[] {
  const statMap = new Map(stats.map((s) => [s.path, s]));
  return entries.map((e) => {
    const letter = statusLetter(e);
    const st = statMap.get(e.path);
    return {
      path: e.path,
      old_path: e.old_path,
      status: (letter || "M") as FileStatus,
      staged: e.index_status !== " " && e.index_status !== "?",
      worktreeDirty: e.worktree_status !== " " && e.worktree_status !== "?",
      additions: st?.additions ?? 0,
      deletions: st?.deletions ?? 0,
      binary: st ? st.additions === null && st.deletions === null : e.index_status === "?",
    };
  });
}

function toDiffFiles(list: GitChange[], stats: GitNumStat[]): DiffFile[] {
  const statMap = new Map(stats.map((s) => [s.path, s]));
  return list.map((c) => {
    const st = statMap.get(c.path);
    return {
      path: c.path,
      old_path: c.old_path,
      status: c.status as FileStatus,
      additions: st?.additions ?? 0,
      deletions: st?.deletions ?? 0,
      binary: st ? st.additions === null && st.deletions === null : false,
    };
  });
}

function toCommit(c: GitCommit): CommitItem {
  return {
    hash: c.hash,
    short: c.short,
    author: c.author,
    date_iso: c.date_iso,
    subject: c.subject,
    is_head: c.is_head,
    parents: c.parents ? c.parents.split(" ").filter(Boolean) : [],
  };
}

/** 父侧引用：有父用 `<short>~`，根提交用空树对象（SHA-1 恒定，仓库无关） */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export function parentSide(c: CommitItem): string {
  return c.parents.length > 0 ? `${c.short}~` : EMPTY_TREE;
}

export interface GitRepoModel {
  root: string;
  repoName: string;
  remoteName: string | null;
  originUrl: string | null;
  branch: string;
  branches: BranchSummary[];
  tags: GitTagInfo[];
  /** 当前分支的上游短名（origin/main）；未设置 / 游离 HEAD 为 null */
  upstream: string | null;
  /** 上游指向的提交短 hash（历史时间线打远端标签） */
  upstreamShort: string | null;
  view: GitView;
  filter: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
  lastFetched: FetchAge;
  /** null = 概览读取中 / 失败（见 loadError） */
  loadError: string | null;
  /** 首次工作区读取已结束（成功或失败）——「打开后聚焦某文件」等一次性动作据此触发 */
  loaded: boolean;
  changes: WorkingFile[];
  changesLoading: boolean;
  changesError: string | null;
  commits: CommitItem[];
  commitsLoading: boolean;
  commitsError: string | null;
  hasMore: boolean;
  stagedCount: number;
  unstagedCount: number;
  dirtyCount: number;
  selectedChange: WorkingFile | null;
  changePatch: PatchState | null;
  selectedCommit: CommitItem | null;
  commitFiles: DiffFile[];
  commitFilesError: string | null;
  selectedHistoryFile: DiffFile | null;
  historyPatch: PatchState | null;
  draft: string;
  syncing: SyncAction | null;
  committing: boolean;
  busy: boolean;
  pendingCommits: CommitItem[];
  refresh: () => void;
  changeView: (view: GitView) => void;
  setFilter: (value: string) => void;
  selectChange: (path: string) => void;
  selectCommit: (hash: string) => void;
  selectHistoryFile: (path: string) => void;
  selectTag: (tag: GitTagInfo) => void;
  loadMore: () => void;
  setDraft: (value: string) => void;
  toggleStage: (path: string) => Promise<void>;
  stageAll: () => Promise<void>;
  unstageAll: () => Promise<void>;
  commit: () => Promise<boolean>;
  fetch: () => Promise<void>;
  pull: () => Promise<void>;
  push: () => Promise<void>;
  switchBranch: (name: string) => Promise<void>;
  /** 返回错误文案；成功返回 null（并已切换到新分支） */
  createBranch: (rawName: string) => Promise<string | null>;
}

export function useGitRepo(
  root: string,
  refreshKey: number,
  initialView: GitView,
  addToast: AddToast,
  host: GitViewHost,
): GitRepoModel {
  const t = useT();
  const [info, setInfo] = useState<GitRepoInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [view, setViewState] = useState<GitView>(initialView);
  const [filter, setFilter] = useState("");
  const [syncing, setSyncing] = useState<SyncAction | null>(null);
  const [committing, setCommitting] = useState(false);

  const [changes, setChanges] = useState<WorkingFile[]>([]);
  const [changesLoading, setChangesLoading] = useState(true);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [selectedChangePath, setSelectedChangePath] = useState<string | null>(null);
  const [changePatch, setChangePatch] = useState<PatchState | null>(null);
  const [draft, setDraft] = useState("");

  const [commits, setCommits] = useState<CommitItem[]>([]);
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsError, setCommitsError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [commitFiles, setCommitFiles] = useState<DiffFile[]>([]);
  const [commitFilesError, setCommitFilesError] = useState<string | null>(null);
  const [selectedHistoryPath, setSelectedHistoryPath] = useState<string | null>(null);
  const [historyPatch, setHistoryPatch] = useState<PatchState | null>(null);

  const busy = syncing !== null || committing;
  const busyRef = useRef(false);
  busyRef.current = busy;
  const commitsRef = useRef<CommitItem[]>([]);
  commitsRef.current = commits;
  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;
  const commitsLoadingRef = useRef(false);
  commitsLoadingRef.current = commitsLoading;
  const branchRef = useRef("HEAD");
  const infoGen = useRef(0);
  const changesGen = useRef(0);
  const logGen = useRef(0);
  const filesGen = useRef(0);
  const changePatchGen = useRef(0);
  const historyPatchGen = useRef(0);

  const reloadInfo = useCallback(async () => {
    const gen = ++infoGen.current;
    try {
      const v = await gitRepoInfo(root);
      if (gen !== infoGen.current) return;
      setInfo(v);
      setLoadError(v ? null : t("不是 Git 仓库"));
    } catch (e) {
      if (gen !== infoGen.current) return;
      setInfo(null);
      setLoadError(gitErrText(e));
    }
  }, [root, t]);

  const reloadChanges = useCallback(async () => {
    const gen = ++changesGen.current;
    setChangesLoading(true);
    setChangesError(null);
    try {
      const [entries, stats] = await Promise.all([
        gitStatusFull(root),
        gitNumstat(root).catch(() => [] as GitNumStat[]),
      ]);
      if (gen !== changesGen.current) return;
      setChanges(toWorkingFiles(entries, stats));
      setChangesLoading(false);
    } catch (e) {
      if (gen !== changesGen.current) return;
      setChanges([]);
      setChangesError(gitErrText(e));
      setChangesLoading(false);
    }
  }, [root]);

  const loadCommits = useCallback(
    async (reset: boolean) => {
      const gen = ++logGen.current;
      const skip = reset ? 0 : commitsRef.current.length;
      setCommitsLoading(true);
      if (reset) setCommitsError(null);
      try {
        const page = await gitLog(root, undefined, skip, LOG_PAGE);
        if (gen !== logGen.current) return;
        const items = page.map(toCommit);
        setCommits((prev) => {
          if (reset) return items;
          const seen = new Set(prev.map((c) => c.hash));
          return [...prev, ...items.filter((c) => !seen.has(c.hash))];
        });
        setHasMore(page.length >= LOG_PAGE);
      } catch (e) {
        if (gen !== logGen.current) return;
        setCommitsError(gitErrText(e));
        setHasMore(false);
      } finally {
        if (gen === logGen.current) setCommitsLoading(false);
      }
    },
    [root],
  );

  /** 写操作后整仓重拉（概览 + 工作区 + 历史） */
  const reloadAll = useCallback(async () => {
    await Promise.all([reloadInfo(), reloadChanges()]);
    void loadCommits(true);
  }, [reloadInfo, reloadChanges, loadCommits]);

  // 首次挂载 / 窗格刷新键变化 → 重拉概览与工作区（历史切到该视图时再拉）
  useEffect(() => {
    void reloadInfo();
    void reloadChanges().then(() => setLoaded(true));
  }, [reloadInfo, reloadChanges, refreshKey]);

  useEffect(() => {
    if (view === "history" && commits.length === 0 && !commitsLoading && !commitsError) {
      void loadCommits(true);
    }
  }, [view, commits.length, commitsLoading, commitsError, loadCommits]);

  // 选中文件被提交/撤销后从列表消失 → 跟随第一个
  useEffect(() => {
    if (changesLoading) return;
    if (selectedChangePath && changes.some((c) => c.path === selectedChangePath)) return;
    setSelectedChangePath(changes[0]?.path ?? null);
  }, [changes, changesLoading, selectedChangePath]);

  // 工作区文件补丁：未跟踪走 --no-index 整文件新增，其余对 HEAD；同一路径已有内容时不闪 loading
  useEffect(() => {
    const file = selectedChangePath ? changes.find((c) => c.path === selectedChangePath) : null;
    if (!file) {
      setChangePatch(null);
      return;
    }
    const gen = ++changePatchGen.current;
    let alive = true;
    setChangePatch((prev) =>
      prev && prev.status === "ready" && prev.path === file.path
        ? prev
        : { status: "loading", path: file.path },
    );
    const req =
      file.status === "?"
        ? gitUntrackedDiff(root, file.path)
        : gitFileDiff(root, "HEAD", undefined, file.path);
    req
      .then((text) => {
        if (!alive || gen !== changePatchGen.current) return;
        // 空串 = 已取回但无文本差异（空文件 / 被忽略）；null 留给「尚未取回」
        setChangePatch({ status: "ready", path: file.path, text: text ?? "", binary: isBinaryPatch(text ?? "") });
      })
      .catch((e) => {
        if (!alive || gen !== changePatchGen.current) return;
        setChangePatch({ status: "error", path: file.path, message: gitErrText(e) });
      });
    return () => {
      alive = false;
    };
  }, [root, selectedChangePath, changes]);

  const selectedCommit = useMemo(
    () => commits.find((c) => c.hash === selectedHash) ?? commits[0] ?? null,
    [commits, selectedHash],
  );
  const selectedCommitHash = selectedCommit?.hash ?? null;

  // 选中提交 → 变更文件 + 行数
  useEffect(() => {
    if (!selectedCommitHash) {
      setCommitFiles([]);
      setCommitFilesError(null);
      return;
    }
    const gen = ++filesGen.current;
    let alive = true;
    setCommitFiles([]);
    setCommitFilesError(null);
    Promise.all([
      gitCommitChanges(root, selectedCommitHash, false),
      gitNumstat(root, { commit: selectedCommitHash }).catch(() => [] as GitNumStat[]),
    ])
      .then(([list, stats]) => {
        if (!alive || gen !== filesGen.current) return;
        setCommitFiles(toDiffFiles(list, stats));
      })
      .catch((e) => {
        if (!alive || gen !== filesGen.current) return;
        setCommitFilesError(gitErrText(e));
      });
    return () => {
      alive = false;
    };
  }, [root, selectedCommitHash]);

  // 换提交后原选中的文件不在新提交里 → 跟随第一个
  const selectedHistoryFile =
    commitFiles.find((f) => f.path === selectedHistoryPath) ?? commitFiles[0] ?? null;
  const selectedHistoryPathEff = selectedHistoryFile?.path ?? null;

  useEffect(() => {
    if (!selectedHistoryPathEff) {
      setHistoryPatch(null);
      return;
    }
    if (!selectedCommit) {
      setHistoryPatch(null);
      return;
    }
    const gen = ++historyPatchGen.current;
    let alive = true;
    setHistoryPatch((prev) =>
      prev && prev.status === "ready" && prev.path === selectedHistoryPathEff
        ? prev
        : { status: "loading", path: selectedHistoryPathEff },
    );
    gitFileDiff(root, parentSide(selectedCommit), selectedCommit.short, selectedHistoryPathEff)
      .then((text) => {
        if (!alive || gen !== historyPatchGen.current) return;
        setHistoryPatch({
          status: "ready",
          path: selectedHistoryPathEff,
          text: text ?? "",
          binary: isBinaryPatch(text ?? ""),
        });
      })
      .catch((e) => {
        if (!alive || gen !== historyPatchGen.current) return;
        setHistoryPatch({ status: "error", path: selectedHistoryPathEff, message: gitErrText(e) });
      });
    return () => {
      alive = false;
    };
  }, [root, selectedCommit, selectedHistoryPathEff]);

  const fail = useCallback(
    (e: unknown) => {
      host.reportError(String(e));
      addToast({ tone: "error", message: gitErrText(e) });
    },
    [host, addToast],
  );

  const changeView = useCallback((next: GitView) => {
    setViewState(next);
    setFilter("");
  }, []);

  const branches = useMemo<BranchSummary[]>(
    () =>
      [...(info?.branches ?? [])]
        .sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name))
        .map((b) => ({
          name: b.name,
          current: b.current,
          upstream: b.upstream,
          hasUpstream: !!b.upstream && !b.gone,
          ahead: b.ahead,
          behind: b.behind,
          lastSubject: b.last_subject,
          lastHash: b.last_hash,
        })),
    [info],
  );

  const selectedChange = selectedChangePath
    ? (changes.find((c) => c.path === selectedChangePath) ?? null)
    : null;
  const stagedCount = changes.filter((c) => c.staged).length;
  const unstagedCount = changes.length - stagedCount;

  const toggleStage = useCallback(
    async (path: string) => {
      if (busyRef.current) return;
      const file = changes.find((c) => c.path === path);
      if (!file) return;
      try {
        await gitStage(root, [path], file.staged);
        await Promise.all([reloadChanges(), reloadInfo()]);
      } catch (e) {
        fail(e);
      }
    },
    [root, changes, reloadChanges, reloadInfo, host, addToast],
  );

  const stageAll = useCallback(async () => {
    if (busyRef.current) return;
    // 未暂存 + 未跟踪 + 已暂存但工作区又有增量（XY 双 M：git add 一并刷新暂存内容）
    const paths = changes.filter((c) => !c.staged || c.worktreeDirty).map((c) => c.path);
    if (paths.length === 0) return;
    try {
      await gitStage(root, paths, false);
      await Promise.all([reloadChanges(), reloadInfo()]);
    } catch (e) {
      fail(e);
    }
  }, [root, changes, reloadChanges, reloadInfo, fail]);

  const unstageAll = useCallback(async () => {
    if (busyRef.current) return;
    // 只退已暂存组（restore --staged 把误 add 的新文件退回工作区）；不能捎带未跟踪条目
    const paths = changes.filter((c) => c.staged).map((c) => c.path);
    if (paths.length === 0) return;
    try {
      await gitStage(root, paths, true);
      await Promise.all([reloadChanges(), reloadInfo()]);
    } catch (e) {
      fail(e);
    }
  }, [root, changes, reloadChanges, reloadInfo, fail]);

  const commit = useCallback(async (): Promise<boolean> => {
    if (busyRef.current || stagedCount === 0) return false;
    const message = draft.trim();
    if (!message) return false;
    setCommitting(true);
    try {
      const res = await gitCommit(root, message);
      setDraft("");
      setSelectedChangePath(null);
      await reloadAll();
      host.workspaceChanged(root);
      addToast({
        tone: "success",
        message: t("已提交 {short} 到 {branch}", { short: res.short, branch: branchRef.current }),
        action: { label: t("查看历史"), onClick: () => changeView("history") },
      });
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setCommitting(false);
    }
  }, [root, stagedCount, draft, reloadAll, host, addToast, t, changeView, fail]);

  const fetchRemote = useCallback(async () => {
    if (busyRef.current) return;
    setSyncing("fetch");
    try {
      await host.runNet(t("Fetch"), root, (id) => gitFetch(root, id));
      await reloadInfo();
      addToast({
        tone: "info",
        message:
          info?.behind && info.behind > 0
            ? t("已获取远端最新状态，落后 {n} 个提交", { n: info.behind })
            : t("已获取远端最新状态，没有新提交"),
      });
    } catch (e) {
      fail(e);
    } finally {
      setSyncing(null);
    }
  }, [root, host, reloadInfo, addToast, t, info?.behind]);

  const pullRemote = useCallback(async () => {
    if (busyRef.current) return;
    if (!info?.upstream) {
      addToast({ tone: "info", message: t("当前分支还没有上游分支，先推送一次即可建立关联") });
      return;
    }
    setSyncing("pull");
    try {
      await host.runNet(t("拉取仓库"), root, (id) => gitPull(root, id));
      await reloadAll();
      host.workspaceChanged(root);
      addToast({ tone: "success", message: t("拉取完成") });
    } catch (e) {
      // 冲突等失败详情在输出窗口里；这里只留提示
      addToast({ tone: "error", message: t("拉取未完成，详情见命令输出") });
      void reloadInfo();
    } finally {
      setSyncing(null);
    }
  }, [root, host, reloadAll, addToast, t, info?.upstream]);

  const pushRemote = useCallback(async () => {
    if (busyRef.current) return;
    const current = info;
    if (!current) return;
    if (current.ahead === 0) {
      addToast({ tone: "info", message: t("没有待推送的提交") });
      return;
    }
    if (current.behind > 0) {
      addToast({ tone: "error", message: t("远端还有未拉取的提交，请先拉取再推送") });
      return;
    }
    const count = current.ahead;
    const hadUpstream = !!current.upstream;
    const name = current.branch;
    setSyncing("push");
    try {
      await host.runNet(t("推送到远端"), root, (id) => gitPush(root, id, !hadUpstream));
      await reloadInfo();
      addToast({
        tone: "success",
        message: hadUpstream
          ? t("已推送 {n} 个提交到 {remote}/{branch}", { n: count, remote: current.remote_name ?? "origin", branch: name })
          : t("已推送 {n} 个提交，并关联 {remote}/{branch}", { n: count, remote: current.remote_name ?? "origin", branch: name }),
      });
    } catch (e) {
      addToast({ tone: "error", message: t("推送未完成，详情见命令输出") });
      void reloadInfo();
    } finally {
      setSyncing(null);
    }
  }, [root, host, reloadInfo, addToast, t, info]);

  const switchBranch = useCallback(
    async (name: string) => {
      if (busyRef.current || name === branchRef.current) return;
      try {
        if (!(await host.checkout(root, name))) return;
        setFilter("");
        setDraft("");
        setSelectedChangePath(null);
        setSelectedHash(null);
        setSelectedHistoryPath(null);
        await reloadAll();
        host.workspaceChanged(root);
        addToast({ tone: "info", message: t("已切换到 {branch}", { branch: name }) });
      } catch (e) {
        fail(e);
      }
    },
    [root, host, reloadAll, addToast, t, fail],
  );

  const createBranch = useCallback(
    async (rawName: string): Promise<string | null> => {
      if (busyRef.current) return t("当前有 Git 操作正在进行，请稍后再试");
      const name = rawName.trim();
      const invalid = t("分支名不合法：不能含空格、..、@{ 或连续斜杠，不能以 / 或 . 开头或结尾");
      if (!name) return t("请输入分支名称");
      if (
        name.startsWith("-") ||
        name.startsWith("/") ||
        name.startsWith(".") ||
        name.endsWith("/") ||
        name.endsWith(".") ||
        name.endsWith(".lock") ||
        name.includes("..") ||
        name.includes("@{") ||
        name.includes("//") ||
        [...name].some((ch) => /[\s~^:?*[\\\u0000-\u001f]/.test(ch))
      ) {
        return invalid;
      }
      if (branches.some((b) => b.name === name)) return t("已存在同名分支");
      try {
        await gitCreateBranch(root, name);
      } catch (e) {
        return gitErrText(e);
      }
      setFilter("");
      setDraft("");
      setSelectedChangePath(null);
      setSelectedHash(null);
      await reloadAll();
      host.workspaceChanged(root);
      addToast({ tone: "success", message: t("已创建并切换到 {branch}", { branch: name }) });
      return null;
    },
    [root, reloadAll, host, addToast, t, branches],
  );

  const selectTag = useCallback(
    (tag: GitTagInfo) => {
      setViewState("history");
      setFilter(tag.name);
      // 历史还没拉过就先拉首页（同步置 loading，切视图 effect 不会重复拉）；
      // 目标提交不在已加载页里 → 继续翻页找（有上限），找到即选中
      void (async () => {
        if (commitsRef.current.length === 0 && !commitsLoadingRef.current) {
          await loadCommits(true);
        }
        for (let i = 0; i <= MAX_TAG_PAGE_CHASE; i++) {
          const hit = commitsRef.current.find((c) => hashMatches(c, tag.short));
          if (hit) {
            setSelectedHash(hit.hash);
            return;
          }
          if (!hasMoreRef.current) return;
          await loadCommits(false);
        }
      })();
    },
    [loadCommits],
  );

  /** 概览未加载前分支名回落 "HEAD"（toast / 按钮文案用） */
  const branch = info?.branch ?? "HEAD";
  branchRef.current = branch;

  const repoName = root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root;
  const pendingCommits = useMemo(() => (info?.pending ?? []).map(toCommit), [info]);

  return {
    root,
    repoName,
    remoteName: info?.remote_name ?? null,
    originUrl: info?.remote_url ?? null,
    branch,
    branches,
    tags: info?.tags ?? [],
    upstream: info?.upstream ?? null,
    upstreamShort: info?.upstream_short ?? null,
    view,
    filter,
    ahead: info?.ahead ?? 0,
    behind: info?.behind ?? 0,
    hasUpstream: !!info?.upstream,
    lastFetched: fetchAge(info?.last_fetch_ms ?? null),
    loadError,
    loaded,
    changes,
    changesLoading,
    changesError,
    commits,
    commitsLoading,
    commitsError,
    hasMore,
    stagedCount,
    unstagedCount,
    dirtyCount: changes.length,
    selectedChange,
    changePatch,
    selectedCommit,
    commitFiles,
    commitFilesError,
    selectedHistoryFile,
    historyPatch,
    draft,
    syncing,
    committing,
    busy,
    pendingCommits,
    refresh: () => void reloadAll(),
    changeView,
    setFilter,
    selectChange: setSelectedChangePath,
    selectCommit: setSelectedHash,
    selectHistoryFile: setSelectedHistoryPath,
    selectTag,
    loadMore: () => void loadCommits(false),
    setDraft,
    toggleStage,
    stageAll,
    unstageAll,
    commit,
    fetch: fetchRemote,
    pull: pullRemote,
    push: pushRemote,
    switchBranch,
    createBranch,
  };
}
