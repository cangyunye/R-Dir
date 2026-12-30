import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { exit } from "@tauri-apps/plugin-process";
import { isTauri, listen } from "@/lib/ipc";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getName, getVersion } from "@tauri-apps/api/app";
import {
  open as openDialog,
} from "@tauri-apps/plugin-dialog";
import { dialogOpen as webDialogOpen, dialogSave as webDialogSave } from "@/lib/fileDialog";
import {
  listOpeners as apiListOpeners,
  listPlugins as apiListPlugins,
  setPluginEnabled as apiSetPluginEnabled,
  httpDownloadTo,
  cancelHttpDownload,
  openWith as apiOpenWith,
  openLocalFile as apiOpenLocalFile,
  openExternal as apiOpenExternal,
  addCustomOpener as apiAddCustomOpener,
  removeCustomOpener as apiRemoveCustomOpener,
  setOpenerExtensions as apiSetOpenerExtensions,
  listShells as apiListShells,
  openTerminal as apiOpenTerminal,
  vscodeDetected as apiVscodeDetected,
  openVscode as apiOpenVscode,
  listGitTools as apiListGitTools,
  openGitTool as apiOpenGitTool,
  listQuickTools as apiListQuickTools,
  addQuickTool as apiAddQuickTool,
  removeQuickTool as apiRemoveQuickTool,
  moveQuickTool as apiMoveQuickTool,
  setQuickToolArgs as apiSetQuickToolArgs,
  openQuickTool as apiOpenQuickTool,
  detectEditors as apiDetectEditors,
  isAppElevated as apiIsAppElevated,
  openAsAdmin as apiOpenAsAdmin,
  type OpenerItem,
  type PluginInfo,
  type ShellItem,
  type GitToolItem,
  type QuickToolItem,
  type EditorCandidate,
  nfsPluginImport,
  nfsPluginInstallOnline,
  nfsPluginUninstall,
  pluginsCheckUpdates,
  type PluginUpdateStatus,
} from "@/lib/openerApi";
import type {
  ClipboardState,
  DiffEntry,
  FileEntry,
  PaneNode,
  PaneState,
  QuickAccessItem,
  ResolutionPlan,
  SessionLayout,
  SessionTab,
  SortDir,
  SortKey,
  SplitDir,
  PaneDockEdge,
  SftpServerView,
  TabFavorite,
  TabState,
  ThemeMode,
  TransferConflict,
  TransferProgress,
  VolumeInfo,
} from "@/lib/types";
import { dedupeName } from "@/lib/favorites";
import { normalizeScpLikeSftp, parseSftpAuthority, isSftpPath, isHttpPath, isNfsPath } from "@/lib/sftp-path";
import { resolveDragOp } from "@/lib/drag-op";
import { backendCaps, backendKind, maxDiffLevelFor, pathScheme } from "@/lib/backends";
import { resolvePasteSource, samePathList, systemClipboardKey } from "@/lib/clipboard-source";
import {
  computeAlignment,
  marksFromOutcome,
  mirrorPath,
  relOf,
  type DiffMarkMap,
  type LinkSide,
  type SyncLink,
} from "@/lib/sync-link";
import { useSftp } from "@/hooks/useSftp";
import { useModalLayer } from "@/hooks/useModalLayer";
import { isTopModalLayer } from "@/lib/modal-stack";
import {
  cancelDiff,
  copyEntries,
  copyEntriesPlan,
  createDir,
  createFile,
  deleteEntries,
  diffDirs,
  getHomeDir,
  getQuickAccess,
  getVolumes,
  isSelfMutatedDir,
  listDir,
  moveEntries,
  moveEntriesPlan,
  noteSelfMutatedDirs,
  queryModifiers,
  scanConflicts,
  scanDirDuplicates,
  type DirDuplicate,
  clipboardWriteFiles,
  clipboardReadFiles,
  clipboardClearFiles,
  parentDir,
  permanentDeleteEntries,
  restoreFromTrash,
  cancelTransfer,
  fsWatchSet,
  remoteTempInfo,
  renameEntry,
  resolvePath,
  sftpCreateFile,
  sftpDelete,
  sftpDownload,
  sftpDownloadTo,
  sftpMkdir,
  sftpMove,
  sftpRename,
  sftpRelay,
  sftpScanConflicts,
  sftpScanDownloadConflicts,
  sftpUpload,
  nfsCreateFile,
  nfsDelete,
  nfsDownloadTo,
  nfsMkdir,
  nfsRename,
  nfsUpload,
  sessionLoad,
  sessionSave,
  sessionClear,
  favoritesLoad,
  favoritesSave,
  allowExit,
  statPath,
  iconPositionsLoad,
  iconPositionsSave,
  statEntry,
  compressItems,
  extractArchive,
  launchPathsTake,
  shellModeStatus,
  createShortcuts,
  gitStatusBrief,
  gitCheckoutBranch,
  gitPull,
  gitPush,
  gitFileDiff,
  gitFileFetchRestore,
  gitRestoreHead,
  type GitBrief,
} from "@/lib/api";
import { isArchiveExt, browsableArchiveOf } from "@/lib/filekind";
import { ConnectDialog } from "@/components/ConnectDialog";
import { GitLogDialog, type GitLogRequest } from "@/components/GitLogDialog";
import { CommitPickerDialog, type CommitPick } from "@/components/CommitPickerDialog";
import type { GitViewHost } from "@/hooks/useGitRepo";
import {
  GIT_TAB_COLOR,
  gitHistoryEntry,
  gitTabTitle,
  gitUrlOf,
  isGitUrl,
  parseGitHistoryEntry,
  parseGitUrl,
  sameRepoPath,
} from "@/lib/git-path";
import type { GitAction } from "@/components/EntryContextMenu";
import { PasswordDialog } from "@/components/PasswordDialog";
import type { SectionId as SettingsSectionId } from "@/components/SettingsDialog";
import { ConflictDialog } from "@/components/ConflictDialog";
import { drilledTypeClashes, remoteNamesFromPlan, splitRemoteConflicts } from "@/lib/transfer";
import { mapWithConcurrency } from "@/lib/concurrency";
import { AppConfirmDialog, type AppConfirmRequest } from "@/components/AppConfirmDialog";
import { LockInfoDialog, type LockInfoRequest } from "@/components/LockInfoDialog";
import { MasterKeyDialog } from "@/components/MasterKeyDialog";
import { basename, formatSize, isAbsolutePath } from "@/lib/format";
import { ARCHIVE_INLINE_MAX_BYTES } from "@/lib/preview";
import { hasScheme } from "@/lib/cmdline";
import { normalizeExts } from "@/lib/openers";
import {
  collectPaneIds,
  firstPaneId,
  isSinglePane,
  makeSplit,
  removePane,
  replacePane,
  resetRatios,
  setSplitRatio,
  swapPanes,
  movePaneToEdge,
} from "@/lib/paneTree";
import { paneDropZoneAt, type PaneDropZone } from "@/lib/pane-dock";
import { ACTIONS, bindingOf, findAction, formatBinding, isMac, keyEventString } from "@/lib/keymap";
import { pickComparePaths } from "@/lib/compare-pick";
import { loadLanguage, type Language } from "@/lib/i18n";
import { isCancelledError, isExistsError, isInUseError, isNoSuchPathError, t, terr } from "@/lib/i18n";
import {
  applyThemePack,
  deleteThemePack as apiDeleteThemePack,
  exportThemePack as apiExportThemePack,
  installThemePack as apiInstallThemePack,
  loadActiveThemePackId,
  loadThemePacks,
  saveActiveThemePackId,
  saveThemePack as apiSaveThemePack,
  type ThemeLoadError,
  type ThemePack,
} from "@/lib/themePacks";
import { createDraft, isSameDraft, toPackJson, validateDraft, type DraftSource } from "@/lib/themeEditor";
import { LanguageProvider } from "@/lib/LanguageProvider";
import { serializeSession, serializeSessionTab, sessionSignature, sftpAuthorityId } from "@/lib/session";
import { getNativeDragOut, probeNativeDragOut, setNativeDragOut, getHtml5Drag, setHtml5Drag, canNativeDragOut } from "@/lib/native-drag";
import { dropTargetAt, type DropTarget } from "@/lib/drop-target";
import { addPathsToTag, tagDropAt } from "@/lib/tag-drop";
import { rootZoomFactor } from "@/lib/zoom";
import {
  getSearchDrag,
  finishSearchDrag,
  emitSearchDragHover,
  resolveSearchDropAt,
} from "@/lib/search-drag";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  checkAppUpdate,
  downloadAndInstallUpdate,
  DOCS_URL,
  REPO_URL,
  type AvailableUpdate,
  type UpdateProgress,
} from "@/lib/update";
import { CHANGELOG_PAGE_URL } from "@/lib/changelogRemote";
import {
  loadCustomQuick,
  loadFileTags,
  parentOf,
  saveCustomQuick,
  saveFileTags,
  tagById,
  tagLabel,
  loadTagNames,
  saveTagNames,
  TAG_DEFS,
  allTags,
  loadCustomTags,
  saveCustomTags,
  MAX_TAGS,
  MAX_QUICK,
  loadUiFontSize,
  saveUiFontSize,
  uiFontZoom,
  loadUiFontFamily,
  saveUiFontFamily,
  uiFontFamilyStack,
  UI_FONT_FAMILIES,
  loadShowExtensions,
  loadSidebarCollapsed,
  saveSidebarCollapsed,
  saveShowExtensions,
  loadAnimLevel,
  saveAnimLevel,
  type AnimLevel,
  loadTagScheme,
  saveTagScheme,
  type TagScheme,
  loadDiffCaseSensitive,
  loadDiffMtimeTolerance,
  loadPrefsFromDisk,
  mergeDiskPrefs,
  flushPrefsToDisk,
  remapPrefixedPath,
  loadEntryAliases,
  saveEntryAliases,
  loadMenuConfig,
  saveMenuConfig,
  type MenuConfig,
  loadRemoteTempDir,
  saveRemoteTempDir,
  entryDisplayName,
  type EntryAliases,
  type FileTags,
  type TagDef,
  type TagNames,
} from "@/lib/persist";
import { setAnimLevelRef } from "@/lib/anim";
import { DragGhostCards } from "@/components/DragGhost";
import { shareStopByDir, shareList, type IconPositionMap } from "@/lib/api";
import { loadAutoArrangeDirs, saveAutoArrangeDirs } from "@/lib/persist";
import { type ClipOp, type IconSize, type ViewMode } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { AlertCircle, Bird, Check, ClipboardCheck, ClipboardPaste, Download, GitBranch, Scissors, Settings } from "lucide-react";
import { cn } from "@/lib/utils";
import { PropertiesDialog } from "@/components/PropertiesDialog";
import { BatchRenameDialog } from "@/components/BatchRenameDialog";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { DiffDialog } from "@/components/DiffDialog";
import { TextDiffDialog, type TextDiffSource } from "@/components/TextDiffDialog";
import { ComparePickDialog, type ComparePickPane } from "@/components/ComparePickDialog";
import { GitDiffDialog } from "@/components/GitDiffDialog";
import { SyncDiffModal } from "@/components/SyncDiffPanel";
import { AppMenu } from "@/components/AppMenu";
import { CommandPalette, type CommandItem } from "@/components/CommandPalette";
import { FavoritesPalette } from "@/components/FavoritesPalette";
import { PreviewDrawer } from "@/components/PreviewDrawer";
import { PreviewCenter } from "@/components/PreviewCenter";
import { NavDebugOverlay } from "@/components/NavDebugOverlay";
import { navDebugPush, navDebugEnabled } from "@/lib/nav-debug";
import { ThemeStudioDrawer, type ThemeStudioSession } from "@/components/ThemeStudioDrawer";
import { BrowseMode } from "@/components/BrowseMode";
import { useSniffPreviewList } from "@/hooks/useSniffPreviewList";
import { isImageEntry, previewKindOf } from "@/lib/preview";
import {
  loadPreviewPrefs,
  savePreviewPrefs,
  loadSheetPalette,
  saveSheetPalette,
  type PreviewPrefs,
  type SheetPalette,
} from "@/lib/persist";

/** 虚拟标签目录：tags://<tagId>（地址栏可直接输入） */
const VIRTUAL_TAG_RE = /^tags:\/\/([a-z0-9_-]+)$/;

/** 路径末段（拖影落点行/徽章显示名）；兼容 / 与 \ 分隔 */
const basenameOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** 本地 → SFTP 并发上传上限（与后端每服务器连接/操作配额一致） */
const SFTP_UPLOAD_CONCURRENCY = 5;
let sftpUploadTaskSeq = 0;
/** 生成上传任务 id（后端把该次上传的进度/收尾帧与取消都绑定到这个 id） */
function nextSftpUploadTaskId(): string {
  sftpUploadTaskSeq += 1;
  return `sftp:upload-${Date.now().toString(36)}-${sftpUploadTaskSeq}`;
}

/** 非活动标签 keep-alive 上限（LRU）：超出后最久未激活的标签树卸载，退回「激活时重建」 */
const KEEP_ALIVE_MAX = 8;

/** 恢复时把旧 paneId 重映射到本次新分配的 id（分屏树原样保留比例/方向） */
function remapNode(node: PaneNode, remap: Map<number, number>): PaneNode {
  if (node.type === "pane") {
    const nid = remap.get(node.paneId);
    return nid !== undefined ? { type: "pane", paneId: nid } : node;
  }
  return { ...node, a: remapNode(node.a, remap), b: remapNode(node.b, remap) };
}

/** 关闭标签入栈的轻量副本：只清空大数组 entries，其余窗格状态保留；
 *  重开时由 reopenTab 按路径重新加载目录（tags:// 虚拟标签不靠 entries 渲染）。 */
function stripClosedTab(tab: TabState): TabState {
  const panes: Record<number, PaneState> = {};
  for (const p of Object.values(tab.panes)) {
    const virtual = !!p.tagId || VIRTUAL_TAG_RE.test(p.path);
    if (p.path.startsWith("sftp://")) {
      // 重开时同样不自动连接：恢复成居中的「连接 / 取消并关闭」提示
      panes[p.id] = {
        ...p,
        entries: [],
        loading: false,
        error: null,
        sftpPrompt: { serverId: sftpAuthorityId(p.path) ?? "" },
      };
      continue;
    }
    panes[p.id] = { ...p, entries: [], loading: virtual ? false : true };
  }
  return { ...tab, panes };
}

/** SessionTab 快照 → 新 TabState（重新分配 tab/pane id，分屏树重映射）。
 *  会话恢复与「打开收藏」共用；SFTP 窗格不自动连接，只挂 sftpPrompt 等用户确认。 */
function buildTabFromSnapshot(st: SessionTab): { tab: TabState } {
  const remap = new Map<number, number>();
  const panes: Record<number, PaneState> = {};
  const tabId = nextTabId++;
  for (const sp of st.panes) {
    const p = makePane(sp.path);
    if (typeof sp.zoom === "number" && sp.zoom >= 0.5 && sp.zoom <= 2) p.zoom = sp.zoom;
    // v0.27 视图模式与图标档位（旧会话缺省 details/64；越界值回默认）
    // v0.67 画廊并入大图标：旧会话里的 gallery 归化为 icons（档位保留）
    const savedView = sp.viewMode as string | undefined;
    if (savedView === "gallery") {
      p.viewMode = "icons";
    } else if (savedView === "icons" || savedView === "details" || savedView === "tree") {
      p.viewMode = savedView;
    }
    if ([48, 64, 96, 128].includes(sp.iconSize as 48)) {
      p.iconSize = sp.iconSize as PaneState["iconSize"];
    }
    remap.set(sp.id, p.id);
    if (sp.kind === "tag" && sp.tagId) p.tagId = sp.tagId;
    if (sp.kind === "git" && sp.gitView) {
      p.gitView = { path: p.path, view: sp.gitView };
      p.title = gitTabTitle(p.path);
    }
    if (sp.kind === "sftp" || sp.path.startsWith("sftp://")) {
      const serverId = sp.serverId ?? sftpAuthorityId(sp.path) ?? "";
      p.loading = false;
      p.error = null;
      p.sftpPrompt = { serverId };
    }
    panes[p.id] = p;
  }
  const root = remapNode(st.root as PaneNode, remap);
  const activePane = remap.get(st.activePane) ?? firstPaneId(root);
  return {
    tab: {
      id: tabId,
      title: st.title || "",
      customTitle: st.customTitle,
      root,
      activePane,
      panes,
    },
  };
}

function tagTitle(tagId: string, names?: TagNames): string {
  const def = tagById(tagId);
  const n = names ?? loadTagNames();
  return t("标签：{name}", { name: def ? tagLabel(def, n) : tagId });
}

/** 导航历史条目 → 窗格补丁：tags:// 虚拟标签视图 / git:// Git 视图（v0.66）/ 普通目录。
 *  后退 / 前进共用；虚拟视图态（tagId / gitView）显式给值，离开即清，不残留上一视图的态。 */
function patchForHistoryEntry(target: string): Partial<PaneState> {
  const mt = target.match(VIRTUAL_TAG_RE);
  if (mt) {
    return { path: target, title: tagTitle(mt[1]), tagId: mt[1], gitView: undefined, selection: [] };
  }
  const g = parseGitHistoryEntry(target);
  if (g) {
    return {
      path: g.path,
      title: gitTabTitle(g.path),
      tagId: undefined,
      gitView: { path: g.path, view: g.view },
      selection: [],
    };
  }
  return { path: target, title: basename(target), tagId: undefined, gitView: undefined, selection: [], sftpPrompt: undefined };
}

/** 窗格当前生效的 Git 视图态：绑定目录与窗格当前目录不一致 = 已失效（绕过 patchPane
 *  的导航改了路径），视为没有。App 内判断「窗格是否停在 Git 视图」一律走这里。 */
function gitViewOf(pane: PaneState | null | undefined): NonNullable<PaneState["gitView"]> | undefined {
  const g = pane?.gitView;
  return g && pane && sameRepoPath(g.path, pane.path) ? g : undefined;
}
import { TabBar } from "@/components/TabBar";
import { Toolbar } from "@/components/Toolbar";
import { Sidebar } from "@/components/Sidebar";
import {
  SplitView,
  PANE_SWAP_DND_TYPE,
  type PaneHandlers,
  type PaneSwapDrag,
} from "@/components/SplitView";
import { SearchPanel } from "@/components/SearchPanel";
import { StatusBar } from "@/components/StatusBar";
import { TaskPanel, type TaskPanelTask } from "@/components/TaskPanel";
import { ShortcutsHelp } from "@/components/ShortcutsHelp";
import { ZipBrowseDialog, type ZipBrowseRequest } from "@/components/ZipBrowseDialog";
import { GitOutputDialog } from "@/components/GitOutputDialog";
import type { GitTaskState } from "@/components/TaskPanel";
import type { ArchiveUiProps } from "@/components/preview/ArchiveInline";
import { SettingsDialog } from "@/components/SettingsDialog";
import { ShareDialog } from "@/components/ShareDialog";
import { SharePanel } from "@/components/SharePanel";

let nextTabId = 1;
let nextPaneId = 1;
let nextSplitId = 1;

/** 可撤销/重做的文件操作记录（只记录可安全反向的操作；永久删除与 SFTP 删除不记录） */
type FileOp =
  | {
      kind: "copy";
      src: string[];
      created: string[];
      dest: string;
      srcPane: number;
      destPane: number;
    }
  | {
      kind: "move";
      pairs: [string, string][];
      dest: string;
      srcPane: number;
      destPane: number;
    }
  | { kind: "rename"; oldPath: string; newPath: string; paneId: number }
  | { kind: "create"; path: string; isDir: boolean; paneId: number }
  /** 回收站删除：撤销 = restore_from_trash，重做 = 再删一次 */
  | { kind: "delete"; paths: string[]; paneId: number };

function makePane(path: string): PaneState {
  return {
    id: nextPaneId++,
    path,
    title: basename(path),
    history: [path],
    histIndex: 0,
    entries: [],
    loading: true,
    error: null,
    sortKey: "name",
    sortDir: "asc",
    zoom: 1,
    viewMode: "details",
    iconSize: 64,
    selection: [],
    refreshKey: 0,
  };
}

function makeTab(path: string): TabState {
  const pane = makePane(path);
  return {
    id: nextTabId++,
    title: pane.title,
    root: { type: "pane", paneId: pane.id },
    activePane: pane.id,
    panes: { [pane.id]: pane },
  };
}

/** 计算父目录（前端轻量实现，兼容 / 与 \） */
function parentPath(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (idx <= 0) return path;
  return path.slice(0, idx);
}

/** 去掉末尾斜杠（sftp 根目录窗格路径带 `/`，parentPath 结果不带）后再比较目录 */
function trimSlash(path: string): string {
  return path.replace(/\/+$/, "");
}

/** 远程传输同名确认文案（v0.44.0 抽出：远程→本地下载 / 本地→远程上传 / SFTP 中转共用）。
 *  v0.37 单条冲突附源/目标大小对比（SFTP 不查 MD5：远程算哈希代价高且不普遍支持）；
 *  任一侧为目录或大小查不到 → 退回仅名单；多条列前 5 个名字 */
async function clashConfirmMessage(
  clashPaths: string[],
  destByName: Map<string, FileEntry>,
  srcEntryOf: (path: string) => Promise<FileEntry | undefined>,
): Promise<string> {
  if (clashPaths.length === 1) {
    const p = clashPaths[0];
    const srcEntry = await srcEntryOf(p).catch(() => undefined);
    const destEntry = destByName.get(basename(p));
    const sizeLine =
      srcEntry && destEntry && !srcEntry.is_dir && !destEntry.is_dir
        ? t("源 {src}　目标 {dst}", { src: formatSize(srcEntry.size), dst: formatSize(destEntry.size) })
        : null;
    return sizeLine
      ? t("目标目录已有同名条目：{name}\n{size}", { name: basename(p), size: sizeLine })
      : t("目标目录已有同名条目：{name}", { name: basename(p) });
  }
  return t("目标目录已有同名条目：{names}{more}", {
    names: clashPaths.map(basename).slice(0, 5).join("、"),
    more: clashPaths.length > 5 ? t("等 {n} 项", { n: clashPaths.length }) : "",
  });
}

/** 远程协议路径（sftp / http）：交给本地应用前需先取回本地副本（v0.37） */
function isRemoteSchemePath(path: string): boolean {
  return (
    path.startsWith("sftp://") ||
    path.startsWith("http://") ||
    path.startsWith("https://")
  );
}

/** v0.53 操作气泡图标槽（iOS 弹窗卡片式）：kind → 圆形槽配色 + lucide 图标。
 *  配色全部取主题 token（调色盘同步，此前写死 Tailwind 色板、换主题不跟随）：
 *  copy → 主色（随「全局色相联动」旋转）；paste·通用成功 → 成功色 --ok；
 *  cut → 文件夹色 --folder——调色盘没有「警告」token，借用同属功能色的黄色系
 *  （功能色与全局约定一致，不跟随色相旋转）。paste 有专属图标，缺省用对勾 */
const TOAST_KIND_STYLE: Record<"copy" | "cut" | "paste" | "check", { slot: string; icon: typeof Check }> = {
  copy: { slot: "bg-primary/10 text-primary", icon: ClipboardCheck },
  cut: { slot: "bg-folder/10 text-folder", icon: Scissors },
  paste: { slot: "bg-ok/10 text-ok", icon: ClipboardPaste },
  check: { slot: "bg-ok/10 text-ok", icon: Check },
};

function ToastIconSlot({ kind }: { kind?: "copy" | "cut" | "paste" }) {
  const s = TOAST_KIND_STYLE[kind ?? "check"];
  return (
    <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", s.slot)}>
      <s.icon className="h-5 w-5" />
    </span>
  );
}

/** v0.72 设置伪标签激活时仍放行的应用级快捷键；文件/窗格操作类一律屏蔽，避免误操作后台窗格 */
const SETTINGS_ALLOWED_ACTION_IDS = new Set([
  "newTab",
  "closeTab",
  "nextTab",
  "prevTab",
  "reopenTab",
  "openSettings",
  "commandPalette",
  "openFavorites",
  "listTabs",
  "toggleTheme",
  "toggleThemeStudio",
  "refresh",
]);

export default function App() {
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [activeId, setActiveId] = useState<number>(0);
  /** v0.71 全部标签面板打开请求：快捷键 listTabs 每次触发递增，TabBar 监听后展开并聚焦筛选框 */
  const [tabListTick, setTabListTick] = useState(0);
  /** v0.22.1（方案B）：保留挂载的标签树（含活动标签，最近激活优先）。
   *  切换标签用 React <Activity> 隐藏而非卸载——不重建虚拟列表行/每行右键菜单子树，
   *  sorted 等 useMemo 与滚动状态全部保留；超 KEEP_ALIVE_MAX 淘汰最旧（配合方案A
   *  的 loadedPaneKey，淘汰后再次激活仍不重读目录，只付一次挂载成本）。 */
  const [keptTabIds, setKeptTabIds] = useState<number[]>([]);
  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);
  const [quickAccess, setQuickAccess] = useState<QuickAccessItem[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  /** 搜索面板冻结的目标窗格 id（打开时锁定，切换窗格不再自动重搜） */
  const [searchPaneId, setSearchPaneId] = useState<number | null>(null);
  /** 标签收藏（favorites.json，独立于退出会话保存）：数据 + 面板开关 */
  const [favorites, setFavorites] = useState<TabFavorite[]>([]);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [homePath, setHomePath] = useState("");
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  /** 剪贴板状态的 ref 镜像：doPasteInner 等异步流程 await 之后要读最新值（闭包可能滞后一拍） */
  const clipboardRef = useRef<ClipboardState | null>(null);
  const commitClipboard = useCallback((next: ClipboardState | null) => {
    clipboardRef.current = next;
    setClipboard(next);
  }, []);
  /** v0.52 剪切置灰（Windows 语义）：op=cut 的路径整批半透明；随后 copy 覆盖剪贴板
   *  或粘贴/清空后自动解除——置灰派生自剪贴板，无独立状态 */
  const cutPaths = useMemo(
    () => (clipboard?.op === "cut" ? new Set(clipboard.paths) : new Set<string>()),
    [clipboard],
  );
  /** 同名冲突裁决：非空时显示 ConflictDialog，resolve 存 ref 供异步等待 */
  const [conflictReq, setConflictReq] = useState<TransferConflict[] | null>(null);
  /** v0.32 解压加密压缩包的密码框请求：onSubmit 就地重试，resolve(true)=已解压成功 / false=放弃 */
  const [extractPw, setExtractPw] = useState<{
    name: string;
    archivePath: string;
    targetDir: string;
    paneId: number;
    wrong: boolean;
    resolve: (ok: boolean) => void;
  } | null>(null);
  /** v0.28.0 应用内确认框（替代原生 confirm：Windows 原生是经典样式弹窗） */
  const [appConfirmReq, setAppConfirmReq] = useState<AppConfirmRequest | null>(null);
  /** feat/file-lock 占用详情弹层（删除/移动/改名 IN_USE 失败 + 右键「查看占用」共用） */
  const [lockInfo, setLockInfo] = useState<LockInfoRequest | null>(null);
  /** 确认框裁决：confirm = 确认按钮、alt = 可选第三按钮（altLabel）、cancel = 取消/Esc/点遮罩 */
  const appConfirmResolver = useRef<((v: "confirm" | "cancel" | "alt") => void) | null>(null);
  const appConfirmChoice = useCallback(
    (req: AppConfirmRequest) =>
      new Promise<"confirm" | "cancel" | "alt">((resolve) => {
        appConfirmResolver.current = resolve;
        setAppConfirmReq(req);
      }),
    [],
  );
  /** 布尔收敛版（绝大多数调用方只有确定/取消两种结果） */
  const appConfirm = useCallback(
    async (req: AppConfirmRequest) => (await appConfirmChoice(req)) === "confirm",
    [appConfirmChoice],
  );
  /** SFTP 服务器配置覆盖确认：新增/改动撞到已有 user@host:port 条目时提示
   *  （后端保存为整条 upsert，会覆盖显示名/分组等；右键「编辑」同一台不弹） */
  const confirmSftpServerOverwrite = useCallback(
    async (existing: SftpServerView) =>
      appConfirm({
        title: t("覆盖服务器配置"),
        message: t("「{id}」已存在（现有名称：{name}），保存将覆盖其显示名、分组等配置", {
          id: existing.id,
          name: existing.name,
        }),
        confirmLabel: t("覆盖保存"),
        danger: true,
      }),
    [appConfirm, t],
  );
  const settleAppConfirm = useCallback((v: "confirm" | "cancel" | "alt") => {
    setAppConfirmReq(null);
    const resolve = appConfirmResolver.current;
    appConfirmResolver.current = null;
    resolve?.(v);
  }, []);
  const conflictResolver = useRef<((plan: ResolutionPlan | null) => void) | null>(null);
  const [renaming, setRenaming] = useState<{
    paneId: number;
    path: string;
    name: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** v0.14 复制/剪切成功后的中央提示（约 1 秒内消失）；v0.31.1 起同一浮层承载 error 变体；
   *  v0.53 kind 决定卡片图标（copy/cut/paste 专属，缺省通用成功），样式对齐 iOS 弹窗卡片 */
  const [clipboardTip, setClipboardTip] = useState<{
    text: string;
    tick: number;
    variant?: "info" | "error";
    kind?: "copy" | "cut" | "paste";
  } | null>(null);
  const clipboardTipTimer = useRef<number | null>(null);
  const flashClipboardTip = useCallback((text: string, ms = 900, kind?: "copy" | "cut" | "paste") => {
    setClipboardTip({ text, tick: Date.now(), variant: "info", kind });
    if (clipboardTipTimer.current) window.clearTimeout(clipboardTipTimer.current);
    clipboardTipTimer.current = window.setTimeout(() => setClipboardTip(null), ms);
  }, []);
  /** 传输/覆盖失败的中央红色提示：与「已复制 / 已剪切」同位同款，不再只靠状态栏一行小字 */
  const flashErrorTip = useCallback((text: string, ms = 3600) => {
    setClipboardTip({ text, tick: Date.now(), variant: "error" });
    if (clipboardTipTimer.current) window.clearTimeout(clipboardTipTimer.current);
    clipboardTipTimer.current = window.setTimeout(() => setClipboardTip(null), ms);
  }, []);
  /** 拖拽悬停目标窗格（自实现 DnD）。仅跨窗格的窗格级目标亮提示条；
   *  悬停在目录条目上改由 dragDir 高亮那个条目（更精确，提示条不再常驻源窗格）。 */
  const [dragOver, setDragOver] = useState<{
    targetPaneId: number;
    op: "copy" | "move";
  } | null>(null);
  /** 拖拽悬停的目录条目（详情列表目录行 / 大图标文件夹图标）：投放 = 移入/复制进该目录 */
  const [dragDir, setDragDir] = useState<{ paneId: number; path: string } | null>(null);
  /** 拖拽悬停中的左侧标签 id（Sidebar 高亮用；落点命中由 tagDropAt 统一解析） */
  const [tagDropTarget, setTagDropTarget] = useState<string | null>(null);
  /** 应用发起的原生/HTML5 拖拽会话的跟手拖影（v0.49 特性4 补口）：Windows 原生
   *  CF_HDROP 拖拽时 WebView2 区域内系统拖拽影像不可见（实测「毫无抓住的感觉」），
   *  应用自渲染 DragGhost 内容；悬停目录条目时落点行显示「复制/移动到「目录名」」
   *  （与引擎 A 拖影的落点行同款）。引擎 A（自研鼠标拖拽）不经这里——它有自己的
   *  ghostRef 拖影。位置命令式驱动（over 事件高频），内容 state 见 nativeGhostInfo。 */
  /** 落点确认徽章（v0.49 特性4）：仅外部拖入（资源管理器 → 应用）的会话使用——
   *  外部文件不是应用条目、没有可渲染的拖影内容，悬停目录条目时跟随光标显示
   *  「复制到「目录名」」。应用发起的会话用 nativeGhost 拖影。
   *  位置命令式直写（over 事件高频，App 整树重渲染不可承受——与上方
   *  nativeGhost 同款架构），state 只存内容（name/op）按 key 去重；条件挂载
   *  保住雅模式入场动画，挂载初值经 layout effect 从 posRef 补写。 */
  const [dropBadge, setDropBadge] = useState<{ name: string; op: "copy" | "move" } | null>(null);
  const dropBadgeRef = useRef<HTMLDivElement | null>(null);
  const dropBadgePosRef = useRef<{ x: number; y: number } | null>(null);
  /** nativeGhost 的位置走命令式（over 事件高频，App 整树重渲染不可承受），
   *  内容（paths/op/落点）按 key 去重后进 state。两套 effect（Tauri 拖放事件
   *  订阅 / window dragover HTML5 链路）共用。 */
  const nativeGhostRef = useRef<HTMLDivElement | null>(null);
  const nativeGhostInfoRef = useRef<{
    key: string;
    sourcePaneId: number | null;
    paths: string[];
    op: "copy" | "move";
    dropDir: string | null;
    /** 搜索拖拽会话（feat/search-drag）：拖影内容按会话条目回查（搜索行不在窗格条目表） */
    entries?: FileEntry[];
    /** 搜索拖拽专属落点提示（"trash"=松开删除 / "cancel"=松开取消）；渲染处翻译 */
    hint?: "trash" | "cancel" | null;
  } | null>(null);
  const [nativeGhostInfo, setNativeGhostInfo] = useState<{
    sourcePaneId: number | null;
    paths: string[];
    op: "copy" | "move";
    dropDir: string | null;
    entries?: FileEntry[];
    hint?: "trash" | "cancel" | null;
  } | null>(null);
  const showNativeGhost = useCallback(
    (
      sourcePaneId: number | null,
      paths: readonly string[],
      op: "copy" | "move",
      x: number,
      y: number,
      dropDir: string | null,
      entries?: FileEntry[],
      hint?: "trash" | "cancel" | null,
    ) => {
      const key = `${sourcePaneId}|${paths.join("|")}|${op}|${dropDir ?? ""}|${hint ?? ""}`;
      const info = nativeGhostInfoRef.current;
      if (!info || info.key !== key) {
        const next = { key, sourcePaneId, paths: [...paths], op, dropDir, entries, hint: hint ?? null };
        nativeGhostInfoRef.current = next;
        setNativeGhostInfo({ sourcePaneId, paths: [...paths], op, dropDir, entries, hint: hint ?? null });
      }
      if (nativeGhostRef.current) {
        // fixed 浮层活在根 zoom 放大子树内：translate 写视口像素前 ÷ 根 zoom
        // 折回布局像素（不折算时拖影偏离鼠标,偏离量随光标距原点增大）
        const z = rootZoomFactor();
        nativeGhostRef.current.style.transform = `translate(${(x + 16) / z}px, ${(y + 20) / z}px)`;
        nativeGhostRef.current.style.opacity = "1";
      }
    },
    [],
  );
  const hideNativeGhost = useCallback(() => {
    if (nativeGhostInfoRef.current) {
      nativeGhostInfoRef.current = null;
      setNativeGhostInfo(null);
    }
    if (nativeGhostRef.current) nativeGhostRef.current.style.opacity = "0";
  }, []);
  /** 落点徽章更新：位置命令式直写（÷ 根 zoom 折算，同 nativeGhost 613 行注释），
   *  内容按 key 去重进 state——坐标逐事件变化不触发重渲染 */
  const updateDropBadge = useCallback(
    (next: { name: string; op: "copy" | "move" } | null, x?: number, y?: number) => {
      if (next && x !== undefined && y !== undefined) {
        dropBadgePosRef.current = { x, y };
        const el = dropBadgeRef.current;
        if (el) {
          const z = rootZoomFactor();
          el.style.left = `${(x + 16) / z}px`;
          el.style.top = `${(y + 20) / z}px`;
        }
        setDropBadge((prev) => (prev?.name === next.name && prev?.op === next.op ? prev : next));
      } else {
        dropBadgePosRef.current = null;
        setDropBadge(null);
      }
    },
    [],
  );
  // 徽章挂载初值：null→显示 的那次渲染在绘制前补写位置（事件里 ref 还没挂上），
  // 后续事件的位置走命令式直写，不再经过这里
  useLayoutEffect(() => {
    const el = dropBadgeRef.current;
    const pos = dropBadgePosRef.current;
    if (dropBadge && el && pos) {
      const z = rootZoomFactor();
      el.style.left = `${(pos.x + 16) / z}px`;
      el.style.top = `${(pos.y + 20) / z}px`;
    }
  }, [dropBadge]);
  /** 拖影内容按路径回查条目元数据（拖拽源窗格的条目表；tabsRef 取新帧） */
  const entriesOfPane = useCallback((paneId: number | null) => {
    if (paneId === null) return [];
    return (
      tabsRef.current
        .flatMap((tb) => Object.values(tb.panes))
        .find((pn) => pn.id === paneId)?.entries ?? []
    );
  }, []);
  /** v0.30 窗格交换拖拽会话（拖窗格头到另一窗格互换布局位置）：
   *  source=拖动中的窗格，target=悬停目标（驱动 SplitView 的高亮/徽标） */
  const [paneSwap, setPaneSwap] = useState<PaneSwapDrag | null>(null);
  /** 撤销 / 重做栈 */
  const [undoStack, setUndoStack] = useState<FileOp[]>([]);
  const [redoStack, setRedoStack] = useState<FileOp[]>([]);
  /** 搜索面板外部命令（快捷键 Ctrl+F / Ctrl+Shift+F） */
  const [searchCmd, setSearchCmd] = useState<{ tab: "name" | "content"; tick: number } | null>(
    null,
  );
  /** 地址栏聚焦信号（Ctrl+L / ⌘+L） */
  const [addressFocusTick, setAddressFocusTick] = useState(0);
  /** 属性栏显隐（Alt+Enter / ⌘+I） */
  const [showProperties, setShowProperties] = useState(true);
  /** v0.41 预览栏（右侧拉门）：启动一律关闭（不自动展开），会话内经标题栏按钮/空格开关；
   *  宽度持久化（rfm.preview），enabled 只活在本次运行 */
  const [previewPrefs, setPreviewPrefs] = useState<PreviewPrefs>(() => loadPreviewPrefs());
  /** v0.28 图文浏览模式（沉浸覆盖内容区） */
  const [browseOpen, setBrowseOpen] = useState(false);
  /** v0.67 图片查看器：true = 浏览清单只保留图片（大图标双击图片进入） */
  const [browseImagesOnly, setBrowseImagesOnly] = useState(false);
  const updatePreviewPrefs = useCallback((patch: Partial<PreviewPrefs>) => {
    setPreviewPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePreviewPrefs(next);
      return next;
    });
  }, []);
  /** v0.44.0 左侧导航栏收缩为图标栏（标题栏按钮 / 栏底按钮 / mod+e；跨重启保留） */
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => loadSidebarCollapsed());
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      saveSidebarCollapsed(!prev);
      return !prev;
    });
  }, []);
  /** v0.72 设置伪标签：settingsOpen = 设置标签存在标签栏；settingsActive = 当前显示设置视图 */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsActive, setSettingsActive] = useState(false);
  const settingsActiveRef = useRef(false);
  settingsActiveRef.current = settingsActive;
  /** v0.54 快捷键一览弹层（F1 / ⋮ 菜单；只读键位表，改键仍在设置） */
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  // v0.29.0 设置分区跳转：非 null 时打开设置并滚动到该分区（常用条「＋」入口）
  const [settingsJump, setSettingsJump] = useState<SettingsSectionId | null>(null);
  /** v0.72 打开/聚焦设置标签（jump 可选定位分区） */
  const openSettings = useCallback((jump?: SettingsSectionId | null) => {
    if (jump) setSettingsJump(jump);
    setSettingsOpen(true);
    setSettingsActive(true);
  }, []);
  /** v0.72 关闭设置标签（卸载设置视图，回到原文件标签） */
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSettingsActive(false);
    setSettingsJump(null);
  }, []);
  const openQuickToolsSettings = useCallback(() => {
    openSettings("quickTools");
  }, [openSettings]);
  /** 应用名 / 版本：Tauri 运行时识别（Windows 任务栏与应用内一致，均为 productName） */
  const [appName, setAppName] = useState("R-Dir");
  const [appVersion, setAppVersion] = useState("");
  /** v0.65 应用内更新进度（下载/安装阶段，完成后自动重启） */
  const [updateInstall, setUpdateInstall] = useState<
    ({ version: string } & UpdateProgress) | null
  >(null);
  /** v0.7 分享：创建弹窗（右键分享此目录） */
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareDir, setShareDir] = useState("");
  /** v0.7 分享：管理面板（状态栏按钮） */
  const [sharePanelOpen, setSharePanelOpen] = useState(false);
  /** share://changed 事件版本号，驱动面板刷新 */
  const [shareVer, setShareVer] = useState(0);
  /** 主题模式（浅色/深色/跟随系统；持久化到 localStorage "rfm.theme"，
   *  旧数据只有 "light"/"dark"，自动兼容；"system" 随系统深浅色实时切换） */
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const v = localStorage.getItem("rfm.theme");
      return v === "dark" || v === "light" || v === "system" ? v : "light";
    } catch {
      return "light";
    }
  });
  /** 生效深色（system 模式下随 matchMedia 实时变；界面/菜单继续消费 dark） */
  const [dark, setDark] = useState<boolean>(() =>
    themeMode === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : themeMode === "dark",
  );
  /** v0.39 主题包：已安装列表 + 当前选中 id（与颜色模式互斥，包优先） */
  const [themePacks, setThemePacks] = useState<ThemePack[] | null>(null);
  const [themeErrors, setThemeErrors] = useState<ThemeLoadError[]>([]);
  const [activeThemeId, setActiveThemeId] = useState<string | null>(() =>
    loadActiveThemePackId(),
  );
  const activeThemePack = useMemo(
    () => themePacks?.find((p) => p.id === activeThemeId) ?? null,
    [themePacks, activeThemeId],
  );
  /** v0.64 表格预览调色盘适配：classic = 固定调色板（默认）/ theme = 跟随调色盘（rfm.sheet-palette） */
  const [sheetPalette, setSheetPalette] = useState<SheetPalette>(() => loadSheetPalette());
  /**
   * v0.39 主题调色盘会话：非空 = 调色盘已打开，draft 实时压过当前主题；
   * studioExpanded=false 为"收回墙内"（草稿仍生效，只是面板滑出视口）
   */
  const [studio, setStudio] = useState<ThemeStudioSession | null>(null);
  const [studioExpanded, setStudioExpanded] = useState(true);
  /** 生效明暗：调色盘草稿 > 主题包 base > 颜色模式（界面图标 / 切换按钮跟随） */
  const effectiveDark = studio
    ? studio.draft.base === "dark"
    : activeThemePack
      ? activeThemePack.base === "dark"
      : dark;
  /** v0.38 界面语言（zh 默认 / en；持久化 localStorage "rfm.language"，切换即时生效无需重启） */
  const [language, setLanguage] = useState<Language>(() => loadLanguage());
  /** 快捷键配置版本号：自定义键位变更时 +1，触发菜单/设置重渲染 */
  const [keymapVer, setKeymapVer] = useState(0);
  /** v0.8 界面字体大小（13px=100%，作用于整个界面，根缩放） */
  const [uiFontSize, setUiFontSize] = useState<number>(() => loadUiFontSize());
  /** v0.8.1 字体族 */
  const [uiFontFamily, setUiFontFamily] = useState<string>(() => loadUiFontFamily());
  /** v0.37 远程打开临时目录（空串 = 后端默认 <系统临时目录>/r-dir-remote） */
  const [remoteTempDir, setRemoteTempDir] = useState<string>(() => loadRemoteTempDir());
  /** v0.44.0 生效的远程临时目录路径（侧边栏固定入口用；设置更改后跟随刷新） */
  const [remoteTempPath, setRemoteTempPath] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    remoteTempInfo()
      .then((i) => alive && setRemoteTempPath(i.path))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [remoteTempDir]);
  /** v0.8.5 开屏飞鸟：React mount 后短暂显示，800ms 后淡出 */
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashFading, setSplashFading] = useState(false);
  /** 退出询问：拦截窗口关闭，询问是否保存会话布局（v0.3.0） */
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  /** v0.60 Win+E 常驻：开启后关闭窗口隐藏到托盘而不是退出 */
  const residentModeRef = useRef(false);
  /** v0.20 命令面板（Ctrl+K / Ctrl+Shift+P） */
  const [paletteOpen, setPaletteOpen] = useState(false);
  // 界面字体：13px=100%，根元素 zoom 整体缩放（与窗口级 Ctrl+滚轮缩放相乘叠加）
  useEffect(() => {
    const z = uiFontZoom(uiFontSize);
    document.documentElement.style.zoom = String(z);
    // 供 portal（右键菜单）做 zoom 反向补偿，修正 Floating UI 定位偏移
    document.documentElement.style.setProperty("--rdir-zoom", String(z));
    document.documentElement.style.fontFamily = uiFontFamilyStack(uiFontFamily);
  }, [uiFontSize, uiFontFamily]);
  // v0.8.5 开屏飞鸟：mount 后 600ms 开始淡出，1000ms 后完全卸载
  useEffect(() => {
    const t1 = setTimeout(() => setSplashFading(true), 600);
    const t2 = setTimeout(() => setSplashVisible(false), 1100);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);
  /** 最新 tabs/activeId（退出保存用，避免闭包过期） */
  const tabsRef = useRef<TabState[]>([]);
  tabsRef.current = tabs;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  // ==================== 任务面板（v0.54：多任务进度卡片，取代状态栏单槽传输指示） ====================
  const [tasks, setTasks] = useState<TaskPanelTask[]>([]);
  /** 传输进行中标记（ref 供同步比对管线同步读取）：传输期间挂起实时比对，
   *  结束后由 syncKick 统一补一轮，避免上传/下载过程中面板反复闪「比对中…」 */
  const tasksRef = useRef<TaskPanelTask[]>([]);
  tasksRef.current = tasks;
  const transferActiveRef = useRef(false);
  transferActiveRef.current = tasks.some((x) => !x.done);
  /** 粘贴进行中 + 本轮是否收到过传输进度帧（v0.65）：有进度任务行时成功反馈由
   *  TaskPanel 的绿色成功态承担，不再另弹「已粘贴」气泡；瞬时/无进度帧路径保留气泡兜底 */
  const pasteActiveRef = useRef(false);
  const pasteProgressSeenRef = useRef(false);
  /** 解压成功统一反馈（v0.65）：最近一条成功结束的 extract 任务行 id/时刻；
   *  pendingExtractDetailRef 暂存等待 done 帧到达的详情文案（事件与命令返回时序兜底） */
  const lastExtractDoneRef = useRef<{ id: string; at: number } | null>(null);
  const pendingExtractDetailRef = useRef<string | null>(null);
  /** 解压成功：把结果详情挂到对应 extract 任务行（绿色成功态 + 详情），不再另弹气泡；
   *  若没有进度帧/任务行（测试桩或异常路径），等当前宏任务后回退到左下角气泡 */
  const showExtractSuccess = useCallback(
    (detail: string) => {
      const patch = (targetId?: string) => {
        setTasks((ts) => {
          let i = targetId ? ts.findIndex((x) => x.id === targetId) : -1;
          if (i < 0) {
            for (let j = ts.length - 1; j >= 0; j--) {
              const x = ts[j];
              if (x.phase === "extract" && x.done && x.doneKind === "done" && !x.detail) {
                i = j;
                break;
              }
            }
          }
          if (i < 0) return ts;
          const next = ts.slice();
          next[i] = { ...next[i], detail };
          return next;
        });
      };

      const recent = lastExtractDoneRef.current;
      if (recent && Date.now() - recent.at < 2500) {
        patch(recent.id);
        return;
      }
      pendingExtractDetailRef.current = detail;
      patch();
      window.setTimeout(() => {
        if (pendingExtractDetailRef.current !== detail) return; // done 帧已到达并消费详情
        const done = lastExtractDoneRef.current;
        if (done && Date.now() - done.at < 500) {
          pendingExtractDetailRef.current = null;
          patch(done.id);
          return;
        }
        pendingExtractDetailRef.current = null;
        flashClipboardTip(detail, 2400);
      }, 0);
    },
    [flashClipboardTip],
  );
  const [syncKick, setSyncKick] = useState(0);
  /** 发起传输时登记的源/目标展示名队列：任务 id 只随事件帧下发（copy_entries 等
   *  命令返回的是结果清单，不含 id），故按「phase 相同的最早一条」FIFO 配对 */
  const pendingTaskMetaRef = useRef<
    { phase: TransferProgress["phase"]; src: string; dest: string }[]
  >([]);
  /** 各传输发起点在 invoke 前调用：登记面板行的「复制 X 到 Y」展示名 */
  const registerTaskMeta = useCallback(
    (phase: TransferProgress["phase"], src: string, dest: string) => {
      pendingTaskMetaRef.current.push({ phase, src, dest });
    },
    [],
  );
  /** 按任务 id 预登记展示名（并发上传：首帧到达前精确绑定，不依赖 FIFO 配对） */
  const taskMetaByIdRef = useRef<
    Map<string, { phase: TransferProgress["phase"]; src: string; dest: string }>
  >(new Map());
  const registerTaskMetaForId = useCallback(
    (id: string, phase: TransferProgress["phase"], src: string, dest: string) => {
      taskMetaByIdRef.current.set(id, { phase, src, dest });
    },
    [],
  );

  
  // v0.7 分享事件：创建/到期/停止 → 刷新管理面板
  useEffect(() => {
    let un: (() => void) | undefined;
    void listen("share://changed", () => {
      setShareVer((v) => v + 1);
    }).then((u) => {
      un = u;
    });
    return () => un?.();
  }, []);

  // v0.46 系统打开转发（open://paths）：二次实例 argv（Explorer 右键「用 R-Dir 打开」）与
  // macOS Finder 打开（odoc）。handler 经 ref 取最新实现，避免监听器随 newTab 闭包频繁重挂；
  // 冷启动路径在首启 effect 里经 launch_paths_take 拉取（拉取在监听注册之后，双通道不重复）
  const openOsHandlerRef = useRef<(entries: { path: string; is_dir: boolean }[]) => void>(() => {});
  useEffect(() => {
    let disposed = false;
    let un: (() => void) | undefined;
    void listen<{ path: string; is_dir: boolean }[]>("open://paths", (e) => {
      if (disposed || !e.payload?.length) return;
      openOsHandlerRef.current(e.payload);
    }).then((u) => {
      if (disposed) u();
      else un = u;
    });
    return () => {
      disposed = true;
      un?.();
    };
  }, []);

  // v0.27 磁盘/卷热插拔：后端监视 /Volumes，挂载/卸载/推出后推送最新列表，
  // 侧边栏即时刷新，无需重启（此前仅在启动时读取一次）。
  useEffect(() => {
    let disposed = false;
    let un: (() => void) | undefined;
    void listen<VolumeInfo[]>("volumes://changed", (e) => {
      if (!disposed) setVolumes(e.payload);
    }).then((u) => {
      if (disposed) u();
      else un = u;
    });
    // v0.50.2 卷用量条保鲜：volumes://changed 只在卷集合变化时推送（watcher
    // 签名刻意不含用量，否则 2s 轮询会不停推事件），用量变化由前端定期拉取；
    // getVolumes 仅做驱动器映射表 + 本地盘统计查询，30s 一次开销可忽略。
    const timer = window.setInterval(() => {
      void getVolumes()
        .then((vols) => {
          if (!disposed) setVolumes(vols);
        })
        .catch(() => {});
    }, 30_000);
    return () => {
      disposed = true;
      un?.();
      window.clearInterval(timer);
    };
  }, []);

  // v0.26.1 打开目录内容监视：把所有标签里本地窗格的当前目录全量上报后端（fs_watch_set），
  // 后台轮询发现「程序外新增/删除/改名」即推送 fs://changed，这里把对应窗格 refreshKey +1
  // 触发重读。对 keep-alive 的非活动标签同样生效（激活时按 key 失配自动重读），修掉
  // 「外部改了文件、已打开窗体不刷新 / 切回旧标签还显示旧列表」。sftp/http/tags 非本地后端不监视。
  // 上报键取集合的稳定字符串：选中/排序等 tabs 更新不改变集合时不重发 IPC。
  const watchDirsKey = useMemo(() => {
    const set = new Set<string>();
    for (const t of tabs)
      for (const p of Object.values(t.panes))
        if (backendKind(p.path) === "local") set.add(p.path);
    return [...set].sort().join("\u{1}");
  }, [tabs]);
  useEffect(() => {
    void fsWatchSet(watchDirsKey ? watchDirsKey.split("\u{1}") : []);
  }, [watchDirsKey]);
  useEffect(() => {
    let disposed = false;
    let un: (() => void) | undefined;
    void listen<string[]>("fs://changed", (e) => {
      if (disposed || !e.payload?.length) return;
      // 应用自己刚落盘过的目录跳过：watcher 轮询分不清内外改动，应用的新建/改名/
      // 删除/粘贴已各自刷新过窗格，再刷一轮只会让「正在加载…」横条白闪第二次
      const dirs = new Set(e.payload.filter((d) => !isSelfMutatedDir(d)));
      if (dirs.size === 0) return;
      setTabs((ts) =>
        ts.map((t) => {
          let hit = false;
          const panes = Object.fromEntries(
            Object.entries(t.panes).map(([id, pane]) => {
              if (!dirs.has(pane.path)) return [id, pane];
              hit = true;
              return [id, { ...pane, refreshKey: pane.refreshKey + 1 }];
            }),
          );
          return hit ? { ...t, panes } : t;
        }),
      );
    }).then((u) => {
      if (disposed) u();
      else un = u;
    });
    return () => {
      disposed = true;
      un?.();
    };
  }, []);

useEffect(() => {
    let disposed = false;
    /** 每任务字节累积器：fileDone 回绕 → 补记上一文件满额，再累计新文件进度 */
    const acc = new Map<
      string,
      { base: number; lastFileDone: number; lastFileTotal: number; lastTs: number; speed: number }
    >();
    /** id → 已配对的展示元数据（首个帧到达时从登记队列取用） */
    const metaByKey = new Map<string, TaskPanelTask["meta"]>();
    const doneTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const un = listen<TransferProgress>("transfer-progress", (e) => {
      if (disposed) return;
      const p = e.payload;
      // 本轮粘贴收到过传输进度帧：完成后走任务面板成功态，不再另弹「已粘贴」气泡
      if (
        pasteActiveRef.current &&
        (p.phase === "copy" || p.phase === "move" || p.phase === "upload" || p.phase === "download")
      ) {
        pasteProgressSeenRef.current = true;
      }
      // v0.54.1 兜底：后端已全量补收尾帧 id，此处仍对无 id 帧按 phase 配对唯一运行中
      // 任务（遗漏处防卡转圈）；多个同 phase 运行中时不猜，落匿名槽位
      let frameId = p.id;
      if (!frameId) {
        const running = tasksRef.current.filter((x) => !x.done && x.phase === p.phase);
        if (running.length === 1) frameId = running[0].id;
      }
      const key = frameId ?? `anon:${p.phase}`;
      let a = acc.get(key);
      if (!a) {
        a = { base: 0, lastFileDone: 0, lastFileTotal: 0, lastTs: 0, speed: 0 };
        acc.set(key, a);
      }
      if (p.fileDone < a.lastFileDone) {
        a.base += a.lastFileTotal;
        a.lastFileDone = 0;
      }
      const delta = Math.max(0, p.fileDone - a.lastFileDone);
      a.lastFileDone = p.fileDone;
      a.lastFileTotal = p.fileTotal;
      const now = Date.now();
      if (a.lastTs > 0 && now > a.lastTs) {
        // 速度 EMA：后端帧 100ms 节流，平滑抖动即可，不追求精确
        const inst = delta / ((now - a.lastTs) / 1000);
        a.speed = a.speed > 0 ? a.speed * 0.7 + inst * 0.3 : inst;
      }
      a.lastTs = now;
      // 元数据配对：显式 id 登记优先（并发上传）；其余取同 phase 最早一条（FIFO）
      if (!metaByKey.has(key)) {
        const explicit = taskMetaByIdRef.current.get(key);
        if (explicit) {
          taskMetaByIdRef.current.delete(key);
          metaByKey.set(key, { src: explicit.src, dest: explicit.dest });
        } else {
          const q = pendingTaskMetaRef.current;
          const idx = q.findIndex((m) => m.phase === p.phase);
          const taken = idx >= 0 ? q.splice(idx, 1)[0] : q.shift();
          metaByKey.set(key, taken ? { src: taken.src, dest: taken.dest } : null);
        }
      }
      const fileFrac = p.fileTotal > 0 ? Math.min(1, p.fileDone / p.fileTotal) : 0;
      const pct = p.done
        ? 100
        : p.totalFiles > 0
          ? Math.min(100, Math.round(((p.doneFiles + fileFrac) / p.totalFiles) * 100))
          : fileFrac > 0
            ? Math.round(fileFrac * 100)
            : null;
      const doneKind: TaskPanelTask["doneKind"] = !p.done
        ? null
        : p.label === "已取消"
          ? "cancelled"
          : p.label === "传输失败"
            ? "failed"
            : "done";
      // 解压成功帧：登记任务行供 showExtractSuccess 挂详情；若详情已先暂存则直接消费
      let extractDetail: string | undefined;
      if (p.phase === "extract" && doneKind === "done") {
        lastExtractDoneRef.current = { id: key, at: Date.now() };
        if (pendingExtractDetailRef.current) {
          extractDetail = pendingExtractDetailRef.current;
          pendingExtractDetailRef.current = null;
        }
      }
      setTasks((ts) => {
        const entry: TaskPanelTask = {
          id: key,
          phase: p.phase,
          label: p.label,
          doneFiles: p.doneFiles,
          totalFiles: p.totalFiles,
          bytes: a.base + Math.max(0, p.fileDone),
          totalBytes: a.base + (p.fileTotal > 0 ? p.fileTotal : 0),
          speed: a.speed,
          pct,
          done: p.done,
          doneKind,
          meta: metaByKey.get(key) ?? null,
          detail: extractDetail,
        };
        const i = ts.findIndex((x) => x.id === key);
        if (i >= 0) {
          const next = ts.slice();
          next[i] = entry;
          return next;
        }
        return [...ts, entry];
      });
      // 结束态行延时自动清除：完成 2s（v0.65 延长一点让绿色成功态可读），失败/已取消停留 4s；
      // 匿名槽位（无 id）一并复位，让下一个同类任务重新配对元数据
      if (p.done && !doneTimers.has(key)) {
        const ms = doneKind === "done" ? 2000 : 4000;
        doneTimers.set(
          key,
          setTimeout(() => {
            doneTimers.delete(key);
            acc.delete(key);
            metaByKey.delete(key);
            taskMetaByIdRef.current.delete(key);
            if (lastExtractDoneRef.current?.id === key) lastExtractDoneRef.current = null;
            setTasks((ts) => ts.filter((x) => x.id !== key));
            // 传输期间被挂起的同步比对在最后一行清除时统一补一轮（比对管线见 syncKick 依赖）
            if (!tasksRef.current.some((x) => x.id !== key && !x.done)) {
              setSyncKick((k) => k + 1);
            }
          }, ms),
        );
      }
    });
    return () => {
      disposed = true;
      doneTimers.forEach((timer) => clearTimeout(timer));
      un.then((f) => f());
    };
  }, []);

  /** Git 流式输出：git-output 事件按 id 追加到任务行（120ms 批量冲刷防渲染风暴） */
  useEffect(() => {
    let disposed = false;
    const buf = new Map<string, string[]>();
    let timer: number | null = null;
    const flush = () => {
      timer = null;
      const pending = [...buf.entries()];
      buf.clear();
      if (pending.length === 0) return;
      setGitTasks((ts) =>
        ts.map((x) => {
          const add = pending.find(([id]) => id === x.id)?.[1];
          return add ? { ...x, lines: [...x.lines, ...add] } : x;
        }),
      );
    };
    const un = listen<{ id: string; line: string }>("git-output", (e) => {
      if (disposed) return;
      const arr = buf.get(e.payload.id) ?? [];
      arr.push(e.payload.line);
      buf.set(e.payload.id, arr);
      if (timer === null) timer = window.setTimeout(flush, 120);
    });
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      un.then((f) => f());
    };
  }, []);

  /** 解析 sftp://user@host:port 的 authority */

  const activeTab = tabs.find((t) => t.id === activeId) ?? null;
  const activePane = activeTab?.panes[activeTab.activePane] ?? null;

  // ---- v0.28 预览栏 / 图文浏览模式：内容跟随焦点窗格的选中项 ----
  /** 预览目标 = 焦点窗格主选中对应的条目（目录/列表刷新窗口期缺失 → 占位提示）。
   *  v0.52 树形列表：嵌套子目录内的选中项不在 pane.entries（children 由树组件
   *  本地持有）→ stat_entry 异步取真实元数据（超大门槛/预览类型判定都要真值），
   *  目录仍不给预览；预览栏关闭期间不发 stat（IO 约束）。 */
  const [treePreviewEntry, setTreePreviewEntry] = useState<FileEntry | null>(null);
  const selPreviewPath = activePane?.selection[0] ?? null;
  const selInEntries = !!selPreviewPath && !!activePane?.entries.some((x) => x.path === selPreviewPath);
  const previewEntry: FileEntry | null = useMemo(() => {
    if (!selPreviewPath || !selInEntries) return null;
    const e = activePane?.entries.find((x) => x.path === selPreviewPath);
    return e && !e.is_dir ? e : null;
  }, [selPreviewPath, selInEntries, activePane?.entries]);
  useEffect(() => {
    if (!previewPrefs.enabled || !selPreviewPath || selInEntries) {
      setTreePreviewEntry(null);
      return;
    }
    let disposed = false;
    void statEntry(selPreviewPath)
      .then((e) => {
        if (disposed) return;
        setTreePreviewEntry(e && !e.is_dir ? e : null);
      })
      .catch(() => {
        if (!disposed) setTreePreviewEntry(null);
      });
    return () => {
      disposed = true;
    };
  }, [previewPrefs.enabled, selPreviewPath, selInEntries]);
  /** v0.63 预览目标（侧边/居中两态共用）；JSON/YAML/TOML 可进入全屏浮层。
   *  全屏态是会话级、不持久化；预览收起/换类型/切换展示模式/进浏览模式即复位。 */
  const previewTarget = selInEntries ? previewEntry : treePreviewEntry;
  const previewTargetKind = previewTarget ? previewKindOf(previewTarget) : null;
  const structuredPreview =
    previewTargetKind === "json" || previewTargetKind === "yaml" || previewTargetKind === "toml";
  const [structuredFullscreen, setStructuredFullscreen] = useState(false);
  useEffect(() => {
    if (
      !previewPrefs.enabled ||
      !previewPrefs.expanded ||
      !structuredPreview ||
      browseOpen
    ) {
      setStructuredFullscreen(false);
    }
  }, [previewPrefs.enabled, previewPrefs.expanded, structuredPreview, browseOpen, previewPrefs.displayMode]);
  /** 浏览模式清单 = 可预览类型 + 未知类型懒嗅探命中的图片（v0.42，排序与列表同序）。
   *  嗅探仅在预览栏开启或浏览模式打开时进行（IO 约束），结果会话缓存。 */
  const browseList = useSniffPreviewList(
    activePane?.entries ?? [],
    activePane?.sortKey ?? "name",
    activePane?.sortDir ?? "asc",
    showHidden,
    previewPrefs.enabled || browseOpen,
  );
  /** v0.67 图片查看器清单：只看图片（扩展名图片 + 已嗅探命中的无扩展名图片） */
  const imageBrowseList = useMemo(
    () => (browseImagesOnly ? browseList.filter(isImageEntry) : browseList),
    [browseList, browseImagesOnly],
  );

  /** 搜索面板冻结的窗格（被关闭时回落到活动窗格） */
  const searchPane = (() => {
    if (searchPaneId === null) return activePane;
    for (const t of tabs) {
      const p = t.panes[searchPaneId];
      if (p) return p;
    }
    return activePane;
  })();
  const bootRef = useRef(false);
  const noticeTimer = useRef<number | null>(null);
  /** 内容搜索结果定位/粘贴后定位：目录加载完成后选中这些条目 */
  const pendingSelectRef = useRef<string[] | null>(null);
  /** 已关闭标签页（恢复用） */
  // 「恢复关闭的标签」栈：记录整个 TabState（含各窗格 entries 数组），不设上限会
  // 随反复开关大目录单调增长，重启前不释放 → FIFO 保留最近 20 条。
  const closedTabsRef = useRef<{ tab: TabState; index: number }[]>([]);

  /** 展示统一过 terr：码化错误串（CODE|详情）→ 当前语言文案；zh 剥码留详情，与码化前一致 */
  const showError = useCallback((raw: string) => {
    const msg = terr(raw);
    setNotice(msg);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
  }, []);

  /** 传输类失败（粘贴 / 拖拽 / 覆盖）：窗口中央红色浮层 + 状态栏留底。
   *  取消不是错误，只在状态栏轻提示。 */
  const showTransferError = useCallback(
    (e: unknown, paths?: string[]) => {
      const msg = String(e);
      // 按码判定取消（i18n-error-codes：Rust 取消路径统一产出 CANCELLED）
      if (isCancelledError(msg)) {
        showError(t("已取消"));
        return;
      }
      // 占用类失败（feat/file-lock IN_USE 码）：弹占用详情（列占用进程/可结束），状态栏留底
      if (paths && paths.length > 0 && isInUseError(msg)) {
        setLockInfo({ paths });
        showError(msg);
        return;
      }
      const translated = terr(msg);
      flashErrorTip(translated);
      showError(msg);
    },
    [t, flashErrorTip, showError],
  );

  /** 并发上传失败汇总：单条沿用原错误（保留取消/占用等判定）；多条合并列出文件名 */
  const reportSftpUploadFailures = useCallback(
    (failures: { src: string; reason: unknown }[]) => {
      if (failures.length === 0) return;
      if (failures.length === 1) {
        showTransferError(failures[0].reason, failures.map((f) => f.src));
        return;
      }
      const msg = failures
        .map((f) => `${basename(f.src)}：${terr(String(f.reason))}`)
        .join("；");
      showTransferError(t("上传失败：{msg}", { msg }), failures.map((f) => f.src));
    },
    [showTransferError, t],
  );

  /** v0.17 打开差异比对：需活动标签正好两个本地窗格（各指向一个目录）。
   *  目前仅支持本地 ↔ 本地；SFTP/HTTP 窗格不参与（故本地 ↔ SFTP 无法比对）。 */
  const openDiff = useCallback(() => {
    if (!activeTab) return;
    const local = collectPaneIds(activeTab.root)
      .map((id) => activeTab.panes[id])
      .filter(
        (p): p is NonNullable<typeof p> =>
          !!p && !p.path.startsWith("sftp://") && !p.path.startsWith("http") && !p.tagId,
      );
    if (local.length !== 2) {
      showError(t("差异比对需要正好两个本地窗格（暂不支持本地 ↔ SFTP/HTTP 比对）"));
      return;
    }
    setDiffTarget({
      tabId: activeTab.id,
      left: local[0].path,
      right: local[1].path,
      leftPane: local[0].id,
      rightPane: local[1].id,
    });
  }, [activeTab, showError]);

  // 应用名 / 版本识别（getName = productName，Windows 任务栏与包元数据同源）
  useEffect(() => {
    void getName()
      .then(setAppName)
      .catch(() => {});
    void getVersion()
      .then(setAppVersion)
      .catch(() =>
        // web 模式没有 Tauri 的 getVersion：退回构建期注入的版本，页脚/关于不显示「v—」
        setAppVersion(typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""),
      );
  }, []);

  /** 打开 GitHub 仓库 */
  const openRepo = useCallback(() => {
    void apiOpenExternal(REPO_URL).catch((e) => showError(t("打开仓库失败：{msg}", { msg: String(e) })));
  }, [showError]);

  /** 打开使用指南站点 */
  const openDocs = useCallback(() => {
    void apiOpenExternal(DOCS_URL).catch((e) => showError(t("打开使用指南失败：{msg}", { msg: String(e) })));
  }, [showError]);

  /** v0.72 打开完整 CHANGELOG.md（更新日志「在 GitHub 查看」） */
  const openChangelog = useCallback(() => {
    void apiOpenExternal(CHANGELOG_PAGE_URL).catch((e) =>
      showError(t("打开更新日志失败：{msg}", { msg: String(e) })),
    );
  }, [showError, t]);

  /** v0.65 应用内更新：下载/验签/安装并重启（插件完成，失败回到可重试状态） */
  const installUpdate = useCallback(
    async (info: AvailableUpdate) => {
      if (!info.handle) return;
      setUpdateInstall({
        version: info.version,
        phase: "downloading",
        downloaded: 0,
        total: null,
      });
      try {
        await downloadAndInstallUpdate(info.handle, (p) =>
          setUpdateInstall({ version: info.version, ...p }),
        );
        // 成功路径：Windows 由 NSIS 安装器接管并退出；macOS 由 relaunch 重启
      } catch (e) {
        setUpdateInstall(null);
        showError(t("更新失败：{msg}", { msg: String(e) }));
      }
    },
    [showError, t],
  );

  /**
   * 检查更新：桌面端走 Tauri updater（latest.json + 验签），Web/回退走 GitHub API。
   * silent=true 用于启动后台静默检查（仅在有新版时提示，不弹对话框）。
   * v0.34 弹窗统一应用内风格：发现新版走 appConfirm 卡片，已是最新走中央轻提示
   * （此前 plugin-dialog 的系统消息框是经典样式，与应用内自绘弹窗割裂）。
   */
  const checkUpdate = useCallback(
    async (silent = false) => {
      const current = appVersion || "0.0.0";
      try {
        const info = await checkAppUpdate(current);
        if (!info) {
          if (!silent) flashClipboardTip(t("当前已是最新版本 v{ver}", { ver: current }), 2000);
          return;
        }
        if (silent) {
          showError(t("发现新版本 v{ver}（帮助 → 检查更新）", { ver: info.version }));
          return;
        }
        if (!info.handle) {
          const reason =
            info.manualReason === "portable"
              ? t("当前为绿色版（便携模式），请前往下载页下载新版压缩包并手动替换。")
              : t("当前平台无法自动安装更新，是否前往下载页获取新版本？");
          const go = await appConfirm({
            title: t("发现新版本 v{ver}", { ver: info.version }),
            message: t("当前版本 v{cur}。{reason}", { cur: current, reason }),
            confirmLabel: t("前往下载"),
            cancelLabel: t("以后再说"),
          });
          if (go) void apiOpenExternal(info.url);
          return;
        }
        const choice = await appConfirmChoice({
          title: t("发现新版本 v{ver}", { ver: info.version }),
          message: t(
            "当前版本 v{cur}。是否立即从 GitHub 下载并安装 v{ver}？安装完成后应用将自动重启。",
            { cur: current, ver: info.version },
          ),
          confirmLabel: t("立即更新"),
          altLabel: t("前往下载页"),
          cancelLabel: t("以后再说"),
        });
        if (choice === "confirm") void installUpdate(info);
        else if (choice === "alt") void apiOpenExternal(info.url);
      } catch (e) {
        if (!silent) showError(t("检查更新失败：{msg}", { msg: String(e) }));
      }
    },
    [t, appVersion, showError, appConfirmChoice, appConfirm, flashClipboardTip, installUpdate],
  );

  // 启动后静默检查一次更新（3s 延迟，避免与首屏加载抢网络）
  useEffect(() => {
    if (!appVersion) return;
    const t = window.setTimeout(() => void checkUpdate(true), 3000);
    return () => window.clearTimeout(t);
  }, [appVersion, checkUpdate]);

  const patchPane = useCallback((paneId: number, patch: Partial<PaneState>) => {
    setTabs((ts) =>
      ts.map((t) => {
        if (!(paneId in t.panes)) return t;
        const cur = t.panes[paneId];
        const next: PaneState = { ...cur, ...patch };
        // v0.66 Git 视图态与 path 绑定：补丁换了路径却没显式带 gitView（搜索结果跳转、
        // 面包屑、改名后路径修正等）= 离开 Git 视图。要留在视图里必须同时给 gitView。
        if (patch.path !== undefined && patch.path !== cur.path && patch.gitView === undefined) {
          next.gitView = undefined;
        }
        const panes = { ...t.panes, [paneId]: next };
        const title = t.activePane === paneId ? panes[paneId].title : t.title;
        return { ...t, panes, title };
      }),
    );
  }, []);

  // ── v0.4 打开方式 / 终端 ──
  const [openers, setOpeners] = useState<OpenerItem[]>([]);
  const [shells, setShells] = useState<ShellItem[]>([]);
  /** v0.5 插件注册表 */
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const refreshOpeners = useCallback(() => {
    void apiListOpeners()
      .then(setOpeners)
      .catch((e) => showError(t("检测打开方式失败：{msg}", { msg: String(e) })));
  }, [showError]);
  const refreshShells = useCallback(() => {
    void apiListShells()
      .then(setShells)
      .catch((e) => showError(t("检测终端失败：{msg}", { msg: String(e) })));
  }, [showError]);
  // v0.29.0 右键「用 VSCode 打开」/「Git 打开」：探测结果（与终端同批首帧空闲后加载）
  const [vscodeOk, setVscodeOk] = useState(false);
  const [gitTools, setGitTools] = useState<GitToolItem[]>([]);
  // v0.63 右键「以管理员身份运行」：R-Dir 自身是否已提权（仅 Windows 可能为 true）
  const [elevated, setElevated] = useState(false);
  useEffect(() => {
    void apiIsAppElevated()
      .then(setElevated)
      .catch(() => setElevated(false));
  }, []);
  const refreshGitTools = useCallback(() => {
    void apiVscodeDetected()
      .then(setVscodeOk)
      .catch(() => setVscodeOk(false));
    void apiListGitTools()
      .then(setGitTools)
      .catch(() => setGitTools([]));
  }, []);
  // Git 集成（内置插件 "git"）：活动窗格目录的分支简报 → 状态栏芯片。
  // 跟随目录加载/刷新（refreshKey bump 必重取，脏数/领先落后随之更新）；
  // 非仓库 / 远端路径 / 插件停用 → null（芯片隐藏）。
  const [gitBrief, setGitBrief] = useState<GitBrief | null>(null);
  const pluginGit = plugins?.find((p) => p.id === "git")?.enabled ?? true;
  const activePanePath = activePane?.path ?? null;
  const activePaneRefreshKey = activePane?.refreshKey ?? 0;
  useEffect(() => {
    if (!pluginGit || !activePanePath || isSftpPath(activePanePath) || isNfsPath(activePanePath) || isHttpPath(activePanePath)) {
      setGitBrief(null);
      return;
    }
    let alive = true;
    gitStatusBrief(activePanePath)
      .then((b) => {
        if (alive) setGitBrief(b);
      })
      .catch(() => {
        if (alive) setGitBrief(null);
      });
    return () => {
      alive = false;
    };
  }, [pluginGit, activePanePath, activePaneRefreshKey]);
  // v0.54 Git 面板请求对象（动作置值、关闭置 null——与 propertiesEntries 同款模式）
  const [gitLogReq, setGitLogReq] = useState<GitLogRequest | null>(null);
  // v0.66 Git 视图（git:// 窗格）：新建分支对话框开合（打开期间暂停全局快捷键）
  const [gitBranchDialogOpen, setGitBranchDialogOpen] = useState(false);
  const [gitPickReq, setGitPickReq] = useState<
    | { mode: "repo"; dir: string }
    | { mode: "file"; dir: string; file: string }
    | null
  >(null);
  // 压缩包查看插件（内置 "archive"）：zip 双击/右键 → 浏览窗口（大）/ 预览栏内嵌（小）
  const pluginArchive = plugins?.find((p) => p.id === "archive")?.enabled ?? true;
  const [zipBrowseReq, setZipBrowseReq] = useState<ZipBrowseRequest | null>(null);
  /** v0.54.1 任务面板高度：左下角气泡在其上方自适应堆叠（面板行数/折叠变化实时跟随） */
  const [taskPanelH, setTaskPanelH] = useState(0);
  /** Git 命令任务（pull/push 流式：窗口启动即开、输出随 git-output 事件逐行流入，
   *  最小化到左下角任务行可随时重开；完成的行 6s 后自动清除——窗口开着时顺延到关闭） */
  const [gitTasks, setGitTasks] = useState<GitTaskState[]>([]);
  const [gitOutputId, setGitOutputId] = useState<string | null>(null);
  const gitOutputIdRef = useRef<string | null>(null);
  gitOutputIdRef.current = gitOutputId;
  /** 启动一条 Git 命令任务：面板行 + 输出窗口立即出现，完成/失败落终态 */
  const runGitTask = useCallback(
    (title: string, dir: string, run: (id: string) => Promise<string>) => {
      const id = `git-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
      setGitTasks((ts) => [...ts, { id, title, dir, lines: [], done: false, failed: false }]);
      setGitOutputId(id);
      const settle = (failed: boolean, summary?: string, errText?: string) => {
        setGitTasks((ts) =>
          ts.map((x) =>
            x.id === id
              ? {
                  ...x,
                  done: true,
                  failed,
                  lines: failed
                    ? [...x.lines, errText ?? ""]
                    : summary
                      ? summary.split("\n")
                      : x.lines,
                }
              : x,
          ),
        );
        // 完成行 6s 后自动清除；窗口开着时顺延到关闭（见 closeGitOutput）
        window.setTimeout(() => {
          setGitTasks((ts) => ts.filter((x) => !(x.id === id && gitOutputIdRef.current !== id)));
        }, 6000);
      };
      run(id)
        .then((summary) => settle(false, summary))
        .catch((e) => {
          const raw = String(e);
          const msg = raw.includes("|") ? raw.split("|").slice(1).join("|") : raw;
          settle(true, undefined, msg);
        });
    },
    [],
  );
  /** 关闭输出窗口：已完成任务随后清除（用户已审阅），未完成的继续保留到完成 */
  const closeGitOutput = useCallback(() => {
    setGitOutputId(null);
    window.setTimeout(() => {
      setGitTasks((ts) => ts.filter((x) => !x.done));
    }, 300);
  }, []);
  /** v0.66 安静版 Git 网络任务（Git 视图的 Fetch / Pull / Push）：任务面板落一行、输出
   *  照常流入，**失败才**弹输出窗口（成功由视图给轻提示，不打断）；返回完整输出文本。 */
  const runGitTaskQuiet = useCallback(
    (title: string, dir: string, run: (id: string) => Promise<string>) =>
      new Promise<string>((resolve, reject) => {
        const id = `git-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
        setGitTasks((ts) => [...ts, { id, title, dir, lines: [], done: false, failed: false }]);
        const settle = (failed: boolean, summary?: string, errText?: string) => {
          setGitTasks((ts) =>
            ts.map((x) =>
              x.id === id
                ? {
                    ...x,
                    done: true,
                    failed,
                    lines: failed
                      ? [...x.lines, errText ?? ""]
                      : summary
                        ? summary.split("\n")
                        : x.lines,
                  }
                : x,
            ),
          );
          window.setTimeout(() => {
            setGitTasks((ts) => ts.filter((x) => !(x.id === id && gitOutputIdRef.current !== id)));
          }, 6000);
        };
        run(id)
          .then((summary) => {
            settle(false, summary);
            resolve(summary);
          })
          .catch((e) => {
            const raw = String(e);
            const msg = raw.includes("|") ? raw.split("|").slice(1).join("|") : raw;
            settle(true, undefined, msg);
            setGitOutputId(id);
            reject(e);
          });
      }),
    [],
  );

  /** git 写操作后刷新相关窗格：checkout/pull/push/恢复 HEAD/提交 共用。
   *  作用于整个工作树：刷新「同一目录 / 其祖先（如仓库根窗格） / 其子目录」的窗格
   *  （refreshKey bump 顺带重取分支简报）。不做物理路径规范化——
   *  macOS /tmp→/private/tmp 等符号链接会让 rev-parse 的根与窗格逻辑路径
   *  对不上；祖先/后代关系在逻辑路径上就成立，其余位置由 fs_watch 兜底。 */
  const refreshGitRelatedPanes = useCallback(
    (dir: string) => {
      const norm = (p: string) => p.replace(/\/+$/, "");
      const d = norm(dir);
      setTabs((ts) =>
        ts.map((tab) => {
          let changed = false;
          const panes = { ...tab.panes };
          for (const [id, pane] of Object.entries(panes)) {
            const pp = norm(pane.path);
            const related =
              pp === d || pp.startsWith(`${d}/`) || d.startsWith(`${pp}/`);
            if (related) {
              panes[Number(id)] = { ...pane, refreshKey: pane.refreshKey + 1 };
              changed = true;
            }
          }
          return changed ? { ...tab, panes } : tab;
        }),
      );
    },
    [setTabs],
  );

  /** 切换分支（右键「Git」组）：脏工作树先确认（改动会尝试带入目标分支，
   *  冲突由 git 自身安全中止），成功后刷新浏览该目录的窗格 + 中央轻提示。 */
  const handleGitCheckout = useCallback(
    async (dir: string, branch: string) => {
      try {
        const brief = await gitStatusBrief(dir).catch(() => null);
        if (brief && brief.dirty > 0) {
          const ok = await appConfirm({
            title: t("切换分支"),
            message: t(
              "当前目录有 {n} 处未提交修改。切换分支会尝试将其带入「{branch}」；如有冲突将安全中止。",
              { n: brief.dirty, branch },
            ),
            confirmLabel: t("切换"),
            danger: true,
          });
          if (!ok) return;
        }
        await gitCheckoutBranch(dir, branch);
        refreshGitRelatedPanes(dir);
        flashClipboardTip(t("已切换到 {branch}", { branch }), 2000);
      } catch (e) {
        showError(String(e));
      }
    },
    [appConfirm, t, refreshGitRelatedPanes, flashClipboardTip, showError],
  );

  /** v0.66 打开 Git 视图（`git://<仓库路径>`）：同一仓库已有 Git 视图窗格则切过去复用
   *  （原型「打开或复用 Git 标签页」），否则把目标窗格（缺省活动窗格）原地转成 Git 视图——
   *  同 tags:// 先例，入导航历史可后退回文件列表。仓库校验与「子目录 → 仓库根」归一
   *  交给后端 rev-parse。focus = 打开后聚焦的更改文件（右键文件 → Git 提交…）。 */
  const openGitView = useCallback(
    async (target: string, paneId?: number, focus?: string) => {
      const parsed = parseGitUrl(target);
      if (!parsed.ok) {
        const code = parsed.error ?? "unrecognized";
        showError(
          code === "no-path"
            ? t("Git 路径缺少仓库目录")
            : code === "not-absolute"
              ? t("Git 路径必须是绝对路径，例如 git://F:/pantheon/Project/R-Dir")
              : t("无法识别的 Git 路径"),
        );
        return;
      }
      // 目标窗格：指定 paneId（右键菜单来源窗格）优先，否则活动窗格。经 ref 读取最新
      // 标签态——本回调不随活动窗格变化而换引用（它进 handlers，PaneView 靠 memo 阻断重渲染）
      let host: { tabId: number; pane: PaneState } | null = null;
      if (paneId !== undefined) {
        for (const tab of tabsRef.current) {
          const p = tab.panes[paneId];
          if (p) {
            host = { tabId: tab.id, pane: p };
            break;
          }
        }
      } else {
        const tab = tabsRef.current.find((x) => x.id === activeIdRef.current);
        const p = tab?.panes[tab.activePane];
        if (tab && p) host = { tabId: tab.id, pane: p };
      }
      if (!host) return;

      const reuse = (root: string): boolean => {
        for (const tab of tabsRef.current) {
          for (const id of collectPaneIds(tab.root)) {
            const p = tab.panes[id];
            const cur = p ? gitViewOf(p) : null;
            if (!p || !cur || !sameRepoPath(p.path, root)) continue;
            setActiveId(tab.id);
            setTabs((ts) =>
              ts.map((x) => (x.id === tab.id ? { ...x, activePane: id, title: p.title } : x)),
            );
            // 换子视图 = 一次显式导航（地址栏 git://…?view= / 芯片 → 历史）：入导航历史，
            // 后退能退回上一个子视图；视图内的侧栏切换不算导航，不写历史
            const switching = cur.view !== parsed.view;
            const history = switching
              ? [...p.history.slice(0, p.histIndex + 1), gitHistoryEntry(p.path, parsed.view)]
              : p.history;
            patchPane(id, {
              gitView: { path: p.path, view: parsed.view, focus, focusAt: focus ? Date.now() : undefined },
              ...(switching ? { history, histIndex: history.length - 1 } : {}),
            });
            return true;
          }
        }
        return false;
      };
      if (reuse(parsed.path)) return;

      let brief: GitBrief | null = null;
      try {
        brief = await gitStatusBrief(parsed.path);
      } catch (e) {
        showError(String(e));
        return;
      }
      if (!brief) {
        showError(t("不是 Git 仓库：{path}", { path: parsed.path }));
        return;
      }
      const root = brief.repo_root;
      if (!sameRepoPath(root, parsed.path)) {
        if (reuse(root)) return;
        flashClipboardTip(t("已定位到仓库根目录"), 1400);
      }

      const { tabId, pane } = host;
      const history = [...pane.history.slice(0, pane.histIndex + 1), gitHistoryEntry(root, parsed.view)];
      setActiveId(tabId);
      patchPane(pane.id, {
        path: root,
        title: gitTabTitle(root),
        tagId: undefined,
        gitView: { path: root, view: parsed.view, focus, focusAt: focus ? Date.now() : undefined },
        history,
        histIndex: history.length - 1,
        selection: [],
        error: null,
      });
    },
    [patchPane, showError, t, flashClipboardTip],
  );

  /** v0.71 顶栏 Git 按钮 / mod+shift+g：打开活动窗格目录的 Git 视图（更改页）。
   *  复用 openGitView（仓库根归一、同仓库已有视图则切过去、非仓库给出提示）。 */
  const openGitViewForActivePane = useCallback(() => {
    if (!pluginGit) {
      showError(t("未启用（在「插件」分区开启）"));
      return;
    }
    if (!activePanePath) return;
    if (
      isSftpPath(activePanePath) ||
      isNfsPath(activePanePath) ||
      isHttpPath(activePanePath) ||
      activePanePath.startsWith("tags://")
    ) {
      showError(t("不是 Git 仓库：{path}", { path: activePanePath }));
      return;
    }
    void openGitView(gitUrlOf(activePanePath, "changes"));
  }, [pluginGit, activePanePath, showError, t, openGitView]);

  /** 退出 Git 视图：操作指定窗格，回到导航历史里最后一个非 git:// 的目录；
   *  没有这样的历史（如会话恢复直接落在 Git 视图）就留在当前目录的文件列表。 */
  const exitGitViewForPane = useCallback(
    (paneId: number) => {
      for (const tab of tabsRef.current) {
        const pane = tab.panes[paneId];
        if (!pane) continue;
        let idx = pane.histIndex;
        while (idx >= 0 && isGitUrl(pane.history[idx])) idx--;
        if (idx < 0) {
          patchPane(paneId, { gitView: undefined, title: basename(pane.path), selection: [] });
          return;
        }
        const target = pane.history[idx];
        patchPane(paneId, {
          path: target,
          title: basename(target),
          gitView: undefined,
          histIndex: idx,
          selection: [],
        });
        return;
      }
    },
    [patchPane],
  );

  /** Git 视图宿主能力（见 GitViewHost 注释）；视图不直接碰全局状态 */
  const gitViewHost = useMemo<GitViewHost>(
    () => ({
      workspaceChanged: (dir: string) => refreshGitRelatedPanes(dir),
      checkout: async (dir: string, branch: string) => {
        const brief = await gitStatusBrief(dir).catch(() => null);
        if (brief && brief.dirty > 0) {
          const ok = await appConfirm({
            title: t("切换分支"),
            message: t(
              "当前目录有 {n} 处未提交修改。切换分支会尝试将其带入「{branch}」；如有冲突将安全中止。",
              { n: brief.dirty, branch },
            ),
            confirmLabel: t("切换"),
            danger: true,
          });
          if (!ok) return false;
        }
        await gitCheckoutBranch(dir, branch);
        return true;
      },
      runNet: runGitTaskQuiet,
      reportError: showError,
    }),
    [refreshGitRelatedPanes, appConfirm, t, runGitTaskQuiet, showError],
  );

  /** v0.54 Git 动作统一入口（右键「Git」组 / 状态栏芯片）：读操作开面板，写操作
   *  确认后执行。会覆盖未提交修改的危险动作（恢复 HEAD / 文件级拉取）用 danger 确认。 */
  const handleGitAction = useCallback(
    (a: GitAction) => {
      if (a.kind === "checkout") {
        void handleGitCheckout(a.dir, a.branch);
        return;
      }
      if (a.kind === "log") {
        // 文件级日志（--follow 跨重命名 + 与当前比较）仍走 GitLogDialog；仓库级开 Git 视图
        if (a.file) setGitLogReq({ dir: a.dir, file: a.file });
        else void openGitView(gitUrlOf(a.dir, "history"), a.paneId);
        return;
      }
      if (a.kind === "compareCommitRepo") {
        setGitPickReq({ mode: "repo", dir: a.dir });
        return;
      }
      if (a.kind === "compareCommitFile") {
        setGitPickReq({ mode: "file", dir: a.dir, file: a.file });
        return;
      }
      if (a.kind === "commit") {
        // v0.66 提交改走 Git 视图的更改页；文件级入口（右键文件 → Git 提交…）聚焦该文件
        void openGitView(gitUrlOf(a.dir, "changes"), a.paneId, a.file);
        return;
      }
      // 写操作：确认 → 执行 → 刷新（网络/恢复类失败详情原样透出）
      void (async () => {
        const nameOf = (p: string) =>
          p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
        try {
          if (a.kind === "pullRepo") {
            const ok = await appConfirm({
              title: t("拉取仓库"),
              message: t("从上游拉取并合并远端变更？如有冲突将安全中止，详情见错误提示。"),
              confirmLabel: t("拉取"),
            });
            if (!ok) return;
            // v0.54.1 流式：窗口启动即开，输出随 git-output 事件逐行流入
            runGitTask(t("拉取仓库"), a.dir, (id) => gitPull(a.dir, id));
            refreshGitRelatedPanes(a.dir);
          } else if (a.kind === "pushRepo") {
            const ok = await appConfirm({
              title: t("推送到远端"),
              message: t("把本地提交推送到上游分支？"),
              confirmLabel: t("推送"),
            });
            if (!ok) return;
            runGitTask(t("推送到远端"), a.dir, (id) => gitPush(a.dir, id));
            refreshGitRelatedPanes(a.dir);
          } else if (a.kind === "pullFile") {
            const name = nameOf(a.file);
            const ok = await appConfirm({
              title: t("拉取最新版"),
              message: t(
                "从远端上游恢复「{name}」的最新版，将覆盖该文件的本地未提交修改，且不可恢复。",
                { name },
              ),
              confirmLabel: t("拉取"),
              danger: true,
            });
            if (!ok) return;
            await gitFileFetchRestore(a.dir, a.file);
            flashClipboardTip(t("已恢复远端最新版：{name}", { name }), 2400);
            refreshGitRelatedPanes(a.dir);
          } else if (a.kind === "restoreHead") {
            const ok = await appConfirm({
              title: t("恢复 HEAD 版本"),
              message: t(
                "丢弃 {n} 个路径的未提交修改，恢复到最近一次提交的内容，且不可恢复。",
                { n: a.paths.length },
              ),
              confirmLabel: t("恢复"),
              danger: true,
            });
            if (!ok) return;
            await gitRestoreHead(a.dir, a.paths);
            flashClipboardTip(t("已恢复 HEAD 版本"), 2400);
            refreshGitRelatedPanes(a.dir);
          }
        } catch (e) {
          showError(String(e));
        }
      })();
    },
    [handleGitCheckout, appConfirm, t, flashClipboardTip, showError, refreshGitRelatedPanes, openGitView],
  );
  // v0.29.0 常用工具条：清单 + 本机编辑器检测建议（设置页改动后经 refreshQuickTools 刷新）
  const [quickTools, setQuickTools] = useState<QuickToolItem[]>([]);
  const [editorSugs, setEditorSugs] = useState<EditorCandidate[]>([]);
  const refreshQuickTools = useCallback(() => {
    void apiListQuickTools()
      .then(setQuickTools)
      .catch(() => setQuickTools([]));
    void apiDetectEditors()
      .then(setEditorSugs)
      .catch(() => setEditorSugs([]));
  }, []);
  const refreshPlugins = useCallback(() => {
    void apiListPlugins()
      .then(setPlugins)
      .catch((e) => showError(t("读取插件清单失败：{msg}", { msg: String(e) })));
  }, [showError]);
  const handleTogglePlugin = useCallback(
    (id: string, enabled: boolean) => {
      void apiSetPluginEnabled(id, enabled)
        .then(setPlugins)
        .catch((e) => showError(t("切换插件失败：{msg}", { msg: String(e) })));
    },
    [showError],
  );
  // v0.40 NFS 伴生进程插件：本地导入 .rdplugin / 在线获取 / 卸载（外部安装态刷新走 refreshPlugins）
  const [nfsPluginBusy, setNfsPluginBusy] = useState(false);
  const handleImportNfsPlugin = useCallback(async () => {
    const picked = await openDialog({
      multiple: false,
      filters: [{ name: t("R-Dir 插件包"), extensions: ["rdplugin"] }],
    });
    const path = typeof picked === "string" ? picked : picked?.[0];
    if (!path) return;
    setNfsPluginBusy(true);
    try {
      await nfsPluginImport(path);
      refreshPlugins();
    } catch (e) {
      showError(t("安装 NFS 插件失败：{msg}", { msg: String(e) }));
    } finally {
      setNfsPluginBusy(false);
    }
  }, [refreshPlugins, showError]);
  const handleFetchNfsPlugin = useCallback(async () => {
    setNfsPluginBusy(true);
    try {
      await nfsPluginInstallOnline();
      refreshPlugins();
    } catch (e) {
      showError(t("获取 NFS 插件失败：{msg}", { msg: String(e) }));
    } finally {
      setNfsPluginBusy(false);
    }
  }, [refreshPlugins, showError]);
  // 插件更新检查（官方 plugin-registry.json 清单 + 逐插件 Release manifest）
  const [pluginUpdates, setPluginUpdates] = useState<PluginUpdateStatus[] | null>(null);
  const [checkingPluginUpdates, setCheckingPluginUpdates] = useState(false);
  const handleCheckPluginUpdates = useCallback(async () => {
    setCheckingPluginUpdates(true);
    try {
      const list = await pluginsCheckUpdates();
      setPluginUpdates(list);
      const updatable = list.filter((u) => u.hasUpdate && u.hostOk);
      if (list.every((u) => u.note)) {
        // 全部条目都带说明 = 清单/网络整体不可用，按错误提示
        showError(list[0]?.note ?? t("检查插件更新失败"));
      } else if (updatable.length === 0 && list.some((u) => u.installed)) {
        flashClipboardTip(t("插件已是最新版本"), 2000);
      }
    } catch (e) {
      showError(t("检查插件更新失败：{msg}", { msg: String(e) }));
    } finally {
      setCheckingPluginUpdates(false);
    }
  }, [showError, flashClipboardTip, t]);
  const handleUninstallNfsPlugin = useCallback(async () => {
    const ok = await appConfirm({
      title: t("卸载 NFS 插件"),
      message: t("卸载后 nfs:// 地址将无法访问，插件文件将从本机删除。"),
      confirmLabel: t("卸载"),
      danger: true,
    });
    if (!ok) return;
    try {
      await nfsPluginUninstall();
      refreshPlugins();
    } catch (e) {
      showError(t("卸载 NFS 插件失败：{msg}", { msg: String(e) }));
    }
  }, [appConfirm, refreshPlugins, showError]);
  // v0.39 主题包：列表 / 选中 / 安装 / 删除（选中 id 存 localStorage，包本身在配置目录）
  const refreshThemePacks = useCallback(() => {
    void loadThemePacks().then(({ packs, errors }) => {
      setThemePacks(packs);
      setThemeErrors(errors);
      // 包被删或目录被清理 → 静默回落到内置颜色模式
      setActiveThemeId((id) => {
        if (id && !packs.some((p) => p.id === id)) {
          saveActiveThemePackId(null);
          return null;
        }
        return id;
      });
    });
  }, []);
  const handleSelectThemePack = useCallback((id: string | null) => {
    setActiveThemeId(id);
    saveActiveThemePackId(id);
  }, []);
  const handleInstallThemePack = useCallback(async () => {
    const picked = await webDialogOpen({
      multiple: false,
      filters: [{ name: t("R-Dir 主题包"), extensions: ["json"] }],
    });
    const path = typeof picked === "string" ? picked : picked?.[0];
    if (!path) return;
    try {
      const pack = await apiInstallThemePack(path);
      setThemePacks((prev) => [...(prev ?? []).filter((p) => p.id !== pack.id), pack]);
      handleSelectThemePack(pack.id);
      refreshThemePacks();
    } catch (e) {
      showError(t("安装主题包失败：{msg}", { msg: String(e) }));
    }
  }, [handleSelectThemePack, refreshThemePacks, showError]);
  const handleDeleteThemePack = useCallback(
    async (id: string) => {
      const pack = themePacks?.find((p) => p.id === id);
      const ok = await appConfirm({
        title: t("删除主题包"),
        message: t("确定删除「{name}」？", { name: pack?.name ?? id }),
        confirmLabel: t("删除"),
        danger: true,
      });
      if (!ok) return;
      try {
        await apiDeleteThemePack(id);
        if (activeThemeId === id) handleSelectThemePack(null);
        refreshThemePacks();
      } catch (e) {
        showError(t("删除主题包失败：{msg}", { msg: String(e) }));
      }
    },
    [activeThemeId, appConfirm, handleSelectThemePack, refreshThemePacks, showError, themePacks],
  );
  // v0.39 主题调色盘：草稿只活在内存，经 applyThemePack 实时压过当前主题；保存 / 导出才落盘
  const studioDirty = studio ? !isSameDraft(studio.draft, studio.origin) : false;
  const makeStudioSession = useCallback((source: DraftSource): ThemeStudioSession => {
    const builtin = typeof source === "string";
    const origin = createDraft(
      source,
      builtin ? { name: source === "dark" ? t("自定义深色") : t("自定义浅色") } : {},
    );
    const sourceLabel = builtin ? (source === "dark" ? t("内置深色") : t("内置浅色")) : source.name;
    return { origin, draft: origin, sourceLabel };
  }, []);
  /** 起点 = 当前主题包，否则当前明暗对应的内置色；已打开则只负责展开 */
  const openThemeStudio = useCallback(() => {
    setStudio((cur) => cur ?? makeStudioSession(activeThemePack ?? (effectiveDark ? "dark" : "light")));
    setStudioExpanded(true);
  }, [activeThemePack, effectiveDark, makeStudioSession]);
  /** 快捷键语义：未打开 → 打开；已打开 → 展开 / 收回墙内切换（草稿保留，全宽审视界面） */
  const toggleThemeStudio = useCallback(() => {
    if (!studio) openThemeStudio();
    else setStudioExpanded((v) => !v);
  }, [studio, openThemeStudio]);
  const closeThemeStudio = useCallback(async () => {
    if (studioDirty) {
      const ok = await appConfirm({
        title: t("关闭调色盘"),
        message: t("未保存的配色修改将丢弃，确定关闭？"),
        confirmLabel: t("关闭"),
        danger: true,
      });
      if (!ok) return;
    }
    setStudio(null);
  }, [appConfirm, studioDirty]);
  const loadStudioSource = useCallback(
    async (source: DraftSource) => {
      if (studioDirty) {
        const ok = await appConfirm({
          title: t("切换起点"),
          message: t("当前配色修改将被新起点覆盖，确定切换？"),
          confirmLabel: t("切换"),
        });
        if (!ok) return;
      }
      setStudio(makeStudioSession(source));
    },
    [appConfirm, makeStudioSession, studioDirty],
  );
  const resetStudio = useCallback(() => setStudio((s) => (s ? { ...s, draft: s.origin } : s)), []);
  const saveStudio = useCallback(async () => {
    if (!studio) return;
    const invalid = validateDraft(studio.draft);
    if (invalid) {
      showError(t(invalid));
      return;
    }
    if (themePacks?.some((p) => p.id === studio.draft.id)) {
      const ok = await appConfirm({
        title: t("覆盖主题包"),
        message: t("已安装同名主题「{id}」，确定覆盖？", { id: studio.draft.id }),
        confirmLabel: t("覆盖"),
        danger: true,
      });
      if (!ok) return;
    }
    try {
      const saved = await apiSaveThemePack(toPackJson(studio.draft));
      setThemePacks((prev) => [...(prev ?? []).filter((p) => p.id !== saved.id), saved]);
      handleSelectThemePack(saved.id);
      // 已存内容成为新起点：重置 / 恢复原值以此为准，关闭不再追问
      setStudio((s) => (s ? { ...s, origin: s.draft, sourceLabel: saved.name } : s));
      refreshThemePacks();
    } catch (e) {
      showError(t("保存主题包失败：{msg}", { msg: String(e) }));
    }
  }, [appConfirm, handleSelectThemePack, refreshThemePacks, showError, studio, themePacks]);
  const exportStudio = useCallback(async () => {
    if (!studio) return;
    const invalid = validateDraft(studio.draft);
    if (invalid) {
      showError(t(invalid));
      return;
    }
    const path = await webDialogSave({
      defaultPath: `${studio.draft.id}.rdtheme.json`,
      filters: [{ name: t("R-Dir 主题包"), extensions: ["json"] }],
    });
    if (!path) return;
    try {
      await apiExportThemePack(toPackJson(studio.draft), path);
    } catch (e) {
      showError(t("导出主题包失败：{msg}", { msg: String(e) }));
    }
  }, [showError, studio]);
  // 工具/插件检测延迟到首帧空闲后执行，避免拖慢首次渲染
  useEffect(() => {
    const t = window.setTimeout(() => {
      refreshOpeners();
      refreshShells();
      refreshGitTools();
      refreshQuickTools();
      refreshPlugins();
      refreshThemePacks();
    }, 300);
    return () => window.clearTimeout(t);
  }, [refreshOpeners, refreshShells, refreshGitTools, refreshQuickTools, refreshPlugins, refreshThemePacks]);
  // v0.37 远程文件交给本地应用前先确保本地副本：下载到打开临时目录再返回本地路径。
  // 未来远程后端（网盘等）在此加分发分支；本地路径原样返回。
  const ensureLocalCopy = useCallback(
    async (path: string): Promise<string> => {
      if (!isRemoteSchemePath(path)) return path;
      showError(t("正在下载远程文件…"));
      if (path.startsWith("sftp://")) {
        registerTaskMeta("download", basename(path), t("临时目录"));
        return sftpDownload(path);
      }
      // http(s)：经设置页配置的临时目录中转（sftp 的目录由 api 层内部传入）
      const { path: dir } = await remoteTempInfo();
      registerTaskMeta("download", basename(path), t("临时目录"));
      return httpDownloadTo(dir, path);
    },
    [showError],
  );
  const handleOpenWith = useCallback(
    (toolId: string, path: string) => {
      if (isRemoteSchemePath(path)) {
        ensureLocalCopy(path)
          .then((local) => apiOpenWith(toolId, local))
          .catch((e) => showError(t("远程打开失败：{msg}", { msg: String(e) })));
        return;
      }
      void apiOpenWith(toolId, path).catch((e) => showError(t("打开失败：{msg}", { msg: String(e) })));
    },
    [ensureLocalCopy, showError],
  );
  // v0.63 右键「以管理员身份运行」（仅 Windows 且 R-Dir 已提权；后端再次校验）
  const handleRunAsAdmin = useCallback(
    (path: string) => {
      if (isRemoteSchemePath(path)) {
        ensureLocalCopy(path)
          .then((local) => apiOpenAsAdmin(local))
          .catch((e) => showError(t("以管理员身份运行失败：{msg}", { msg: String(e) })));
        return;
      }
      void apiOpenAsAdmin(path).catch((e) =>
        showError(t("以管理员身份运行失败：{msg}", { msg: String(e) })),
      );
    },
    [ensureLocalCopy, showError],
  );
  // v0.29.0 右键「用 Visual Studio Code 打开」
  const handleOpenVscode = useCallback(
    (path: string) => {
      if (isRemoteSchemePath(path)) {
        ensureLocalCopy(path)
          .then((local) => apiOpenVscode(local))
          .catch((e) => showError(t("用 VSCode 打开失败：{msg}", { msg: String(e) })));
        return;
      }
      void apiOpenVscode(path).catch((e) => showError(t("用 VSCode 打开失败：{msg}", { msg: String(e) })));
    },
    [ensureLocalCopy, showError],
  );
  // v0.29.0 右键「Git 打开」折叠组
  const handleOpenGitTool = useCallback(
    (toolId: string, path: string) => {
      void apiOpenGitTool(toolId, path).catch((e) => showError(t("打开 Git 工具失败：{msg}", { msg: String(e) })));
    },
    [showError],
  );
  // v0.29.0 常用工具条：菜单图标点击 / 设置页增删排序
  const handleOpenQuickTool = useCallback(
    (id: string, path: string) => {
      void apiOpenQuickTool(id, path).catch((e) => showError(t("打开失败：{msg}", { msg: String(e) })));
    },
    [showError],
  );
  const handleAddQuickTool = useCallback(async () => {
    try {
      const picked = await openDialog({
        title: t("选择应用程序"),
        multiple: false,
        directory: false,
      });
      if (!picked || Array.isArray(picked)) return;
      const name = basename(picked).replace(/\.app$/i, "");
      await apiAddQuickTool(null, name, picked);
      refreshQuickTools();
    } catch (e) {
      showError(t("添加常用工具失败：{msg}", { msg: String(e) }));
    }
  }, [showError, refreshQuickTools]);
  const handleAddSuggestedTool = useCallback(
    async (c: EditorCandidate) => {
      try {
        await apiAddQuickTool(c.id, c.name, c.exec);
        refreshQuickTools();
      } catch (e) {
        showError(t("添加常用工具失败：{msg}", { msg: String(e) }));
      }
    },
    [showError, refreshQuickTools],
  );
  const handleRemoveQuickTool = useCallback(
    (id: string) => {
      void apiRemoveQuickTool(id)
        .then(refreshQuickTools)
        .catch((e) => showError(t("移除常用工具失败：{msg}", { msg: String(e) })));
    },
    [showError, refreshQuickTools],
  );
  const handleMoveQuickTool = useCallback(
    (id: string, up: boolean) => {
      void apiMoveQuickTool(id, up)
        .then(refreshQuickTools)
        .catch((e) => showError(t("调整顺序失败：{msg}", { msg: String(e) })));
    },
    [showError, refreshQuickTools],
  );
  const handleSetQuickToolArgs = useCallback(
    (id: string, args: string) => {
      void apiSetQuickToolArgs(id, args)
        .then(refreshQuickTools)
        .catch((e) => showError(t("保存启动参数失败：{msg}", { msg: String(e) })));
    },
    [showError, refreshQuickTools],
  );
  const handleOpenTerminal = useCallback(
    (shellId: string, path: string) => {
      void apiOpenTerminal(shellId, path).catch((e) => showError(t("打开终端失败：{msg}", { msg: String(e) })));
    },
    [showError],
  );
  const handleAddCustomOpener = useCallback(
    async (path?: string, ext?: string) => {
      try {
        const picked = await openDialog({
          title: t("选择应用程序"),
          multiple: false,
          directory: false,
        });
        if (!picked || Array.isArray(picked)) return;
        const wanted = ext ? normalizeExts([ext]) : [];
        // 已注册过 → 补齐本次文件类型的关联，再用它打开
        const existing = openers.find((o) => o.exec === picked);
        if (existing) {
          const merged = normalizeExts([...existing.extensions, ...wanted]);
          if (merged.length !== existing.extensions.length) {
            await apiSetOpenerExtensions(existing.id, merged);
            refreshOpeners();
          }
          if (path) handleOpenWith(existing.id, path);
          return;
        }
        // 名称取可执行文件名（去掉 .app），无需再弹输入框（Tauri WKWebView 不支持 window.prompt）
        const name = basename(picked).replace(/\.app$/i, "");
        const item = await apiAddCustomOpener(name, picked, wanted);
        refreshOpeners();
        // 选定即用：直接用新注册的应用打开当前文件
        if (path) handleOpenWith(item.id, path);
      } catch (e) {
        showError(t("添加打开方式失败：{msg}", { msg: String(e) }));
      }
    },
    [openers, refreshOpeners, handleOpenWith, showError],
  );

  /** 设置面板：删除某个自定义打开方式（应用内确认框；关联该扩展名的条目随之失效） */
  const handleRemoveCustomOpener = useCallback(
    async (id: string) => {
      const o = openers.find((x) => x.id === id);
      const ok = await appConfirm({
        title: t("删除打开方式"),
        message: t("确定删除「{name}」？", { name: o?.name ?? id }),
        confirmLabel: t("删除"),
        danger: true,
      });
      if (!ok) return;
      try {
        await apiRemoveCustomOpener(id);
        refreshOpeners();
      } catch (e) {
        showError(t("删除打开方式失败：{msg}", { msg: String(e) }));
      }
    },
    [openers, refreshOpeners, showError, appConfirm],
  );

  /** 设置面板：覆盖设置某打开方式的关联扩展名 */
  const handleSetOpenerExtensions = useCallback(
    async (id: string, extensions: string[]) => {
      try {
        await apiSetOpenerExtensions(id, extensions);
        refreshOpeners();
      } catch (e) {
        showError(t("保存扩展名失败：{msg}", { msg: String(e) }));
      }
    },
    [refreshOpeners, showError],
  );

  // 主题同步：dark 只驱动 html.dark；system 模式监听系统深浅色实时翻转
  useEffect(() => {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      setDark(themeMode === "system" ? mql.matches : themeMode === "dark");
    apply();
    mql.addEventListener("change", apply);
    return () => mql.removeEventListener("change", apply);
  }, [themeMode]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", effectiveDark);
  }, [effectiveDark]);
  /** 应用主题包内联 token（null = 清除回内置；base 决定 .dark 见上）；调色盘草稿优先，关闭即回落 */
  const studioDraft = studio?.draft ?? null;
  useEffect(() => {
    applyThemePack(studioDraft ?? activeThemePack);
  }, [studioDraft, activeThemePack]);
  /** v0.64 表格预览调色盘适配：根级 data-sheet-palette 交给纯 CSS 决定
   *  （侧边 / 居中 / 浏览三处 SheetView 与 portal 菜单一并生效，无需逐层透传） */
  useEffect(() => {
    if (sheetPalette === "theme") document.documentElement.dataset.sheetPalette = "theme";
    else document.documentElement.removeAttribute("data-sheet-palette");
  }, [sheetPalette]);
  /** 设置颜色模式（显式 light/dark 或跟随系统），随改随存；选颜色模式 = 退出主题包 */
  const changeThemeMode = useCallback((m: ThemeMode) => {
    setThemeMode(m);
    setActiveThemeId(null);
    saveActiveThemePackId(null);
    try {
      localStorage.setItem("rfm.theme", m);
    } catch {
      /* ignore */
    }
  }, []);
  /** 设置表格预览配色档（经典 / 跟随调色盘），随改随存（v0.64） */
  const changeSheetPalette = useCallback((p: SheetPalette) => {
    setSheetPalette(p);
    saveSheetPalette(p);
  }, []);
  /** 设置界面语言（zh/en），随改随存（v0.38） */
  const changeLanguage = useCallback((lang: Language) => {
    setLanguage(lang);
    try {
      localStorage.setItem("rfm.language", lang);
    } catch {
      /* ignore */
    }
  }, []);
  /** 快捷键/菜单切换：写显式模式（跟随系统时按当前生效值翻转并退出跟随） */
  const toggleTheme = useCallback(() => {
    changeThemeMode(effectiveDark ? "light" : "dark");
  }, [effectiveDark, changeThemeMode]);



  const refreshPane = useCallback((paneId: number) => {
    setTabs((ts) =>
      ts.map((t) => {
        if (!(paneId in t.panes)) return t;
        const pane = t.panes[paneId];
        return {
          ...t,
          panes: { ...t.panes, [paneId]: { ...pane, refreshKey: pane.refreshKey + 1 } },
        };
      }),
    );
  }, []);

  /** 批量刷新多个窗格（一次 setTabs）：拖拽/粘贴后的源+目标双窗格刷新合并为
   *  一轮状态更新，同步比对只重跑一次而不是两次 */
  const refreshPanes = useCallback((ids: number[]) => {
    if (ids.length === 0) return;
    setTabs((ts) =>
      ts.map((t) => {
        let changed = false;
        const panes = { ...t.panes };
        for (const id of ids) {
          const pane = panes[id];
          if (!pane) continue;
          panes[id] = { ...pane, refreshKey: pane.refreshKey + 1 };
          changed = true;
        }
        return changed ? { ...t, panes } : t;
      }),
    );
  }, []);

  // web 模式外部文件拖入：preventDefault 阻止浏览器整页打开被拖文件，
  // 文件经 /api/upload（multipart）上传到活动窗格目录后刷新窗格。
  // 桌面版走 Tauri onDragDropEvent 既有链路（本 effect 不启用）。
  // SFTP 窗格两段式：先落服务端临时目录，再 sftp_upload 转传远程。
  useEffect(() => {
    if (isTauri()) return;
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      const pane = activePane;
      const dir = pane?.path;
      if (!pane || !dir) return;
      if (dir.startsWith("nfs://")) {
        showError(t("web 模式暂只支持拖拽上传到本地窗格"));
        return;
      }
      if (dir.startsWith("sftp://")) {
        try {
          const temp = await remoteTempInfo();
          // 临时目录在首次远程「打开/预览」前可能尚不存在（全新数据目录），先确保落盘；
          // 已存在会报错，忽略（真正的失败由 /api/upload 兜底报出）
          const base = basename(temp.path.replace(/[\\/]+$/, ""));
          await createDir(temp.path.slice(0, temp.path.length - base.length - 1), base).catch(
            () => {},
          );
          const fd = new FormData();
          for (const f of files) fd.append("files", f, f.name);
          const res = await fetch(`/api/upload?dir=${encodeURIComponent(temp.path)}`, {
            method: "POST",
            body: fd,
          });
          const body = (await res.json().catch(() => null)) as
            | { ok: boolean; error?: string; data?: string[] }
            | null;
          if (!body?.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
          const landed = body.data ?? [];
          try {
            // 远端重名覆盖（FXF_TRUNC），与桌面拖拽/粘贴同一命令同语义；最多 5 路并发
            const destLabel = basename(dir);
            const results = await mapWithConcurrency(
              landed,
              SFTP_UPLOAD_CONCURRENCY,
              async (p) => {
                const taskId = nextSftpUploadTaskId();
                registerTaskMetaForId(taskId, "upload", basename(p), destLabel);
                await sftpUpload(p, dir, basename(p), taskId);
              },
            );
            const failed = results
              .map((r, i) => (r.status === "rejected" ? { src: landed[i], reason: r.reason } : null))
              .filter((x): x is { src: string; reason: unknown } => x !== null);
            refreshPane(pane.id);
            if (failed.length > 0) {
              const detail =
                failed.length === 1
                  ? terr(String(failed[0].reason))
                  : failed
                      .map((f) => `${basename(f.src)}：${terr(String(f.reason))}`)
                      .join("；");
              showError(t("上传失败：{msg}", { msg: detail }));
            }
          } finally {
            if (landed.length > 0) {
              try {
                await permanentDeleteEntries(landed);
              } catch {
                /* 清理失败不掩盖上传结果 */
              }
            }
          }
        } catch (err) {
          showError(t("上传失败：{msg}", { msg: String(err) }));
        }
        return;
      }
      try {
        const fd = new FormData();
        for (const f of files) fd.append("files", f, f.name);
        const res = await fetch(`/api/upload?dir=${encodeURIComponent(dir)}`, {
          method: "POST",
          body: fd,
        });
        const body = (await res.json().catch(() => null)) as
          | { ok: boolean; error?: string }
          | null;
        if (!body?.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
        refreshPane(pane.id);
      } catch (err) {
        showError(t("上传失败：{msg}", { msg: String(err) }));
      }
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [activePane, refreshPane, showError, t, registerTaskMetaForId]);

  /** 会话恢复（v0.3.0）：重建标签集合 + 分屏树 + pane 路径；SFTP 并发重连（需 master-key） */

  // 活动 pane 路径/刷新键变化时加载目录。
  // v0.22.1（方案A）：按 paneId 记住「当前 entries 属于哪次加载」（path:refreshKey），
  // 未变（= 标签间/分屏内切换回来）直接用内存 entries，不再 loading + 重读目录
  // （此前 activeId 在依赖里，每次切换都发起一次多余的 list_dir IO + 两轮额外渲染）。
  // 导航离开后 entries 已被替换，回来时 key 不匹配 → 正常重读；F5 / 同路径回车
  // bump refreshKey → 必然重读。加载失败不更新记录，再次激活自动重试。
  const loadedPaneKeysRef = useRef<Map<number, string>>(new Map());
  /** 各窗格最近一次加载成功的目录态（path/history/histIndex）：跳转到无效路径
   *  （sftp 不存在的远程目录、本地被删/无权限目录）时据此回滚路径栏与历史——
   *  此前失败只写 pane.error（状态栏一行小字），路径栏已变更、列表空白且无提示 */
  const lastGoodPaneRef = useRef<
    Map<number, { path: string; title: string; history: string[]; histIndex: number }>
  >(new Map());
  /** v0.52 同路径在途加载合并：refreshKey 的任何 bump（watcher 事件 / F5 / 各类操作
   *  收尾的 refreshPane）都会重跑本 effect。此前无条件取消在途请求并重启 listDir，
   *  刷新间隔短于一次读取耗时时（慢盘大目录 / 远程）加载永远完不成。现在同路径在途
   *  只更新 wanted（最新 key/面板快照），在途请求完成后按最新 wanted 落账；换路径才
   *  取消重启。 */
  const loadCtlRef = useRef<
    Map<
      number,
      {
        path: string;
        cancelled: boolean;
        /** 已完成（成功/失败都算）：完成后同路径的 refreshKey bump 必须正常重载 */
        done: boolean;
        wanted: { key: string; path: string; title: string; history: string[]; histIndex: number };
      }
    >
  >(new Map());
  // v0.52 导航诊断：localStorage 设 rfm.debug-nav=1 后，控制台输出每次加载的
  // 决策与耗时（快速连钻卡死排查用；默认关闭零开销）。同时无条件写入
  // window.__navLog（环形缓冲 40 条，浏览器自动化可 evaluate 读取）。
  const navDebug = (() => {
    try {
      return localStorage.getItem("rfm.debug-nav") === "1";
    } catch {
      return false;
    }
  })();
  const navLog = (msg: string) => {
    try {
      const w = window as unknown as { __navLog?: string[] };
      if (!Array.isArray(w.__navLog)) w.__navLog = [];
      w.__navLog.push(`${Math.round(performance.now())}ms ${msg}`);
      if (w.__navLog.length > 40) w.__navLog.shift();
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    if (!activePane) return;
    // 会话恢复/重开标签的 SFTP 窗格先显示居中连接提示，用户确认前不请求远程目录
    if (activePane.sftpPrompt) return;
    const paneKey = `${activePane.path}:${activePane.refreshKey}`;
    const wanted = {
      key: paneKey,
      path: activePane.path,
      title: activePane.title,
      history: activePane.history,
      histIndex: activePane.histIndex,
    };
    // entries 可能在标签视图切换时被清空（下方 VIRTUAL_TAG 分支），空了就要重拉
    if (loadedPaneKeysRef.current.get(activePane.id) === paneKey && activePane.entries.length > 0) {
      return;
    }
    // 虚拟标签目录：不请求后端，清空 entries（由 TagView 渲染）
    if (VIRTUAL_TAG_RE.test(activePane.path)) {
      loadCtlRef.current.delete(activePane.id);
      loadedPaneKeysRef.current.set(activePane.id, paneKey);
      setTabs((ts) =>
        ts.map((t) => {
          const p = t.panes[activePane.id];
          if (!p) return t;
          return {
            ...t,
            panes: {
              ...t.panes,
              [activePane.id]: { ...p, loading: false, entries: [], error: null },
            },
          };
        }),
      );
      return;
    }
    const prev = loadCtlRef.current.get(activePane.id);
    if (prev && !prev.done && prev.path === activePane.path) {
      // 同路径「在途」：不重启（合并刷新风暴），只认领最新目标；
      // 已完成的加载不在此列（done=true）——之后的 refreshKey bump 必须正常重载
      navLog("同路在途合并 " + paneKey);
      navDebugPush("load.同路合并", paneKey);
      navDebugPush("load.同路合并", paneKey);
      if (navDebug) console.info("[nav] 同路在途合并", paneKey);
      prev.wanted = wanted;
      return;
    }
    navLog((prev && !prev.done ? "取消旧路径在途 → " : "新加载 → ") + paneKey);
    navDebugPush(prev && !prev.done ? "load.取消旧路径" : "load.新加载", paneKey);
    navDebugPush(prev && !prev.done ? "load.取消旧路径" : "load.新加载", paneKey);
    if (navDebug) {
      console.info(
        prev && !prev.done
          ? "[nav] 取消旧路径在途 →"
          : "[nav] 新加载 →",
        paneKey,
      );
    }
    if (prev && !prev.done) {
      if (navDebug) console.info("[nav] 取消旧路径在途", prev.path);
      prev.cancelled = true; // 不同路径的在途结果作废
    }
    const ctl: {
      path: string;
      cancelled: boolean;
      done: boolean;
      start: number;
      wanted: typeof wanted;
    } = {
      path: activePane.path,
      cancelled: false,
      done: false,
      start: performance.now(),
      wanted,
    };
    loadCtlRef.current.set(activePane.id, ctl);
    setTabs((ts) =>
      ts.map((t) => {
        const p = t.panes[activePane.id];
        if (!p) return t;
        // 快速重读不点亮「正在加载…」横条：本地已填充窗格的重读毫秒级，横条随每次
        // 刷新闪一下（此前新建后 refreshPane + fs watcher 各一轮 = 连闪两次）。
        // 首次进入（无内容可展示）与慢速远程后端（sftp/nfs）保留横条反馈。
        // 换目录导航期间旧目录的条目保留到新列表到达（不闪空白）；这段时间列表
        // 置灰并禁点，防止连点落到上一级的残留行上（各视图 useStaleListing）。
        const silentReload = p.entries.length > 0 && !isSftpPath(p.path) && !isNfsPath(p.path);
        return {
          ...t,
          panes: {
            ...t.panes,
            [activePane.id]: { ...p, loading: !silentReload, error: null },
          },
        };
      }),
    );
    listDir(ctl.path)
      .then((entries) => {
        ctl.done = true;
        navLog(`完成 ${ctl.path} ${Math.round(performance.now() - ctl.start)}ms ${entries.length}条`);
        navDebugPush("load.done", `${ctl.path} ${entries.length}条`);
        navDebugPush("load.done", `${ctl.path} ${entries.length}条`);
        if (navDebug) {
          console.info(
            `[nav] 完成 ${ctl.path} ${Math.round(performance.now() - ctl.start)}ms`,
            entries.length,
            "条",
          );
        }
        if (ctl.cancelled) return;
        const w = ctl.wanted;
        loadedPaneKeysRef.current.set(activePane.id, w.key);
        lastGoodPaneRef.current.set(activePane.id, {
          path: w.path,
          title: w.title,
          history: w.history,
          histIndex: w.histIndex,
        });
        // 在 updater 外消费 pending：updater 必须是纯函数（StrictMode 会双调用，
        // 在内部清 ref 的副作用会被第二次调用丢弃，导致选中不生效）
        const pending = pendingSelectRef.current;
        let hits: string[] | null = null;
        if (pending && pending.length > 0) {
          const pendingSet = new Set(pending);
          hits = entries.filter((e) => pendingSet.has(e.path)).map((e) => e.path);
          if (hits.length > 0) pendingSelectRef.current = null;
          else hits = null;
        }
        setTabs((ts) =>
          ts.map((t) => {
            const p = t.panes[activePane.id];
            if (!p) return t;
            const selection = hits ?? p.selection;
            const updated = { ...p, entries, loading: false, selection };
            const title = t.activePane === activePane.id ? updated.title : t.title;
            return { ...t, panes: { ...t.panes, [activePane.id]: updated }, title };
          }),
        );
      })
      .catch((e) => {
        ctl.done = true;
        if (navDebug) console.info(`[nav] 失败 ${ctl.path}`, String(e));
        navDebugPush("load.失败", `${ctl.path} ${String(e)}`);
        navDebugPush("load.失败", `${ctl.path} ${String(e)}`);
        if (ctl.cancelled) return;
        const w = ctl.wanted;
        const msg = String(e);
        // 加载失败可见性：不再只写 pane.error（状态栏一行小字，被传输/通知帧
        // 盖住）——补一次报错浮层（showError 内部 terr 按码翻译）
        showError(msg);
        // 跳转到不存在的路径（NO_SUCH_PATH|详情，本地/SFTP/NFS 三后端统一在
        // list_dir 接口按码产出）：回滚到上一有效目录——此前只变更路径栏、
        // 列表空白且无「路径无效」提示。其余失败（权限/断连）保持原位，
        // 便于恢复后原路径直接重试。
        const prev = isNoSuchPathError(msg) ? lastGoodPaneRef.current.get(activePane.id) : undefined;
        if (prev && prev.path !== w.path) {
          setTabs((ts) =>
            ts.map((t) => {
              const p = t.panes[activePane.id];
              if (!p) return t;
              return {
                ...t,
                panes: {
                  ...t.panes,
                  [activePane.id]: {
                    ...p,
                    path: prev.path,
                    title: prev.title,
                    history: prev.history,
                    histIndex: prev.histIndex,
                    loading: false,
                    error: null,
                  },
                },
              };
            }),
          );
          return;
        }
        setTabs((ts) =>
          ts.map((t) => {
            const p = t.panes[activePane.id];
            if (!p) return t;
            return {
              ...t,
              panes: {
                ...t.panes,
                [activePane.id]: { ...p, loading: false, error: msg },
              },
            };
          }),
        );
      });
  }, [activeId, activePane?.id, activePane?.path, activePane?.refreshKey]);

  const setActivePane = useCallback((paneId: number) => {
    // 读最新活动标签（不经 activeTab 闭包）：回调引用稳定，且点击已激活窗格时不制造新 tabs 对象。
    setTabs((ts) => {
      const tab = ts.find((t) => t.id === activeIdRef.current);
      if (!tab || tab.activePane === paneId) return ts;
      return ts.map((t) =>
        t.id === tab.id
          ? { ...t, activePane: paneId, title: t.panes[paneId]?.title ?? t.title }
          : t,
      );
    });
  }, []);

  // 导航（作用于活动 pane）
  // SFTP 与 navigate 互相引用（navigate 要读 sftp.connectedRef，sftp 连接成功后要 navigate），
  // 用 ref 打破循环：navigateVia 稳定，navigate 定义完后再回填。
  const navigateRef = useRef<(path: string) => void>(() => {});
  const navigateVia = useCallback((path: string) => navigateRef.current(path), []);
  // SFTP 与 navigate 互相引用（navigate 要读 sftp.connectedRef，sftp 连接成功后要 navigate），
  const showInfo = useCallback((msg: string) => flashClipboardTip(msg, 2400), [flashClipboardTip]);
  const sftp = useSftp({ navigate: navigateVia, patchPane, listDir, showError, showInfo });

  const navigate = useCallback(
    async (rawPath: string) => {
      if (!activePane) return;
      // 「host:/abs」scp 式写法归一（127.0.0.1:/home/user → sftp://127.0.0.1/home/user）：
      // 放在最前，覆盖补全选中/菜单/键盘路径等全部入口（地址栏 submitDraft 另有预检归一）
      let path = normalizeScpLikeSftp(rawPath);
      // v0.66 git://<仓库路径>：打开 / 复用 Git 视图（仓库校验与根归一在 openGitView 内）
      if (isGitUrl(path)) {
        void openGitView(path);
        return;
      }
      // v0.18：地址栏支持 "~"（主目录）与相对路径，统一解析为绝对路径后再导航。
      // 仅对本地原始输入生效；带 scheme 的虚拟路径（sftp/http/smb/nfs…）与标签
      // 路径原样交给各自分支——scheme 判定统一走 cmdline.hasScheme（通用正则，
      // v0.39 修复 smb:// 被当相对路径拼接的问题）。
      if (
        !hasScheme(path) &&
        !VIRTUAL_TAG_RE.test(path) &&
        (path.startsWith("~") || !isAbsolutePath(path))
      ) {
        try {
          path = await resolvePath(path, activePane.path);
        } catch {
          // 解析失败则按原样尝试，由加载逻辑给出错误
        }
      }
      // SFTP：连接状态必须先判断——否则会话重启后未连接时，
      // 重新输入同一路径只会走到"同路径刷新"而报错，不会弹连接框
      if (path.startsWith("sftp://")) {
        const au = parseSftpAuthority(path);
        if (au && sftp.connectedRef.current.has(au.id)) {
          // 已连接：同路径刷新，否则继续导航；同时撤掉尚未确认的连接提示
          if (activePane.path === path) {
            if (activePane.sftpPrompt) {
              patchPane(activePane.id, { sftpPrompt: undefined, error: null });
            }
            refreshPane(activePane.id);
            return;
          }
        } else if (au) {
          // 有 authority 但未连接：记住目标路径，弹连接框预填，连上后直达该路径。
          // v0.29.0：host 之后的部分（sftp://u@h:/home/myuser 的 /home/myuser）
          // 同时预填进连接框「根目录」（默认为 home 的那个输入框），连接后随配置保存
          sftp.rememberPendingPath(
            au.remotePath && au.remotePath !== "/" ? au.remotePath : null,
          );
          sftp.openConnect({
            host: au.host,
            port: au.port,
            user: au.user,
            root: au.remotePath && au.remotePath !== "/" ? au.remotePath : undefined,
          });
          return;
        } else {
          // 只有 "sftp://" 没有 host/user：弹空白连接框
          sftp.rememberPendingPath(null);
          sftp.openConnect({});
          return;
        }
      } else if (activePane.path === path) {
        // 本地路径相同也刷新；停在 Git 视图时输入同一目录 = 回到该目录的文件列表
        if (gitViewOf(activePane)) exitGitViewForPane(activePane.id);
        else refreshPane(activePane.id);
        return;
      }
      const m = path.match(VIRTUAL_TAG_RE);
      const history = [...activePane.history.slice(0, activePane.histIndex + 1), path];
      patchPane(activePane.id, {
        path,
        title: m ? tagTitle(m[1]) : basename(path),
        tagId: m ? m[1] : undefined,
        gitView: undefined,
        history,
        histIndex: history.length - 1,
        selection: [],
        entries: m ? [] : activePane.entries,
        error: null,
        sftpPrompt: undefined,
      });
    },
    [activePane, patchPane, parseSftpAuthority, sftp, openGitView, exitGitViewForPane],
  );
  navigateRef.current = navigate;

  /** 地址栏 scheme 门控（v0.25）：sftp:// 输入仅在对应服务器已连接时做远程补全 */
  const isSftpConnectedPath = useCallback((path: string) => {
    const au = parseSftpAuthority(path);
    return !!au && sftp.connectedRef.current.has(au.id);
  }, [sftp]);

  /** 显式加载指定窗格目录（listDir effect 只监听活动 pane，恢复的非活动窗格需手动加载） */
  const loadPaneNow = useCallback(
    async (paneId: number, path: string) => {
      try {
        const entries = await listDir(path);
        patchPane(paneId, { entries, loading: false, error: null });
      } catch (e) {
        patchPane(paneId, { loading: false, error: String(e) });
      }
    },
    [patchPane],
  );

  /** 用户点击窗格中央「连接 / 重新连接」：按已保存服务器 id 建连并加载原远程目录；
   *  NEED_MASTER_KEY 时挂起 pendingRestore，主密钥验证后统一续跑。
   *  会话恢复/收藏/重开标签都不再自动调用本函数，必须先由用户确认。 */
  const connectSftpPane = useCallback(
    async (paneId: number) => {
      const pane = tabsRef.current.flatMap((t) => Object.values(t.panes)).find((p) => p.id === paneId);
      const prompt = pane?.sftpPrompt;
      if (!pane || !prompt) return;
      const { serverId } = prompt;
      const path = pane.path;
      patchPane(paneId, {
        loading: true,
        error: null,
        sftpPrompt: { serverId, error: null },
      });
      try {
        await sftp.connectSaved(serverId);
        // 建连期间用户可能已「取消并关闭」此窗格：不再回写/加载目录
        if (!tabsRef.current.some((t) => t.panes[paneId]?.sftpPrompt)) return;
        const entries = await listDir(path);
        patchPane(paneId, {
          entries,
          loading: false,
          error: null,
          sftpPrompt: undefined,
        });
      } catch (e) {
        const msg = String(e);
        if (msg.includes("NEED_MASTER_KEY")) {
          if (!tabsRef.current.some((t) => t.panes[paneId]?.sftpPrompt)) return;
          if (!sftp.pendingRestoreRef.current.some((sp) => sp.paneId === paneId)) {
            sftp.pendingRestoreRef.current.push({ paneId, serverId, path });
          }
          patchPane(paneId, {
            loading: false,
            error: null,
            sftpPrompt: { serverId, error: null },
          });
          sftp.setMasterKeyOpen(true);
          return;
        }
        const text = t("连接失败：{msg}", { msg });
        patchPane(paneId, {
          loading: false,
          error: text,
          sftpPrompt: { serverId, error: text },
        });
      }
    },
    [listDir, patchPane, sftp, t],
  );

  const restoreSession = useCallback(
    async (layout: SessionLayout) => {
      const restored: TabState[] = [];
      for (const st of layout.tabs) {
        restored.push(buildTabFromSnapshot(st).tab);
      }
      if (restored.length === 0) return;
      setTabs(restored);
      const idx = Math.min(Math.max(layout.activeTab, 0), restored.length - 1);
      setActiveId(restored[idx].id);
      const localPanes: { paneId: number; path: string }[] = [];
      const firstActive = restored[idx]?.activePane;
      for (const t of restored) {
        for (const p of Object.values(t.panes)) {
          if (p.path.startsWith("sftp://")) continue;
          if (p.id === firstActive) continue; // 首屏：活动窗格由 listDir effect 加载
          localPanes.push({ paneId: p.id, path: p.path });
        }
      }
      // 其余窗格分批加载（每批 3 个），避免启动期并发渲染风暴导致闪屏/卡顿
      const BATCH = 3;
      (async () => {
        for (let i = 0; i < localPanes.length; i += BATCH) {
          const batch = localPanes.slice(i, i + BATCH);
          await Promise.all(batch.map((lp) => loadPaneNow(lp.paneId, lp.path)));
          if (i + BATCH < localPanes.length) {
            await new Promise((r) => setTimeout(r, 30));
          }
        }
      })();
      // SFTP 窗格不自动连接：仅由 pane.sftpPrompt 在窗格中央等待用户确认
    },
    [loadPaneNow],
  );

  // 首次启动
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    (async () => {
      try {
        const [home, vols, qa, favs] = await Promise.all([
          getHomeDir(),
          getVolumes(),
          getQuickAccess(),
          favoritesLoad().catch(() => null),
        ]);
        setHomePath(home);
        setVolumes(vols);
        setQuickAccess(qa);
        setFavorites(favs ?? []);
        // v0.46 冷启动路径（安装版右键「用 R-Dir 打开」/ CLI 参数 / Finder Open With）：
        // 带路径启动按参数开标签（目录直达，文件开父目录并选中），跳过会话恢复
        let launchEntries: { path: string; isDir: boolean }[] = [];
        if (isTauri()) {
          try {
            launchEntries = await launchPathsTake();
          } catch {
            /* web 模式或旧后端无此命令：静默走会话恢复 */
          }
        }
        if (launchEntries.length > 0) {
          const tabsToOpen = launchEntries.map((ent) => {
            const dir = ent.isDir ? ent.path : parentPath(ent.path);
            if (!ent.isDir) pendingSelectRef.current = [ent.path];
            return makeTab(dir);
          });
          setTabs(tabsToOpen);
          setActiveId(tabsToOpen[tabsToOpen.length - 1].id);
        } else {
          // 会话恢复（v0.3.0）：有保存的布局则恢复，否则默认家目录
          const layout = await sessionLoad().catch(() => null);
          if (layout && layout.tabs && layout.tabs.length > 0) {
            await restoreSession(layout);
          } else {
            const tab = makeTab(home);
            setTabs([tab]);
            setActiveId(tab.id);
          }
        }
        // v0.14：从磁盘恢复标签配置（localStorage 被清空时的可靠备份）
        const disk = await loadPrefsFromDisk();
        if (disk) {
          mergeDiskPrefs(disk);
          setTagNames(loadTagNames());
          setFileTags(loadFileTags());
          setCustomQuick(loadCustomQuick());
          setEntryAliases(loadEntryAliases());
        } else {
          // 磁盘尚无备份：把本地现有配置回写一份
          flushPrefsToDisk();
        }
      } catch (e) {
        console.error("启动失败", e);
      }
    })();
    sftp.refresh();
  }, [sftp.refresh]);

  const goBack = useCallback(() => {
    if (!activePane || activePane.histIndex <= 0) return;
    patchPane(activePane.id, {
      ...patchForHistoryEntry(activePane.history[activePane.histIndex - 1]),
      histIndex: activePane.histIndex - 1,
    });
  }, [activePane, patchPane]);

  /** 退出标签视图：操作指定 pane（不一定是 activePane），回到 history 里最后一个非 tags:// 的真实目录 */
  const exitTagViewForPane = useCallback(
    (paneId: number) => {
      const pane = activeTab?.panes?.[paneId];
      if (!pane) return;
      let idx = pane.histIndex;
      while (idx >= 0 && pane.history[idx].match(VIRTUAL_TAG_RE)) {
        idx--;
      }
      if (idx < 0) {
        patchPane(paneId, { tagId: undefined, gitView: undefined });
        return;
      }
      const target = pane.history[idx];
      patchPane(paneId, {
        path: target,
        title: basename(target),
        tagId: undefined,
        histIndex: idx,
        selection: [],
      });
    },
    [tabs, patchPane],
  );

  const goForward = useCallback(() => {
    if (!activePane || activePane.histIndex >= activePane.history.length - 1) return;
    patchPane(activePane.id, {
      ...patchForHistoryEntry(activePane.history[activePane.histIndex + 1]),
      histIndex: activePane.histIndex + 1,
    });
  }, [activePane, patchPane]);

  /** 最近一次写盘的会话内容签名（sessionSignature）：自动保存脏检查用 */
  const lastSessionSigRef = useRef<string | null>(null);
  /** 退出流程置位后停用自动保存：避免「不保存并退出」清除会话后定时器又写回去 */
  const sessionAutosaveOffRef = useRef(false);

  /** 立即保存会话布局：Ctrl+S 主动保存 / 退出前保存 / 崩溃恢复自动保存共用。
   *  成功后记录签名供脏检查；silent 模式（自动保存）不弹提示不打扰。 */
  const saveSessionNow = useCallback(
    async (opts?: { silent?: boolean }) => {
      const sig = sessionSignature(tabsRef.current, activeIdRef.current);
      try {
        await sessionSave(serializeSession(tabsRef.current, activeIdRef.current));
        lastSessionSigRef.current = sig;
        if (!opts?.silent) flashClipboardTip(t("会话已保存"));
      } catch (e) {
        if (!opts?.silent) showError(t("保存会话失败：{msg}", { msg: String(e) }));
      }
    },
    [flashClipboardTip, showError],
  );

  // 崩溃恢复自动保存（v0.34）：每 15s 比对会话签名，布局有变化才写盘
  // （session.json 原子写，见后端 session_save）。窗口隐藏（最小化/切走）时立即补存，
  // 意外中断（崩溃 / 断电 / 强杀）后下次启动可恢复最近布局，不再依赖「保存并退出」。
  useEffect(() => {
    const saveIfChanged = () => {
      if (sessionAutosaveOffRef.current) return;
      const sig = sessionSignature(tabsRef.current, activeIdRef.current);
      if (sig === lastSessionSigRef.current) return;
      void saveSessionNow({ silent: true });
    };
    const timer = window.setInterval(saveIfChanged, 15000);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveIfChanged();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [saveSessionNow]);

  /** 退出：保存当前会话布局后退出进程（exit 兜底，避免 destroy 链路挂起）。
   *  v0.23 先 allow_exit 放行 Rust 侧 ExitRequested 拦截，否则 prevent_exit 会拦住 exit(0) */
  const handleExitWithSave = useCallback(async () => {
    sessionAutosaveOffRef.current = true;
    await saveSessionNow({ silent: true });
    await allowExit().catch(() => {});
    await exit(0).catch(() => getCurrentWindow().destroy());
  }, [saveSessionNow]);

  /** 退出：不保存，清除已保存会话后退出进程。
   *  自动保存会持续更新 session.json，必须显式清除，下次启动才回到默认布局。 */
  const handleExitNoSave = useCallback(async () => {
    sessionAutosaveOffRef.current = true;
    await sessionClear().catch(() => {});
    await allowExit().catch(() => {});
    await exit(0).catch(() => getCurrentWindow().destroy());
  }, []);

  // 拦截窗口关闭 → 询问是否保存会话（v0.3.0）
  useEffect(() => {
    // 浏览器（web 模式）无窗口可关：getCurrentWindow() 是同步调用，无
    // __TAURI_INTERNALS__ 时在返回 Promise 前即抛 TypeError——下面的 .catch
    // 兜不住同步异常，会崩掉整棵组件树（React 无错误边界 → 白屏）
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested((e) => {
        e.preventDefault();
        // v0.60 Win+E 常驻：关闭 = 隐藏到托盘，避免热键随进程退出而失效
        if (residentModeRef.current) {
          void getCurrentWindow().hide();
          return;
        }
        setCloseDialogOpen(true);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {
        /* 环境不支持时按默认直接关闭 */
      });
    return () => {
      unlisten?.();
    };
  }, []);

  // v0.60 常驻模式状态（Win+E 开启时关闭窗口隐藏到托盘）；设置页切换后经事件刷新
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const refresh = () => {
      shellModeStatus()
        .then((s) => {
          if (disposed) return;
          residentModeRef.current = s.supported && s.winE;
        })
        .catch(() => {});
    };
    refresh();
    let un: (() => void) | undefined;
    void listen("shell-mode://changed", refresh).then((u) => {
      un = u;
    });
    return () => {
      disposed = true;
      un?.();
    };
  }, []);

  // v0.23 应用级退出（macOS ⌘Q / Dock 退出）被 Rust 侧拦截后转发到这里，
  // 与窗口 X 关闭共用同一个确认对话框
  useEffect(() => {
    let un: (() => void) | undefined;
    void listen("app-exit-requested", () => {
      setCloseDialogOpen(true);
    }).then((u) => {
      un = u;
    });
    return () => un?.();
  }, []);

  // v0.21.1 退出询问的对话框级快捷键（仅 closeDialogOpen 时挂载，避免与全局键位冲突）：
  // Esc=取消 / Ctrl+S(或 ⌘S)=保存并退出 / Ctrl+C=不保存。capture 阶段拦截，
  // 压制全局 keymap 分发（否则 Esc 会顺带清空文件选中）。
  useModalLayer("quitConfirm", 70, closeDialogOpen);
  // v0.65 更新进度层：最高层，安装期间屏蔽底层弹层快捷键
  useModalLayer("updateProgress", 80, !!updateInstall);
  useEffect(() => {
    if (!closeDialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      // 栈顶仲裁：更高层弹层（如密码框）打开时让位，避免一次 Esc 关多层
      if (!isTopModalLayer("quitConfirm")) return;
      const key = e.key.toLowerCase();
      const save = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && key === "s";
      const noSave = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && key === "c";
      if (e.key === "Escape" || save || noSave) {
        e.preventDefault();
        e.stopPropagation();
        if (save) void handleExitWithSave();
        else if (noSave) void handleExitNoSave();
        else setCloseDialogOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [closeDialogOpen, handleExitWithSave, handleExitNoSave]);

  const goUp = useCallback(async () => {
    if (!activePane) return;
    try {
      const parent = await parentDir(activePane.path);
      if (parent !== activePane.path) navigate(parent);
    } catch {
      /* 已在根目录 */
    }
  }, [activePane, navigate]);

  const refresh = useCallback(() => {
    if (activePane) refreshPane(activePane.id);
  }, [activePane, refreshPane]);

  // 标签页操作
  const newTab = useCallback((path?: string) => {
    const target = path ?? activePane?.path ?? homePath;
    const m = target.match(VIRTUAL_TAG_RE);
    const pane = makePane(target);
    if (m) pane.tagId = m[1];
    const tab: TabState = {
      id: nextTabId++,
      title: m ? tagTitle(m[1]) : pane.title,
      root: { type: "pane", paneId: pane.id },
      activePane: pane.id,
      panes: { [pane.id]: pane },
    };
    setTabs((ts) => [...ts, tab]);
    setActiveId(tab.id);
    setSettingsActive(false);
  }, [activePane, homePath]);

  // v0.46 系统打开转发：目录 → 新标签；文件 → 父目录新标签并选中
  //（pendingSelectRef 由该窗格条目加载完成时消费，与粘贴后定位同机制）
  const openOsPaths = useCallback(
    (entries: { path: string; is_dir: boolean }[]) => {
      for (const ent of entries) {
        if (ent.is_dir) {
          newTab(ent.path);
        } else {
          pendingSelectRef.current = [ent.path];
          newTab(parentPath(ent.path));
        }
      }
    },
    [newTab],
  );
  useEffect(() => {
    openOsHandlerRef.current = openOsPaths;
  }, [openOsPaths]);

  const closeTab = useCallback(
    (id: number) => {
      setTabs((ts) => {
        if (ts.length <= 1) return ts;
        const idx = ts.findIndex((t) => t.id === id);
        const target = ts[idx];
        if (target) {
          const closed = closedTabsRef.current;
          closed.push({ tab: stripClosedTab(target), index: idx });
          if (closed.length > 20) closed.shift();
          // v0.7：关闭被分享的标签 → 自动停止其目录分享
          const dirs = new Set<string>();
          for (const pane of Object.values(target.panes)) {
            if (pane.path && !pane.path.startsWith("sftp://") && !pane.path.startsWith("http")) {
              dirs.add(pane.path);
            }
          }
          dirs.forEach((d) => void shareStopByDir(d));
        }
        const next = ts.filter((t) => t.id !== id);
        if (id === activeId) {
          const neighbor = next[Math.max(0, idx - 1)];
          setActiveId(neighbor.id);
        }
        return next;
      });
    },
    [activeId],
  );

  const selectTab = useCallback((id: number) => {
    setActiveId(id);
    setSettingsActive(false);
  }, []);

  // keep-alive LRU：激活即置顶，超 KEEP_ALIVE_MAX 淘汰最久未用的标签树
  useEffect(() => {
    setKeptTabIds((prev) => {
      const next = [activeId, ...prev.filter((id) => id !== activeId)];
      return next.length > KEEP_ALIVE_MAX ? next.slice(0, KEEP_ALIVE_MAX) : next;
    });
  }, [activeId]);

  /** 右键标签重命名：空串恢复自动标题 */
  const renameTab = useCallback((id: number, title: string) => {
    setTabs((ts) =>
      ts.map((t) => (t.id === id ? { ...t, customTitle: title || undefined } : t)),
    );
  }, []);

  // ==================== 标签收藏（收藏夹面板数据源） ====================

  /** 收藏变更统一落盘（变更频率低，直接整文件原子写） */
  const persistFavorites = useCallback(
    (next: TabFavorite[]) => {
      setFavorites(next);
      favoritesSave(next).catch((e) => showError(t("保存收藏夹失败：{msg}", { msg: String(e) })));
    },
    [showError],
  );

  /** 收藏指定标签（标签右键 / 面板「收藏当前标签页」）：名称取自定义标题或自动标题，重名加序号 */
  const addFavorite = useCallback(
    (tabId: number) => {
      const tab = tabsRef.current.find((x) => x.id === tabId);
      if (!tab) return;
      const name = dedupeName(
        tab.customTitle ?? tab.title,
        favorites.map((f) => f.name),
      );
      const now = new Date().toISOString();
      persistFavorites([
        ...favorites,
        { id: crypto.randomUUID(), name, createdAt: now, updatedAt: now, tab: serializeSessionTab(tab) },
      ]);
      flashClipboardTip(t("已收藏「{name}」", { name }));
    },
    [t, favorites, persistFavorites, flashClipboardTip],
  );

  /** 重命名收藏（重名自动加序号；只动元数据，updatedAt 反映快照新鲜度故不变） */
  const renameFavorite = useCallback(
    (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      persistFavorites(
        favorites.map((f) =>
          f.id === id
            ? {
                ...f,
                name: dedupeName(
                  trimmed,
                  favorites.filter((x) => x.id !== id).map((x) => x.name),
                ),
              }
            : f,
        ),
      );
    },
    [favorites, persistFavorites],
  );

  /** 删除收藏：一键直删不再二次确认（收藏是可随手重建的轻量对象，确认框徒增点击），
   *  删除后中央轻提示反馈。标签页本身不受影响。 */
  const removeFavorite = useCallback(
    (id: string) => {
      const fav = favorites.find((f) => f.id === id);
      if (!fav) return;
      persistFavorites(favorites.filter((f) => f.id !== id));
      flashClipboardTip(t("已删除收藏「{name}」", { name: fav.name }), 1400);
    },
    [t, favorites, persistFavorites, flashClipboardTip],
  );

  /** 用当前活动标签的布局覆盖收藏快照（名称与创建时间不变） */
  const updateFavorite = useCallback(
    (id: string) => {
      if (!activeTab) return;
      persistFavorites(
        favorites.map((f) =>
          f.id === id
            ? { ...f, updatedAt: new Date().toISOString(), tab: serializeSessionTab(activeTab) }
            : f,
        ),
      );
      flashClipboardTip(t("收藏已更新为当前布局"));
    },
    [t, activeTab, favorites, persistFavorites, flashClipboardTip],
  );

  /** 打开收藏：按快照重建一个新标签页并激活（不动现有标签）。
   *  活动窗格由 listDir effect 加载；其余本地窗格并发手动加载；SFTP 窗格只显示连接提示。 */
  const openFavorite = useCallback(
    (id: string) => {
      const fav = favorites.find((f) => f.id === id);
      if (!fav) return;
      const { tab } = buildTabFromSnapshot(fav.tab);
      setTabs((ts) => [...ts, tab]);
      setActiveId(tab.id);
      setSettingsActive(false);
      for (const p of Object.values(tab.panes)) {
        if (p.path.startsWith("sftp://")) continue;
        if (p.id === tab.activePane) continue; // 活动窗格由 listDir effect 加载
        void loadPaneNow(p.id, p.path);
      }
    },
    [favorites, loadPaneNow],
  );

  const cycleTab = useCallback(
    (delta: number) => {
      if (tabs.length === 0) return;
      const idx = tabs.findIndex((t) => t.id === activeId);
      const next = tabs[(Math.max(0, idx) + delta + tabs.length) % tabs.length];
      setActiveId(next.id);
      setSettingsActive(false);
    },
    [tabs, activeId],
  );

  const jumpTab = useCallback(
    (n: number) => {
      const t = tabs[n - 1];
      if (t) {
        setActiveId(t.id);
        setSettingsActive(false);
      }
    },
    [tabs],
  );

  const reopenTab = useCallback(() => {
    const rec = closedTabsRef.current.pop();
    if (!rec) return;
    setTabs((ts) => {
      const next = [...ts];
      next.splice(Math.min(rec.index, next.length), 0, rec.tab);
      return next;
    });
    setActiveId(rec.tab.id);
    setSettingsActive(false);
    // 入栈时 entries 已清空：活动窗格由 listDir effect 自动重载，其余窗格在此补加载。
    // SFTP 窗格已由 stripClosedTab 重置为 sftpPrompt，不自动连接。
    for (const p of Object.values(rec.tab.panes)) {
      if (p.path.startsWith("sftp://")) continue;
      if (p.id === rec.tab.activePane) continue;
      if (p.tagId || VIRTUAL_TAG_RE.test(p.path)) continue;
      void loadPaneNow(p.id, p.path);
    }
  }, [loadPaneNow]);

  /** 关闭被分享的标签时停止其目录分享（closeTab 与批量关闭共用） */
  const stopTabShares = useCallback((target: TabState) => {
    const dirs = new Set<string>();
    for (const pane of Object.values(target.panes)) {
      if (pane.path && !pane.path.startsWith("sftp://") && !pane.path.startsWith("http")) {
        dirs.add(pane.path);
      }
    }
    dirs.forEach((d) => void shareStopByDir(d));
  }, []);

  /** 记录被批量关闭的标签进「恢复关闭的标签」栈（保留最近 20 条）。
   *  在事件处理阶段用 tabsRef 读取最新标签，避免在 setTabs updater 里做副作用
   *  被 StrictMode 双调用重复入栈。 */
  const recordClosedTabs = useCallback(
    (ids: number[]) => {
      const cur = tabsRef.current;
      for (const id of ids) {
        const index = cur.findIndex((t) => t.id === id);
        const tab = cur[index];
        if (!tab) continue;
        const closed = closedTabsRef.current;
        closed.push({ tab: stripClosedTab(tab), index });
        if (closed.length > 20) closed.shift();
        stopTabShares(tab);
      }
    },
    [stopTabShares],
  );

  /** 关闭除 keepId 以外的所有标签（右键标签菜单） */
  const closeOtherTabs = useCallback(
    (keepId: number) => {
      const cur = tabsRef.current;
      if (cur.length <= 1 || !cur.some((t) => t.id === keepId)) return;
      recordClosedTabs(cur.filter((t) => t.id !== keepId).map((t) => t.id));
      setTabs((ts) => {
        const kept = ts.find((t) => t.id === keepId);
        return kept ? [kept] : ts;
      });
      setActiveId(keepId);
    },
    [recordClosedTabs],
  );

  /** 关闭 id 右侧的所有标签（右键标签菜单） */
  const closeTabsToRight = useCallback(
    (id: number) => {
      const cur = tabsRef.current;
      const idx = cur.findIndex((t) => t.id === id);
      if (idx < 0 || idx >= cur.length - 1) return;
      recordClosedTabs(cur.slice(idx + 1).map((t) => t.id));
      setTabs((ts) => {
        const i = ts.findIndex((t) => t.id === id);
        return i < 0 ? ts : ts.slice(0, i + 1);
      });
      // 若活动标签落在被关闭的右侧区间，回落到 id
      setActiveId((prev) => (cur.slice(0, idx + 1).some((t) => t.id === prev) ? prev : id));
    },
    [recordClosedTabs],
  );

  // 列表操作（作用于指定 pane）
  const select = useCallback((paneId: number, entry: FileEntry, additive: boolean) => {
    setTabs((ts) => {
      let changed = false;
      const next = ts.map((t) => {
        const pane = t.panes[paneId];
        if (!pane) return t;
        const cur = pane.selection;
        if (!additive && cur.length === 1 && cur[0] === entry.path) return t;
        let selection: string[];
        if (additive) {
          selection = cur.includes(entry.path)
            ? cur.filter((p) => p !== entry.path)
            : [...cur, entry.path];
        } else {
          selection = [entry.path];
        }
        changed = true;
        return { ...t, panes: { ...t.panes, [paneId]: { ...pane, selection } } };
      });
      return changed ? next : ts;
    });
  }, []);

  const selectRange = useCallback((paneId: number, paths: string[]) => {
    setTabs((ts) => {
      let changed = false;
      const next = ts.map((t) => {
        const pane = t.panes[paneId];
        if (!pane) return t;
        const cur = pane.selection;
        if (cur.length === paths.length && cur.every((p, i) => p === paths[i])) return t;
        changed = true;
        return { ...t, panes: { ...t.panes, [paneId]: { ...pane, selection: paths } } };
      });
      return changed ? next : ts;
    });
  }, []);

  const clearSelection = useCallback((paneId: number) => {
    setTabs((ts) => {
      let changed = false;
      const next = ts.map((t) => {
        const pane = t.panes[paneId];
        if (!pane) return t;
        if (pane.selection.length === 0) return t;
        changed = true;
        return { ...t, panes: { ...t.panes, [paneId]: { ...pane, selection: [] } } };
      });
      return changed ? next : ts;
    });
  }, []);

  /** v0.67 大图标图片双击/回车：切到该窗格并选中条目，打开只含图片的大图查看器 */
  const openImageViewer = useCallback(
    (paneId: number, entry: FileEntry) => {
      setActivePane(paneId);
      selectRange(paneId, [entry.path]);
      setBrowseImagesOnly(true);
      setBrowseOpen(true);
    },
    [setActivePane, selectRange],
  );

  /** 全选指定 pane（遵循隐藏文件开关） */
  const selectAllIn = useCallback(
    (paneId: number) => {
      const pane = tabs
        .flatMap((t) => Object.values(t.panes))
        .find((p) => p.id === paneId);
      if (!pane) return;
      const visible = showHidden
        ? pane.entries
        : pane.entries.filter((e) => !e.name.startsWith("."));
      selectRange(paneId, visible.map((e) => e.path));
    },
    [tabs, showHidden, selectRange],
  );

  /** 反向选择指定 pane（遵循隐藏文件开关） */
  const invertSelectionIn = useCallback(
    (paneId: number) => {
      const pane = tabs
        .flatMap((t) => Object.values(t.panes))
        .find((p) => p.id === paneId);
      if (!pane) return;
      const visible = showHidden
        ? pane.entries
        : pane.entries.filter((e) => !e.name.startsWith("."));
      const sel = new Set(pane.selection);
      selectRange(
        paneId,
        visible.filter((e) => !sel.has(e.path)).map((e) => e.path),
      );
    },
    [tabs, showHidden, selectRange],
  );

  /** 内容搜索/文件名搜索结果打开：跳转到文件所在目录并选中 */
  const openSearchResult = useCallback(
    (dir: string, filePath: string) => {
      if (!activePane) return;
      if (activePane.path === dir) {
        selectRange(activePane.id, [filePath]);
      } else {
        pendingSelectRef.current = [filePath];
        navigate(dir);
      }
    },
    [activePane, navigate, selectRange],
  );

  /** 搜索面板内联重命名完成：刷新正显示该目录的所有窗格，并定位选中新条目 */
  const handleSearchRenamed = useCallback(
    (oldPath: string, newPath: string) => {
      const parent = parentPath(oldPath);
      tabs
        .flatMap((t) => Object.values(t.panes))
        .filter((p) => p.path === parent)
        .forEach((p) => refreshPane(p.id));
      pendingSelectRef.current = [newPath];
    },
    [tabs, refreshPane],
  );

  /** 标签视图中打开条目：目录直接进入（脱离标签视图），文件定位所在目录并选中 */
  const openTagFile = useCallback(
    async (path: string) => {
      try {
        const kind = await statPath(path);
        if (kind === "dir" || kind === "symlink") {
          navigate(path);
        } else {
          openSearchResult(parentOf(path), path);
        }
      } catch {
        openSearchResult(parentOf(path), path);
      }
    },
    [navigate, openSearchResult],
  );

  /** 用系统关联程序打开文件（按扩展名 / 协议）；http 走浏览器，sftp 先经
   *  ensureLocalCopy 下载到打开临时目录（v0.37 起目录可在设置中更改）。
   *  本地文件经 open_local_file：exe/bat/cmd 以父目录为 cwd 启动（资源管理器双击
   *  语义），其余走同一 ShellExecute 实现 */
  const openFileExternal = useCallback(
    (path: string) => {
      if (path.startsWith("http://") || path.startsWith("https://")) {
        apiOpenExternal(path).catch((e) => showError(t("打开 URL 失败：{msg}", { msg: String(e) })));
        return;
      }
      const remote = path.startsWith("sftp://");
      ensureLocalCopy(path)
        .then((local) => apiOpenLocalFile(local))
        .catch((e) => showError(remote ? t("远程打开失败：{msg}", { msg: String(e) }) : t("打开失败：{msg}", { msg: String(e) })));
    },
    [ensureLocalCopy, showError],
  );

  /** 在激活窗格中定位条目：目录直接进入，文件跳转所在目录并选中（搜索结果右键/双击用） */
  const revealPath = useCallback(
    (path: string, isDir: boolean) => {
      if (isDir) navigate(path);
      else openSearchResult(parentPath(path), path);
    },
    [navigate, openSearchResult],
  );

  const openEntry = useCallback(
    (paneId: number, entry: FileEntry) => {
      navDebugPush("open", `${entry.is_dir ? "dir" : "file"} ${entry.path}`);
      /** 应用内导航到目录条目（is_dir 与「符号链接指向目录」共用） */
      const gotoDir = () => {
        // 目标 pane 导航
        setTabs((ts) =>
          ts.map((t) => {
            const pane = t.panes[paneId];
            if (!pane || pane.path === entry.path) return t;
            const history = [...pane.history.slice(0, pane.histIndex + 1), entry.path];
            const updated = {
              ...pane,
              path: entry.path,
              title: basename(entry.path),
              history,
              histIndex: history.length - 1,
              selection: [],
            };
            const title = t.activePane === paneId ? updated.title : t.title;
            return { ...t, panes: { ...t.panes, [paneId]: updated }, title };
          }),
        );
      };
      if (entry.is_dir) {
        navDebugPush("gotoDir", entry.path);
        gotoDir();
        return;
      }
      if (entry.is_symlink) {
        // linux/mac 符号链接：后端 DirEntry.metadata 不穿透链接，指向目录的链接
        // is_dir=false、is_symlink=true，此前落入「系统打开」既不跳转也无反馈。
        // 探测目标类型分流：目录链接应用内直接路径跳转（read_dir 跟随目录链接，
        // 同标签视图 openTagFile 的处理）；文件链接/断链维持系统默认打开。
        statPath(entry.path)
          .then((kind) => (kind === "dir" ? gotoDir() : openFileExternal(entry.path)))
          .catch(() => openFileExternal(entry.path));
        return;
      }
      // v0.54 压缩包查看插件：zip/tar 系双击应用内浏览——小（≤16MB）内嵌预览栏
      // （tar 只读），大开浏览窗口；rar/7z 与插件停用时维持系统关联打开
      if (pluginArchive && browsableArchiveOf(entry.name)) {
        if (entry.size <= ARCHIVE_INLINE_MAX_BYTES) {
          // 预览栏内容跟随焦点窗格主选中：把该 zip 设为选中并拉出预览栏
          setTabs((ts) =>
            ts.map((t) => {
              const pane = t.panes[paneId];
              if (!pane) return t;
              return { ...t, panes: { ...t.panes, [paneId]: { ...pane, selection: [entry.path] } } };
            }),
          );
          if (!previewPrefs.enabled || !previewPrefs.expanded) {
            updatePreviewPrefs({ enabled: true, expanded: true });
          }
          return;
        }
        setZipBrowseReq({ path: entry.path });
        return;
      }
      openFileExternal(entry.path);
    },
    [openFileExternal, pluginArchive, previewPrefs.enabled, previewPrefs.expanded, updatePreviewPrefs],
  );

  const copyPath = useCallback((path: string) => {
    navigator.clipboard?.writeText(path).catch(() => {});
  }, []);

  // M1 文件操作

  /** 最近一次复制/剪切发起的系统剪贴板同步（写入 + 快照）。粘贴前等它落地：否则可能
   *  读到写入前的旧文件列表，把刚复制的内容误判成「别的应用动过」 */
  const clipboardSyncRef = useRef<Promise<unknown>>(Promise.resolve());

  /** 应用内复制/剪切：置应用内剪贴板，并与系统剪贴板对齐（v0.64.1）——本地路径写进
   *  系统剪贴板（供其他应用粘贴），随后给系统文件列表拍快照存进 sysKey；粘贴时重读
   *  比对，判断期间是否有别的应用复制/剪切过（lib/clipboard-source.ts） */
  const stageClipboard = useCallback(
    (op: ClipOp, list: string[]) => {
      commitClipboard({ op, paths: list });
      clipboardSyncRef.current = (async () => {
        // 远程路径（SFTP/NFS）系统剪贴板放不下：不写入，只拍快照
        if (list.every((p) => !isSftpPath(p) && !isNfsPath(p))) {
          // best-effort：写失败不影响应用内粘贴
          await clipboardWriteFiles(list, op === "cut").catch(() => {});
        }
        const key = systemClipboardKey(await clipboardReadFiles().catch(() => null));
        // 期间已被新一轮复制/剪切或粘贴改写：不回写旧快照
        const cur = clipboardRef.current;
        if (cur && cur.op === op && cur.sysKey === undefined && samePathList(cur.paths, list)) {
          commitClipboard({ ...cur, sysKey: key });
        }
      })();
    },
    [commitClipboard],
  );

  const doCopy = useCallback(
    (paneId?: number, paths?: string[]) => {
      const p = paneId !== undefined ? paneId : activePane?.id;
      const list = paths ?? activePane?.selection ?? [];
      if (p === undefined || list.length === 0) return;
      stageClipboard("copy", list);
      flashClipboardTip(t("已复制"), 900, "copy");
    },
    [activePane, flashClipboardTip, stageClipboard],
  );

  const doCut = useCallback(
    (paneId?: number, paths?: string[]) => {
      const p = paneId !== undefined ? paneId : activePane?.id;
      const list = paths ?? activePane?.selection ?? [];
      if (p === undefined || list.length === 0) return;
      stageClipboard("cut", list);
      flashClipboardTip(t("已剪切"), 900, "cut");
    },
    [activePane, flashClipboardTip, stageClipboard],
  );

  /** 弹出冲突裁决弹窗，等待用户完成全部裁决；返回方案或 null（停止） */
  const promptConflicts = useCallback(
    (conflicts: TransferConflict[]) =>
      new Promise<ResolutionPlan | null>((resolve) => {
        conflictResolver.current = resolve;
        setConflictReq(conflicts);
      }),
    [],
  );

  const finishConflicts = useCallback((plan: ResolutionPlan | null) => {
    setConflictReq(null);
    const resolve = conflictResolver.current;
    conflictResolver.current = null;
    resolve?.(plan);
  }, []);

  /**
   * 带冲突裁决的复制/移动。先扫描同名冲突，弹窗收集裁决，再执行。
   * 返回 null 表示用户「停止」或无需操作。
   *
   * v0.28.0 目录复制语义（仅 copy）：
   * - 跨目录（目标 ≠ 源父目录，如另一窗格/另一文件夹）复制目录 → 同名冲突一律**覆盖**，不再逐条询问；
   * - 同目录复制（目标 = 源父目录，含 Ctrl+D 原位副本）遇同名目录 → 三选一询问：
   *   「覆盖」递归合并进原目录 / 「新增目录」按 `name (2)` 建议名新建副本 / 取消则跳过这些目录（其余条目照常）。
   * 文件冲突（含目录 vs 文件类型冲突）仍走冲突裁决弹窗。
   */
  const runTransfer = useCallback(
    async (
      op: "copy" | "move",
      paths: string[],
      dest: string,
    ): Promise<{ created?: string[]; moved?: [string, string][] } | null> => {
      const [conflicts, dups] = await Promise.all([
        scanConflicts(paths, dest),
        op === "copy" && paths.every((p) => !isSftpPath(p) && !isNfsPath(p))
          ? scanDirDuplicates(paths, dest).catch(() => [] as DirDuplicate[])
          : Promise.resolve([] as DirDuplicate[]),
      ]);
      let plan: ResolutionPlan = {};
      let execPaths = paths;
      if (op === "copy") {
        const scheme = pathScheme(dest);
        /** 冲突条目所属的顶层源路径（conflict.src 在某顶层 src 的子树内） */
        const topOf = (src: string): string => {
          let best = src;
          let bestLen = -1;
          for (const p of paths) {
            if (p === src || scheme.under(src, p) !== null) {
              if (p.length > bestLen) {
                best = p;
                bestLen = p.length;
              }
            }
          }
          return best;
        };
        const dupTops = new Set(dups.map((d) => d.src));
        /** 冲突分拣：目录复制覆盖 / 其余进裁决弹窗 / 同名目录重复由「新增目录」接管 */
        const remaining: TransferConflict[] = [];
        for (const c of conflicts) {
          const top = topOf(c.src);
          if (dupTops.has(top)) continue; // 顶层同名目录 → 新增目录问题统一接管（改名后子树无冲突）
          const topDest = scheme.join(dest, basename(top));
          const drilled = (scheme.under(c.dest, topDest) ?? "") !== "";
          const isSameDir = scheme.under(parentPath(top), dest) === "";
          if (!isSameDir && (drilled || c.srcKind === "dir")) {
            // 跨目录复制目录 → 覆盖
            plan[c.dest] = { action: "overwrite" };
          } else {
            remaining.push(c);
          }
        }
        // 同目录复制遇同名目录 → 询问：覆盖（递归合并）/ 新增目录（`name (2)`）/ 取消跳过
        if (dups.length > 0) {
          const names = dups.map((d) => basename(d.src));
          const preview =
            names.slice(0, 5).join("、") +
            (names.length > 5 ? ` ${t("等 {n} 项", { n: dups.length })}` : "");
          const choice = await appConfirmChoice({
            title: t("目标已存在同名文件夹"),
            message: t("当前目录已存在同名文件夹：{preview}\n\n「覆盖」保留原文件夹，递归覆盖其中的同名内容；「新增目录」复制为自动命名的新文件夹（如「xx (2)」）；取消则跳过这些文件夹。", { preview }),
            confirmLabel: t("新增目录"),
            altLabel: t("覆盖"),
          });
          if (choice === "cancel") {
            // 取消 → 整体跳过这些同名目录（连同其子树）
            const skip = new Set(dups.map((d) => d.src));
            execPaths = paths.filter((p) => !skip.has(p));
          } else if (choice === "alt") {
            // 覆盖：dir→dir 的 overwrite 在后端即递归合并，子树内同名文件按覆盖处理
            for (const d of dups) {
              plan[scheme.join(dest, basename(d.src))] = { action: "overwrite" };
            }
          } else {
            for (const d of dups) {
              plan[scheme.join(dest, basename(d.src))] = { action: "rename", name: d.suggest };
            }
          }
        }
        if (remaining.length > 0) {
          const decision = await promptConflicts(remaining);
          if (!decision) return null;
          plan = { ...plan, ...decision };
        }
      } else if (conflicts.length > 0) {
        const decision = await promptConflicts(conflicts);
        if (!decision) return null;
        plan = decision;
      }
      // 任务面板行标题：登记「复制/移动 {src} 到 {dest}」展示名（任务 id 只随事件帧
      // 下发，面板侧按 phase+首帧 FIFO 配对，见 pendingTaskMetaRef）
      const srcName =
        execPaths.length === 1
          ? basename(execPaths[0])
          : t("{name} 等 {n} 项", { name: basename(execPaths[0]), n: execPaths.length });
      registerTaskMeta(op, srcName, basename(dest));
      if (op === "move") {
        return { moved: await moveEntriesPlan(execPaths, dest, plan) };
      }
      if (execPaths.length === 0) return { created: [] };
      return { created: await copyEntriesPlan(execPaths, dest, plan) };
    },
    [promptConflicts, appConfirmChoice, registerTaskMeta],
  );

  /** 删除文件夹确认弹窗 */
  const [confirmDelete, setConfirmDelete] = useState<{
    paneId: number;
    paths: string[];
    /** 参与统计与展示的条目（缺失的路径合成占位条目） */
    entries: FileEntry[];
  } | null>(null);

  /** v0.16 属性弹窗：右键「属性」选中的条目（目录递归统计大小） */
  const [propertiesEntries, setPropertiesEntries] = useState<FileEntry[] | null>(null);

  /** v0.52 批量改名：窗格 + 打开时多选快照（dirPath/dirEntries 渲染时从窗格现取） */
  const [batchRenameReq, setBatchRenameReq] = useState<{ paneId: number; entries: FileEntry[] } | null>(null);

  /** v0.17 差异比对窗口：左右两个本地目录 */
  const [diffTarget, setDiffTarget] = useState<{
    tabId: number;
    left: string;
    right: string;
    leftPane: number;
    rightPane: number;
  } | null>(null);

  // ==================== v0.19 文本比较（任意两文件 / git diff 解析） ====================

  /** 文本比较窗口来源 */
  const [textDiffSource, setTextDiffSource] = useState<TextDiffSource | null>(null);
  /** 比较基准（跨窗格全局状态，与应用内剪贴板同模式；不随会话保存） */
  const [compareBase, setCompareBase] = useState<{
    path: string;
    name: string;
    tabId: number;
    paneId: number;
  } | null>(null);
  /** 「与另一文件比较…」选择器：当前基准侧条目 */
  const [comparePickFor, setComparePickFor] = useState<FileEntry | null>(null);
  /** Git Diff 粘贴导入对话框 */
  const [gitDiffOpen, setGitDiffOpen] = useState(false);
  /** v0.19 设/清基准的状态栏右下角瞬时提示 */
  const [compareBaseHint, setCompareBaseHint] = useState<string | null>(null);
  const compareBaseHintTimer = useRef<number | null>(null);
  const showCompareBaseHint = useCallback((text: string) => {
    setCompareBaseHint(text);
    if (compareBaseHintTimer.current) window.clearTimeout(compareBaseHintTimer.current);
    compareBaseHintTimer.current = window.setTimeout(() => setCompareBaseHint(null), 2600);
  }, []);

  const openTextDiff = useCallback(
    (left: string, right: string, leftLabel?: string, rightLabel?: string) => {
      setTextDiffSource({ kind: "files", left, right, leftLabel, rightLabel });
    },
    [],
  );

  const handleSetCompareBase = useCallback(
    (entry: FileEntry, paneId: number) => {
      if (compareBase && compareBase.path === entry.path) {
        setCompareBase(null);
        showCompareBaseHint("已清除比较基准");
        return;
      }
      const tabId = tabsRef.current.find((t) => !!t.panes[paneId])?.id ?? -1;
      setCompareBase({ path: entry.path, name: entry.name, tabId, paneId });
      showCompareBaseHint(t("已设为比较基准：{name}", { name: entry.name }));
    },
    [compareBase, showCompareBaseHint],
  );

  const handleClearCompareBase = useCallback(() => {
    setCompareBase(null);
    showCompareBaseHint("已清除比较基准");
  }, [showCompareBaseHint]);

  const handleCompareWithBase = useCallback(
    (entry: FileEntry) => {
      if (!compareBase) {
        showError(t("未设置比较基准：请先在另一个文件上右键「设为比较基准」"));
        return;
      }
      if (compareBase.path === entry.path) {
        showError(t("与基准是同一个文件，无需比较"));
        return;
      }
      openTextDiff(compareBase.path, entry.path, compareBase.name, entry.name);
    },
    [compareBase, showError, openTextDiff],
  );

  const handleCompareSelected = useCallback(
    (paths: [string, string]) => {
      const base = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
      openTextDiff(paths[0], paths[1], base(paths[0]), base(paths[1]));
    },
    [openTextDiff],
  );

  /** 选择器候选窗格：所有窗格当前目录的文件（读内存列表，零 IO） */
  const comparePickPanes = useMemo<ComparePickPane[]>(() => {
    if (!comparePickFor) return [];
    const out: ComparePickPane[] = [];
    for (const t of tabs) {
      for (const pid of collectPaneIds(t.root)) {
        const p = t.panes[pid];
        if (!p || p.tagId) continue;
        out.push({
          key: `${t.id}:${pid}`,
          title: t.customTitle ?? t.title,
          path: p.path,
          files: p.entries
            .filter((e) => !e.is_dir && e.path !== comparePickFor.path)
            .map((e) => ({ name: e.name, path: e.path })),
        });
      }
    }
    return out;
  }, [tabs, comparePickFor]);

  // ==================== v0.18 同步浏览 + 实时比对面板 ====================

  /** 链接状态（不随会话保存，D8）：开启即记录两侧锚点，随导航实时重算比对。
   *  v0.25.1 按标签保存：每个标签各自开关、互不影响，活动标签的链接驱动
   *  镜像/比对/状态栏/结果模态。旧实现是全局单例 + tabId 锚定，切到其他标签后
   *  开关仍显示开启但实际只对原标签生效（显示与行为不一致）。 */
  const [syncLinks, setSyncLinks] = useState<Record<number, SyncLink>>({});
  const syncLinksRef = useRef<Record<number, SyncLink>>({});
  syncLinksRef.current = syncLinks;
  /** 活动标签的链接 */
  const syncLink = activeTab ? (syncLinks[activeTab.id] ?? null) : null;
  const syncLinkRef = useRef<SyncLink | null>(null);
  syncLinkRef.current = syncLink;
  /** 实时比对运行状态（seq 丢弃过期响应） */
  const [syncRun, setSyncRun] = useState<{
    status: "running" | "done" | "cancelled" | "error";
    entries: DiffEntry[] | null;
    error?: string;
  } | null>(null);
  const syncSeqRef = useRef(0);
  const syncDiffIdRef = useRef<string | null>(null);
  /** v0.18.2 结果模态开关(状态栏段/Ctrl+Shift+X) */
  const [syncResultsOpen, setSyncResultsOpen] = useState(false);

  /** 断开指定标签的链接（toggle 的 off 分支与结果模态「断开链接」共用） */
  const unlinkSync = useCallback((tabId: number) => {
    setSyncLinks((ls) => {
      if (!(tabId in ls)) return ls;
      const next = { ...ls };
      delete next[tabId];
      return next;
    });
  }, []);

  /** v0.18 开启/断开同步比对：要求活动标签恰好两个路径窗格（排除 http 与标签视图）。
   *  v0.25.1 只影响当前标签，其他标签各自的链接不动 */
  const toggleSyncDiff = useCallback(() => {
    if (!activeTab) return;
    if (syncLinksRef.current[activeTab.id]) {
      unlinkSync(activeTab.id);
      // v0.21.1 开/断开同步比对给中央提示（状态栏 pill 太小，新用户难发现）
      flashClipboardTip(t("已断开同步比对"), 1200);
      return;
    }
    const panes = collectPaneIds(activeTab.root)
      .map((id) => activeTab.panes[id])
      .filter((p): p is NonNullable<typeof p> => !!p && !p.tagId && !isHttpPath(p.path));
    if (panes.length !== 2) {
      showError(t("同步比对需要当前标签恰好两个路径窗格"));
      return;
    }
    setSyncLinks((ls) => ({
      ...ls,
      [activeTab.id]: {
        tabId: activeTab.id,
        leftPaneId: panes[0].id,
        rightPaneId: panes[1].id,
        leftRoot: panes[0].path,
        rightRoot: panes[1].path,
      },
    }));
    flashClipboardTip(
      t("已开启同步比对：左右窗格联动导航（{combo} 查看结果）", {
        combo: isMac ? "⌘+⇧+X" : "Ctrl+Shift+X",
      }),
      2400,
    );
  }, [activeTab, unlinkSync, showError, flashClipboardTip]);

  /** 链接的两个窗格与其对齐状态（窗格被关闭时为 null，由下方 effect 断链） */
  const syncPanes = (() => {
    if (!syncLink) return null;
    const tab = tabs.find((t) => t.id === syncLink.tabId);
    const lp = tab?.panes[syncLink.leftPaneId];
    const rp = tab?.panes[syncLink.rightPaneId];
    if (!tab || !lp || !rp) return null;
    return { tab, lp, rp, alignment: computeAlignment(syncLink, lp.path, rp.path) };
  })();

  /** 任一标签的链接窗格不存在（关窗格/关标签）→ 移除该标签的链接 */
  useEffect(() => {
    const stale = Object.values(syncLinks).filter((l) => {
      const t = tabs.find((x) => x.id === l.tabId);
      return !t || !(l.leftPaneId in t.panes) || !(l.rightPaneId in t.panes);
    });
    if (stale.length === 0) return;
    setSyncLinks((ls) => {
      const next = { ...ls };
      for (const l of stale) delete next[l.tabId];
      return next;
    });
  }, [tabs, syncLinks]);
  /** 断链时取消在途比对、清空面板状态并关闭结果模态 */
  useEffect(() => {
    if (syncLink) return;
    const id = syncDiffIdRef.current;
    if (id) {
      syncDiffIdRef.current = null;
      void cancelDiff(id).catch(() => {});
    }
    setSyncRun(null);
    setSyncResultsOpen(false);
  }, [syncLink]);

  /** 镜像跟随（方案 A1）：监听链接窗格路径变化（覆盖地址栏/侧栏/前进后退/双击定位等一切导航入口）。
   *  一侧变化 → 探测对侧同名相对目录：成功则跟随（推对侧历史）；失败则未对齐（对侧原地，D3）。 */
  const mirrorPrevRef = useRef<{
    link: SyncLink | null;
    left: string | null;
    right: string | null;
  }>({ link: null, left: null, right: null });
  useEffect(() => {
    const link = syncLink;
    const tab = link ? tabs.find((t) => t.id === link.tabId) : undefined;
    const lp = link ? tab?.panes[link.leftPaneId] : undefined;
    const rp = link ? tab?.panes[link.rightPaneId] : undefined;
    const st = mirrorPrevRef.current;
    if (!link || !lp || !rp) {
      mirrorPrevRef.current = { link, left: lp?.path ?? null, right: rp?.path ?? null };
      return;
    }
    if (st.link !== link) {
      // 链接建立/交换/改锚点：仅重置基线，不触发跟随
      mirrorPrevRef.current = { link, left: lp.path, right: rp.path };
      return;
    }
    const leftMoved = st.left !== null && lp.path !== st.left;
    const rightMoved = st.right !== null && rp.path !== st.right;
    mirrorPrevRef.current = { link, left: lp.path, right: rp.path };
    if (leftMoved === rightMoved) return;
    const side: LinkSide = leftMoved ? "left" : "right";
    const movedPath = leftMoved ? lp.path : rp.path;
    const rel = relOf(link, side, movedPath);
    if (rel === null) return; // 一侧越出锚点子树：不镜像，面板横幅提示
    const otherSide: LinkSide = side === "left" ? "right" : "left";
    const candidate = mirrorPath(link, otherSide, rel);
    const otherPath = otherSide === "left" ? lp.path : rp.path;
    if (candidate === otherPath) return; // 已对齐（镜像回声自检，防自激）
      void listDir(candidate)
        .then((entries) => {
          // 该标签的链接已被断开/交换/改锚（对象身份变化）→ 丢弃过期跟随
          if (syncLinksRef.current[link.tabId] !== link) return;
          const otherId = otherSide === "left" ? link.leftPaneId : link.rightPaneId;
        setTabs((ts) =>
          ts.map((t) => {
            if (!(otherId in t.panes)) return t;
            const pane = t.panes[otherId];
            const same = pane.path === candidate;
            const history = same
              ? pane.history
              : [...pane.history.slice(0, pane.histIndex + 1), candidate];
            const updated = {
              ...pane,
              path: candidate,
              title: basename(candidate),
              history,
              histIndex: history.length - 1,
              selection: [],
              entries,
              loading: false,
              error: null,
            };
            const title = t.activePane === otherId ? updated.title : t.title;
            return { ...t, panes: { ...t.panes, [otherId]: updated }, title };
          }),
        );
      })
      .catch(() => {
        // 对侧无同名目录：未对齐，对侧停在原地（D3），面板回退共同层
      });
  }, [tabs, syncLink]);

  /** 实时比对管线：任一链接窗格 path/refreshKey 变化 → 防抖 120ms → 取消在途 → 重算（D2 关键：
   *  边浏览边比对，比对只针对当前对齐层/共同层，层级按两侧后端能力钳制） */
  useEffect(() => {
    if (!syncPanes) return;
    // 传输（上传/下载/复制/移动/压缩）进行中挂起比对：拖拽上传后的窗格刷新
    // 不再让面板反复闪「比对中…」，传输结束（syncKick）后统一比对一轮
    if (transferActiveRef.current) return;
    const { leftDir, rightDir } = syncPanes.alignment;
    const level = maxDiffLevelFor(leftDir, rightDir);
    const caseSensitive = loadDiffCaseSensitive();
    const mtimeToleranceMs = loadDiffMtimeTolerance() * 1000;
    let disposed = false;
    const timer = window.setTimeout(() => {
      if (disposed) return;
      const prevId = syncDiffIdRef.current;
      if (prevId) void cancelDiff(prevId).catch(() => {});
      const seq = ++syncSeqRef.current;
      const id = `syncdiff-${Date.now()}-${seq}`;
      syncDiffIdRef.current = id;
      setSyncRun({ status: "running", entries: null });
      diffDirs(id, leftDir, rightDir, level, caseSensitive, mtimeToleranceMs)
        .then((outcome) => {
          if (disposed || seq !== syncSeqRef.current) return;
          setSyncRun(
            outcome.cancelled
              ? { status: "cancelled", entries: outcome.entries }
              : { status: "done", entries: outcome.entries },
          );
        })
        .catch((e) => {
          if (disposed || seq !== syncSeqRef.current) return;
          setSyncRun({ status: "error", entries: null, error: String(e) });
        });
    }, 120);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    syncLink,
    syncPanes?.lp.path,
    syncPanes?.lp.refreshKey,
    syncPanes?.rp.path,
    syncPanes?.rp.refreshKey,
    syncKick,
  ]);

  /** 程序化导航任意窗格（面板按钮用）：加载条目 + 推历史 + 激活 */
  const gotoPane = useCallback(
    async (paneId: number, path: string) => {
      let entries: FileEntry[];
      try {
        entries = await listDir(path);
      } catch (e) {
        showError(t("无法进入 {path}：{msg}", { path, msg: String(e) }));
        return;
      }
      setTabs((ts) =>
        ts.map((t) => {
          if (!(paneId in t.panes)) return t;
          const pane = t.panes[paneId];
          const same = pane.path === path;
          const history = same
            ? pane.history
            : [...pane.history.slice(0, pane.histIndex + 1), path];
          const updated = {
            ...pane,
            path,
            title: basename(path),
            history,
            histIndex: history.length - 1,
            selection: [],
            entries,
            loading: false,
            error: null,
          };
          const title = t.activePane === paneId ? updated.title : t.title;
          return { ...t, activePane: paneId, panes: { ...t.panes, [paneId]: updated }, title };
        }),
      );
    },
    [showError],
  );

  /** [重新对齐]：两侧各跳回链接锚点 */
  const realignSync = useCallback(() => {
    const link = syncLinkRef.current;
    if (!link) return;
    void gotoPane(link.leftPaneId, link.leftRoot).then(() =>
      gotoPane(link.rightPaneId, link.rightRoot),
    );
  }, [gotoPane]);

  /** [交换左右]：交换链接的左右方位后重算 */
  const swapSyncSides = useCallback(() => {
    const link = syncLinkRef.current;
    if (!link) return;
    setSyncLinks((ls) => {
      if (ls[link.tabId] !== link) return ls;
      return {
        ...ls,
        [link.tabId]: {
          tabId: link.tabId,
          leftPaneId: link.rightPaneId,
          rightPaneId: link.leftPaneId,
          leftRoot: link.rightRoot,
          rightRoot: link.leftRoot,
        },
      };
    });
  }, []);

  /** [返回对齐]：wanderer 跳到对侧当前位置在其根下的镜像 */
  const returnToAlignment = useCallback(() => {
    const link = syncLinkRef.current;
    if (!link) return;
    const tab = tabsRef.current.find((t) => t.id === link.tabId);
    if (!tab) return;
    const lp = tab.panes[link.leftPaneId];
    const rp = tab.panes[link.rightPaneId];
    if (!lp || !rp) return;
    const a = computeAlignment(link, lp.path, rp.path);
    if (a.state !== "diverged" || !a.missingSide) return;
    const wSide = a.missingSide;
    const oSide: LinkSide = wSide === "left" ? "right" : "left";
    const oPath = oSide === "left" ? lp.path : rp.path;
    const rel = relOf(link, oSide, oPath);
    if (rel === null) return;
    const wPaneId = wSide === "left" ? link.leftPaneId : link.rightPaneId;
    void gotoPane(wPaneId, mirrorPath(link, wSide, rel));
  }, [gotoPane]);

  /** [在对侧新建并进入]：在缺失侧逐级创建目录后进入（本特性唯一的远程写入点，D6） */
  const createMissingAndEnter = useCallback(async () => {
    const link = syncLinkRef.current;
    if (!link) return;
    const tab = tabsRef.current.find((t) => t.id === link.tabId);
    if (!tab) return;
    const lp = tab.panes[link.leftPaneId];
    const rp = tab.panes[link.rightPaneId];
    if (!lp || !rp) return;
    const a = computeAlignment(link, lp.path, rp.path);
    if (a.state !== "diverged" || !a.missing || !a.missingSide) return;
    const wSide = a.missingSide; // wanderer：该目录已存在的一侧
    const oSide: LinkSide = wSide === "left" ? "right" : "left";
    const fullRel = a.layer ? `${a.layer}/${a.missing}` : a.missing;
    const target = mirrorPath(link, oSide, fullRel);
    if (!backendCaps(backendKind(target)).canMkdir) {
      showError(t("该后端不支持创建目录"));
      return;
    }
    // 共同层在对侧已存在，只需逐级创建缺失段
    let parent = mirrorPath(link, oSide, a.layer);
    try {
      for (const seg of a.missing.split("/")) {
        const created = isSftpPath(parent)
          ? await sftpMkdir(parent, seg)
          : isNfsPath(parent)
            ? await nfsMkdir(parent, seg)
            : await createDir(parent, seg);
        parent = created || pathScheme(target).join(parent, seg);
      }
    } catch (e) {
      showError(t("在对侧创建目录失败：{msg}", { msg: String(e) }));
      return;
    }
    await gotoPane(oSide === "left" ? link.leftPaneId : link.rightPaneId, target);
  }, [showError, gotoPane]);

  /** 行内标注：仅当窗格正处比对层时传入（未对齐时 wanderer 更深层不标）。
   *  依赖取原始值 + useMemo：syncPanes 每次渲染都是新对象，直接依赖会击穿 PaneView 的 memo。 */
  const lpPath = syncPanes?.lp.path;
  const rpPath = syncPanes?.rp.path;
  const alignLeftDir = syncPanes?.alignment.leftDir;
  const alignRightDir = syncPanes?.alignment.rightDir;
  const syncMarks: Record<number, DiffMarkMap> = useMemo(() => {
    if (
      !syncLink ||
      lpPath === undefined ||
      rpPath === undefined ||
      !syncRun ||
      syncRun.status !== "done" ||
      !syncRun.entries
    ) {
      return {};
    }
    const marks = marksFromOutcome(syncRun.entries);
    const out: Record<number, DiffMarkMap> = {};
    if (lpPath === alignLeftDir) out[syncLink.leftPaneId] = marks;
    if (rpPath === alignRightDir) out[syncLink.rightPaneId] = marks;
    return out;
  }, [syncLink, syncRun, lpPath, rpPath, alignLeftDir, alignRightDir]);
  /** 表头链接标识：链接窗格的方位 */
  const syncBadges: Record<number, LinkSide> = useMemo(
    () => (syncLink ? { [syncLink.leftPaneId]: "left", [syncLink.rightPaneId]: "right" } : {}),
    [syncLink],
  );
  /** 「在对侧新建并进入」是否可用：对侧后端 canMkdir */
  const canCreateMissing = (() => {
    if (!syncPanes || syncPanes.alignment.state !== "diverged") return false;
    const a = syncPanes.alignment;
    if (!a.missing || !a.missingSide) return false;
    const oSide: LinkSide = a.missingSide === "left" ? "right" : "left";
    const fullRel = a.layer ? `${a.layer}/${a.missing}` : a.missing;
    const target = syncLink ? mirrorPath(syncLink, oSide, fullRel) : "";
    return backendCaps(backendKind(target)).canMkdir;
  })();
  /** 状态栏摘要:差异数(status !== same 的条目) */
  const syncDiffCount = syncRun?.entries
    ? syncRun.entries.reduce((n, e) => (e.status !== "same" ? n + 1 : n), 0)
    : 0;

  /** v0.18 差异窗口双击定位：在对应窗格进入父目录并选中该条目 */
  const locateFromDiff = useCallback(
    (side: "left" | "right", path: string, isDir: boolean) => {
      if (!diffTarget) return;
      const tabId = diffTarget.tabId;
      const paneId = side === "left" ? diffTarget.leftPane : diffTarget.rightPane;
      const dir = isDir ? path : parentPath(path);
      setActiveId(tabId);
      setTabs((ts) =>
        ts.map((t) => {
          if (t.id !== tabId) return t;
          const pane = t.panes[paneId];
          if (!pane) return t;
          const sameDir = pane.path === dir;
          const history = sameDir
            ? pane.history
            : [...pane.history.slice(0, pane.histIndex + 1), dir];
          const updated = {
            ...pane,
            path: dir,
            title: basename(dir),
            history,
            histIndex: history.length - 1,
            selection: isDir ? [] : [path],
            ...(sameDir ? {} : { entries: [], loading: true }),
          };
          const title = t.activePane === paneId ? updated.title : t.title;
          return {
            ...t,
            activePane: paneId,
            panes: { ...t.panes, [paneId]: updated },
            title,
          };
        }),
      );
    },
    [diffTarget],
  );

  /** 文件标签（path → tagId[]，持久化） */
  const [fileTags, setFileTags] = useState<FileTags>(() => loadFileTags());
  // 自定义标签名（v0.6.4 右键重命名）
  const [tagNames, setTagNames] = useState<TagNames>(() => loadTagNames());
  const renameTag = useCallback((tagId: string, label: string) => {
    setTagNames((prev) => {
      const next = { ...prev, [tagId]: label.trim() };
      saveTagNames(next);
      return next;
    });
  }, []);
  // v0.28.0 用户新增的自定义标签（预设之上，总数上限 MAX_TAGS）
  const [customTags, setCustomTags] = useState<TagDef[]>(() => loadCustomTags());
  const tags = useMemo(() => allTags(customTags), [customTags]);

  /** v0.39 标签虚拟视图 → 芯片本色：活动窗格停在 tags:// 页的 tab，按标签色着色
   *  （TabBar tagColors prop；随 tabs/tags 变化重算，普通页签不在表内走原色相轮）。
   *  v0.66 Git 视图同理吃 Git 琥珀识别色，并带 GitBranch 图标（tabIcons）。 */
  const tabTagColors = useMemo(() => {
    const m: Record<number, string> = {};
    for (const tab of tabs) {
      const pane = tab.panes[tab.activePane];
      if (gitViewOf(pane)) {
        m[tab.id] = GIT_TAB_COLOR;
        continue;
      }
      const mt = pane?.path.match(VIRTUAL_TAG_RE);
      if (!mt) continue;
      const def = tags.find((d) => d.id === mt[1]);
      if (def) m[tab.id] = def.color;
    }
    return m;
  }, [tabs, tags]);
  /** v0.66 Git 视图页签：活动窗格是 Git 视图的 tab → 标题前挂 GitBranch 图标 */
  const tabGitIcons = useMemo(() => {
    const m: Record<number, ReactNode> = {};
    for (const tab of tabs) {
      if (gitViewOf(tab.panes[tab.activePane])) {
        m[tab.id] = <GitBranch className="h-3.5 w-3.5 shrink-0" />;
      }
    }
    return m;
  }, [tabs]);
  const addTag = useCallback(
    (def: TagDef): boolean => {
      if (customTags.length + TAG_DEFS.length >= MAX_TAGS) {
        showError(t("标签最多 {n} 个（含预设），已达上限", { n: MAX_TAGS }));
        return false;
      }
      setCustomTags((prev) => {
        const next = [...prev, def];
        saveCustomTags(next);
        return next;
      });
      return true;
    },
    [customTags, showError],
  );
  const tagsFullHint = useCallback(
    () => showError(t("标签最多 {n} 个（含预设），已达上限", { n: MAX_TAGS })),
    [showError],
  );
  /** v0.44.0 收缩态点远程服务器：图标无名称、无分组、无区分度 → 居中提示先展开（附当前快捷键） */
  const collapsedServerHint = useCallback(
    () =>
      showInfo(
        t("展开侧边栏后查看远程服务器（{key}）", {
          key: formatBinding(bindingOf(ACTIONS.find((a) => a.id === "toggleSidebar")!)),
        }),
      ),
    [showInfo],
  );
  /** v0.44.0 打开远程临时目录（侧边栏固定入口）：目录可能尚未创建（从未打开过远程
   *  文件 / 从未中转）——先确保存在（已存在报 EXISTS 忽略）再导航 */
  const openRemoteTemp = useCallback(
    async (path: string) => {
      await createDir(parentPath(path), basename(path)).catch(() => {});
      navigate(path);
    },
    [navigate],
  );
  /** 自定义快捷访问（持久化）；上限 10 个（v0.28.0），加满后提醒 */
  const [customQuick, setCustomQuick] = useState<string[]>(() => loadCustomQuick());
  const toggleQuick = useCallback(
    (path: string) => {
      setCustomQuick((prev) => {
        if (!prev.includes(path) && prev.length >= MAX_QUICK) {
          showError(t("快速访问最多添加 {n} 个，已达上限", { n: MAX_QUICK }));
          return prev;
        }
        const next = prev.includes(path)
          ? prev.filter((p) => p !== path)
          : [...prev, path];
        saveCustomQuick(next);
        return next;
      });
    },
    [showError],
  );
  /** v0.46 右键菜单显隐配置（通用窗口模式文件右键；快捷链接默认隐藏，设置 → 右键菜单） */
  const [menuCfg, setMenuCfg] = useState<MenuConfig>(() => loadMenuConfig());
  const updateMenuCfg = useCallback((next: MenuConfig) => {
    setMenuCfg(next);
    saveMenuConfig(next);
  }, []);
  /** v0.46 快捷链接：创建快捷方式（同级）/ 发送到桌面；完成后刷新落点目录的窗格 */
  const doCreateShortcuts = useCallback(
    (paths: string[], toDesktop: boolean) => {
      createShortcuts(paths, toDesktop, t("链接"))
        .then((res) => {
          const dirs = new Set<string>();
          for (const c of res.created) dirs.add(parentPath(c));
          for (const d of dirs) {
            tabs
              .flatMap((tb) => Object.values(tb.panes))
              .filter((p) => p.path === d)
              .forEach((p) => refreshPane(p.id));
          }
          showInfo(t("已创建 {n} 个快捷方式", { n: res.created.length }));
        })
        .catch((e) => showError(terr(String(e))));
    },
    [t, tabs, refreshPane, showInfo, showError],
  );
  /** v0.31.1 条目显示别名（只读后端条目在标签视图/快捷访问里的"改名"落点，持久化） */
  const [entryAliases, setEntryAliases] = useState<EntryAliases>(() => loadEntryAliases());
  const setEntryAlias = useCallback((path: string, label: string) => {
    setEntryAliases((prev) => {
      const v = label.trim();
      const next = { ...prev };
      // 改回与本名相同 / 清空 = 删除别名
      if (!v || v === entryDisplayName(path, {})) delete next[path];
      else next[path] = v;
      saveEntryAliases(next);
      return next;
    });
  }, []);
  /** v0.14 显示文件扩展名（默认显示，持久化） */
  const [showExtensions, setShowExtensions] = useState<boolean>(() => loadShowExtensions());
  const toggleExtensions = useCallback(() => {
    setShowExtensions((v) => {
      const nv = !v;
      saveShowExtensions(nv);
      return nv;
    });
  }, []);

  /** v0.49 动画级别（雅=丝滑动效 / 素=瞬时历史行为；v0.52 开关回归设置面板
   *  「外观」区）：一份 state 写两处——
   *  documentElement.dataset.anim（CSS 侧含 Radix portal 弹层,必须挂文档根）+
   *  lib/anim 模块镜像（window 级监听器/命令式路径读不到 React 状态） */
  const [animLevel, setAnimLevelState] = useState<AnimLevel>(() => loadAnimLevel());
  /** 设置面板切换动画级别：落盘 + 交给上方 effect 同步根属性与模块镜像 */
  const changeAnimLevel = useCallback((v: AnimLevel) => {
    setAnimLevelState(v);
    saveAnimLevel(v);
  }, []);
  useEffect(() => {
    // 首挂同步镜像 + 根属性（loadAnimLevel 的初始值也要进 lib/anim 镜像）
    setAnimLevelRef(animLevel);
    document.documentElement.dataset.anim = animLevel;
  }, [animLevel]);

  /** v0.52 标签方案（详情列表的标签标记样式，圆点/竖条/药丸；仅详情列表生效） */
  const [tagScheme, setTagScheme] = useState<TagScheme>(() => loadTagScheme());
  const changeTagScheme = useCallback((v: TagScheme) => {
    setTagScheme(v);
    saveTagScheme(v);
  }, []);

  const toggleTag = useCallback((path: string, tagId: string) => {
    setFileTags((prev) => {
      const cur = prev[path] ?? [];
      const next = cur.includes(tagId)
        ? cur.filter((t) => t !== tagId)
        : [...cur, tagId];
      const t = { ...prev, [path]: next };
      if (next.length === 0) delete t[path];
      saveFileTags(t);
      return t;
    });
  }, []);

  /** 该标签下的所有文件路径（用于侧边栏计数与 TagView 列表） */
  const tagPaths = useCallback(
    (tagId: string): string[] =>
      Object.entries(fileTags)
        .filter(([, tags]) => tags.includes(tagId))
        .map(([p]) => p),
    [fileTags],
  );

  /** 拖放回调常驻 window/Tauri 监听，需要同步可读的最新标签表 */
  const fileTagsRef = useRef(fileTags);
  useEffect(() => {
    fileTagsRef.current = fileTags;
  }, [fileTags]);

  /** 标签投放：只追加，不移动/复制文件；重复项幂等。 */
  const assignTagPaths = useCallback(
    (tagId: string, paths: readonly string[]) => {
      const def = tags.find((t) => t.id === tagId);
      if (!def) return;
      const res = addPathsToTag(fileTagsRef.current, tagId, paths);
      if (res.added.length === 0 && res.already.length === 0) return;
      if (res.added.length > 0) {
        fileTagsRef.current = res.next;
        saveFileTags(res.next);
        setFileTags(res.next);
        showInfo(
          t("已添加 {n} 项到「{name}」", {
            n: res.added.length,
            name: tagLabel(def, tagNames),
          }),
        );
      } else {
        showInfo(t("所选项目已在「{name}」中", { name: tagLabel(def, tagNames) }));
      }
    },
    [tags, tagNames, showInfo, t],
  );

  /** 常驻拖放监听持有旧闭包：经 ref 读取最新的标签落盘与高亮函数 */
  const tagActionsRef = useRef({ assignTagPaths, setTagDropTarget });
  tagActionsRef.current = { assignTagPaths, setTagDropTarget };

  /**
   * 标签视图中重命名条目（v0.31：标签作用于文件夹后可就地改名本体）。
   * 改名后迁移 fileTags / 快捷访问 / 别名里指向旧本体/旧子路径的键——目录改名
   * 会让其下已打标签的子条目整体失效，不做迁移标签就"丢了"。
   *
   * v0.31.1：HTTP autoindex 是只读后端，本体改不了 → 改显示别名（标签视图与快捷访问同步显示）；
   * SFTP 条目先自动连接所属服务器（已保存凭据静默重连，否则弹连接/主密钥框）再改本体。
   */
  const renameTagEntry = useCallback(
    async (path: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      if (isHttpPath(path)) {
        if (trimmed === entryDisplayName(path, entryAliases)) return;
        setEntryAlias(path, trimmed);
        flashClipboardTip(t("已更新显示名（HTTP 目录为只读，不改远程本体）"), 1800);
        return;
      }
      if (trimmed === basename(path)) return;
      if (isSftpPath(path) && !(await sftp.ensureConnected(path))) return;
      try {
        const newPath = isSftpPath(path)
          ? await sftpRename(path, trimmed)
          : isNfsPath(path)
            ? await nfsRename(path, trimmed)
            : await renameEntry(path, trimmed);
        setFileTags((prev) => {
          const next: FileTags = {};
          let changed = false;
          for (const [k, v] of Object.entries(prev)) {
            const nk = remapPrefixedPath(k, path, newPath);
            if (nk !== k) changed = true;
            next[nk] = v;
          }
          if (changed) saveFileTags(next);
          return changed ? next : prev;
        });
        setCustomQuick((prev) => {
          let changed = false;
          const next = prev.map((k) => {
            const nk = remapPrefixedPath(k, path, newPath);
            if (nk !== k) changed = true;
            return nk;
          });
          if (changed) saveCustomQuick(next);
          return changed ? next : prev;
        });
        setEntryAliases((prev) => {
          const next: EntryAliases = {};
          let changed = false;
          for (const [k, v] of Object.entries(prev)) {
            const nk = remapPrefixedPath(k, path, newPath);
            if (nk !== k) changed = true;
            next[nk] = v;
          }
          if (changed) saveEntryAliases(next);
          return changed ? next : prev;
        });
        // 刷新正显示旧条目父目录的窗格
        const parent = parentPath(path);
        tabs
          .flatMap((t) => Object.values(t.panes))
          .filter((pane) => pane.path === parent)
          .forEach((pane) => refreshPane(pane.id));
      } catch (e) {
        showError(String(e));
      }
    },
    [tabs, refreshPane, showError, entryAliases, setEntryAlias, flashClipboardTip, sftp],
  );

  /** 撤销/重做栈：只记录可安全反向的操作 */
  const pushOp = useCallback((op: FileOp) => {
    setUndoStack((s) => [...s.slice(-49), op]);
    setRedoStack([]);
  }, []);

  /** 粘贴进行中标志：连续触发（连点/双入口）不再并发跑第二轮——
   *  两轮写同一目标时，后失败的一轮会破坏先成功的一轮的产物 */
  const pasteBusyRef = useRef(false);

  /** 最新一轮 doPasteInner 引用：包装层经它调用，避免稳定 useCallback 捕获过期状态 */
  const doPasteLatestRef = useRef<
    (paneId?: number, destDir?: string) => Promise<void> | null
  >(null);

  /** 包装层（对外暴露的 doPaste）：防重入 + 转发到最新实现。
   *  destDir 缺省 = 窗格当前目录；树形列表右键子目录 / 选中子目录粘贴时传入该目录。 */
  const doPaste = useCallback(async (paneId?: number, destDir?: string) => {
    if (pasteBusyRef.current) return;
    pasteBusyRef.current = true;
    pasteActiveRef.current = true;
    pasteProgressSeenRef.current = false;
    try {
      await doPasteLatestRef.current?.(paneId, destDir);
    } finally {
      pasteActiveRef.current = false;
      pasteBusyRef.current = false;
    }
  }, []);

  const doPasteInner = useCallback(
    async (paneId?: number, destDir?: string) => {
      const pid = paneId ?? activePane?.id;
      if (pid === undefined) return;
      const pane = tabs
        .flatMap((t) => Object.values(t.panes))
        .find((p) => p.id === pid);
      if (!pane) return;
      const dest = destDir ?? pane.path;
      if (!dest) return;
      /** 落点是否就是窗格根目录：只有根目录粘贴才走「加载后选中新条目」的
       *  pendingSelect（嵌套子目录落点不在根 entries 里，残留 pending 会污染后续导航） */
      const destIsPaneRoot = trimSlash(dest) === trimSlash(pane.path);
      // 等本应用最近一次复制/剪切对系统剪贴板的写入/快照落地，再裁决来源
      await clipboardSyncRef.current;
      // 系统剪贴板与应用内剪贴板谁更新用谁（v0.64.1）：资源管理器 / Finder 里的复制、
      // 剪切要能粘进来。此前应用内剪贴板非空就完全不读系统剪贴板——外部刚复制的
      // 文件粘不进来，粘出来的是应用内上次记录的旧内容
      const sys = await clipboardReadFiles().catch(() => null);
      const source = resolvePasteSource(clipboardRef.current, sys);
      if (source.kind === "none") {
        // 此前静默返回，用户只看到「按了没反应」
        flashClipboardTip(t("剪贴板中没有可粘贴的文件"), 1200);
        return;
      }
      const op = source.op;
      const srcs = source.paths;
      // 系统剪贴板里有应用内没记录的内容：把应用内状态对齐过去——剪切置灰与之后的
      // 粘贴都以它为准（冲突弹窗「停止」等中途退出时两边仍一致）
      if (source.fresh) {
        const cur = clipboardRef.current;
        if (!cur || cur.op !== op || !samePathList(cur.paths, srcs)) {
          commitClipboard({ op, paths: srcs, sysKey: systemClipboardKey(sys) });
        }
      }
      const isCut = op === "cut";
      /** 系统剪贴板此刻就是这批源：外部剪切，或本应用复制/剪切时写入的镜像。移动完成后
       *  清空系统剪贴板——对齐资源管理器「剪切只粘一次」，避免残留指向已移走文件的失效
       *  剪切项（之后在资源管理器里粘贴会报找不到源文件） */
      const clearSystemAfterMove =
        isCut && !!sys && sys.paths.length > 0 && samePathList(sys.paths, srcs);
      const localSrcs = srcs.filter((p) => !isSftpPath(p) && !isNfsPath(p));
      const sftpSrcs = srcs.filter((p) => isSftpPath(p));
      const nfsSrcs = srcs.filter((p) => isNfsPath(p));
      const destIsSftp = isSftpPath(dest);
      const destIsNfs = isNfsPath(dest);
      /** 实际落点（含冲突改名后的路径）：粘贴完成后定位 + 选中 */
      const pasted: string[] = [];
      /** 本地 → SFTP 并发上传的失败项（其余成功后统一汇总报错） */
      const uploadFailures: { src: string; reason: unknown }[] = [];
      /** 剪切语义真删了源的源条目（本地 move / 同服务器 sftpMove / 覆盖合并删源）：
       *  粘贴收尾补刷源目录窗格用（见 refreshSourcePanes） */
      const movedFrom: string[] = [];
      /** 补刷源目录所在窗格：粘贴历来只刷目标窗格，跨目录/跨窗格剪切后源目录
       *  列表保持陈旧（watcher 的变更事件被自变更静默窗口吞掉，同签名只发一次
       *  不会再补）——按被移走条目的父目录匹配其余窗格。直接重读而非 refreshKey
       *  bump：非活动窗格的 bump 只在其被激活时才触发重读，可见的源窗格必须
       *  立即反映条目已移走（分屏剪切后马上就能看到，而不是切回去才更新） */
      const refreshSourcePanes = () => {
        if (movedFrom.length === 0) return;
        const srcParents = new Set(movedFrom.map((p) => trimSlash(parentPath(p))));
        for (const t of tabs) {
          for (const p of Object.values(t.panes)) {
            if (p.id === pid || !srcParents.has(trimSlash(p.path))) continue;
            void listDir(p.path)
              .then((entries) => {
                // 同步加载键（path:refreshKey 未变）：稍后激活该窗格时直接命中
                // 缓存早退，不再多读一轮
                loadedPaneKeysRef.current.set(p.id, `${p.path}:${p.refreshKey}`);
                setTabs((ts) =>
                  ts.map((t2) => {
                    const pp = t2.panes[p.id];
                    if (!pp) return t2;
                    return {
                      ...t2,
                      panes: { ...t2.panes, [p.id]: { ...pp, entries, loading: false, error: null } },
                    };
                  }),
                );
              })
              .catch(() => refreshPanes([p.id])); // 重读失败：退回激活时重读兜底
          }
        }
      };
      try {
        if (destIsSftp || destIsNfs) {
          // 目标远程：本地 → 远程上传；v0.44.0 SFTP → SFTP 经临时目录中转；
          // 其余双端远程组合（涉及 NFS）暂不支持
          const relaySrcs = destIsSftp ? sftpSrcs : [];
          const unsupported = sftpSrcs.length + nfsSrcs.length - relaySrcs.length;
          if (unsupported > 0) {
            showError(t("双端远程传输暂不支持"));
            if (localSrcs.length + relaySrcs.length === 0) return;
          }
          // 粘贴回源所在目录 = 远程复制到当前目录：中转回写同一路径毫无意义，
          // 且上传为截断写，中途失败会损坏源文件——跳过并沿用远程复制提示；
          // 全部被跳过时保留剪贴板（可换个目录再粘贴）
          const sameDir = relaySrcs.filter((s) => trimSlash(parentPath(s)) === trimSlash(dest));
          if (sameDir.length > 0) {
            showError(t("远程复制暂不支持（可拖拽到其他窗格）"));
            if (localSrcs.length === 0 && sameDir.length === relaySrcs.length) return;
          }
          // 冲突裁决（v0.48）：目标 SFTP 时先扫描同名冲突，顶层条目冲突（含同名
          // 目录的目录行，「覆盖」= 递归合并）弹 ConflictDialog 逐条裁决（覆盖/
          // 全部覆盖/改名/停止）；同名目录合并内部的下钻冲突按覆盖处理。与本地
          // 语义的有意分叉：本地跨目录复制目录静默合并不询问（v0.28.0），远程
          // 粘贴对目录合并问一次（保护强度倒挂——文件问了、目录里的文件反而不问
          // 就覆盖）。NFS 目标无扫描能力，维持原静默行为。
          const scanSrcs = destIsSftp
            ? [...localSrcs, ...relaySrcs.filter((s) => !sameDir.includes(s))]
            : [];
          // 剪切粘贴到同一台服务器：服务器端一次 rename_over（posix-rename）
          // 直接完成，不经临时目录中转，且 rename 天然删源——剪切语义真生效。
          // 跨服务器（或复制）仍走中转；authority id 与后端 pool_key 同构。
          // （提前到冲突扫描之前：目录行的「覆盖」裁决要据此改走中转合并）
          const destId = destIsSftp ? parseSftpAuthority(dest)?.id : undefined;
          const mvSrcs = new Set(
            isCut && destId
              ? relaySrcs.filter((s) => parseSftpAuthority(s)?.id === destId)
              : [],
          );
          const renameBySrc: Record<string, string> = {};
          const typeClashes: TransferConflict[] = [];
          /** 剪切 + 顶层目录行 + 「覆盖」裁决的源：posix-rename 无法覆盖非空
           *  目录，改走中转递归合并 + 删源（扫描块内填充，见下） */
          const mergeCutSrcs = new Set<string>();
          if (scanSrcs.length > 0) {
            const conflicts = await sftpScanConflicts(scanSrcs, dest);
            const { topLevel, drilled } = splitRemoteConflicts(conflicts, scanSrcs);
            let decision: ResolutionPlan | null = null;
            if (topLevel.length > 0) {
              decision = await promptConflicts(topLevel);
              if (!decision) return; // 用户「停止」：保留剪贴板，可换个目录再粘贴
              Object.assign(renameBySrc, remoteNamesFromPlan(topLevel, decision));
              // 剪切 + 目录 + 「覆盖」裁决：posix-rename 无法覆盖非空目录
              //（ENOTEMPTY，也不能先删目标——那会毁掉整棵目标树），改走中转
              // 递归合并（与复制路径的「覆盖=合并」语义一致），成功后删源保
              // 剪切语义。文件行不受影响（file→file 原子替换）。
              if (isCut) {
                for (const c of topLevel) {
                  if (
                    c.srcKind === "dir" &&
                    decision[c.dest]?.action === "overwrite" &&
                    mvSrcs.has(c.src)
                  ) {
                    mergeCutSrcs.add(c.src);
                  }
                }
              }
              // 类型冲突（文件 vs 目录）的「覆盖」先删目标再落盘——对齐本地
              // apply_file/apply_dir 的覆盖语义；否则远程 OPEN 截断 / mkdir 直接报服务器错误。
              // 删除统一在裁决之后执行（用户「停止」时不得先动手删目标）
              for (const c of topLevel) {
                if (c.srcKind !== c.destKind && decision[c.dest]?.action === "overwrite") {
                  typeClashes.push(c);
                }
              }
              // 用户自输改名可能撞目标已有条目（建议名保证唯一，自输名不保证）：
              // 对齐本地「改名目标已存在」的报错时机——传输开始前拦截，避免静默覆盖
              for (const newName of Object.values(renameBySrc)) {
                const target = dest.endsWith("/") ? dest + newName : `${dest}/${newName}`;
                const exists = await statPath(target).then(() => true).catch(() => false);
                if (exists) {
                  showError(t("改名目标已存在：{name}", { name: newName }));
                  return;
                }
              }
            }
            // 同名目录合并内部的类型冲突（下钻行）：顶层目录行获「覆盖」或无顶层
            // 行（防御）时预删除；顶层行「改名」→ 子树落新名（无冲突），下钻行
            // 全部作废——预删除不得动手，否则会误删用户选择不覆盖的原目录内容
            typeClashes.push(...drilledTypeClashes(drilled, topLevel, decision ?? {}));
            for (const c of typeClashes) {
              await sftpDelete([c.dest]);
            }
          }
          const finalName = (src: string) => renameBySrc[src] ?? basename(src);
          if (destIsSftp) {
            // 本地 → SFTP：顶层条目最多 5 路并发；单项失败不打断其余，结束后汇总报错
            const destLabel = basename(dest);
            const results = await mapWithConcurrency(
              localSrcs,
              SFTP_UPLOAD_CONCURRENCY,
              async (src) => {
                const taskId = nextSftpUploadTaskId();
                const uploadName = finalName(src);
                registerTaskMetaForId(taskId, "upload", uploadName, destLabel);
                await sftpUpload(src, dest, uploadName, taskId);
                return dest.endsWith("/") ? dest + uploadName : `${dest}/${uploadName}`;
              },
            );
            results.forEach((r, i) => {
              if (r.status === "fulfilled") pasted.push(r.value);
              else uploadFailures.push({ src: localSrcs[i], reason: r.reason });
            });
          } else {
            for (const src of localSrcs) {
              // NFS 后端不发传输帧，登记不消费也无副作用
              registerTaskMeta("upload", finalName(src), basename(dest));
              await nfsUpload(src, dest, basename(src));
              pasted.push(dest.endsWith("/") ? dest + finalName(src) : `${dest}/${finalName(src)}`);
            }
          }
          for (const src of relaySrcs) {
            if (sameDir.includes(src)) continue;
            // 顶层同名冲突已在上面裁决（改名/覆盖），此处按裁决名落盘。
            // 同服务器剪切默认走 rename_over 原子移动；剪切 + 目录 + 覆盖裁决
            // 的例外改走中转递归合并，成功后删源保剪切语义。
            if (mvSrcs.has(src) && !mergeCutSrcs.has(src)) {
              pasted.push(await sftpMove(src, dest, finalName(src)));
              movedFrom.push(src);
              continue;
            }
            pasted.push(await sftpRelay(src, dest, finalName(src)));
            if (mergeCutSrcs.has(src)) {
              await sftpDelete([src]);
              movedFrom.push(src);
            }
          }
          const relayedCount = relaySrcs.filter((s) => !sameDir.includes(s) && !mvSrcs.has(s)).length;
          if (relayedCount > 0 && isCut) {
            // 远程剪切（跨服务器部分）：中转按复制处理，不删源
            showError(t("远程剪切暂按复制处理（不删除源文件）"));
          }
        if (uploadFailures.length === 0) commitClipboard(null);
        if (pasted.length > 0) {
          // 有传输进度任务行时成功态已在面板内展示，不再另弹「已粘贴」气泡
          if (!pasteProgressSeenRef.current) flashClipboardTip(t("已粘贴"), 900, "paste");
          if (destIsPaneRoot) pendingSelectRef.current = pasted;
        }
          refreshSourcePanes();
          refreshPane(pid);
          if (uploadFailures.length > 0) reportSftpUploadFailures(uploadFailures);
          return;
        }
        // 目标本地
        // SFTP → 本地粘贴：同名冲突先弹 ConflictDialog 裁决（覆盖 / 全部覆盖 /
        // 改名 / 停止），与本地复制、远程粘贴一致；此前 overwrite=false 会静默
        // 追加 " (n)" 后缀，用户无法选择覆盖或改名。
        const destScheme = pathScheme(dest);
        const downloadRenameBySrc: Record<string, string> = {};
        const downloadOverwrite = new Set<string>();
        if (sftpSrcs.length > 0) {
          const conflicts = await sftpScanDownloadConflicts(sftpSrcs, dest);
          const { topLevel } = splitRemoteConflicts(conflicts, sftpSrcs);
          if (topLevel.length > 0) {
            const decision = await promptConflicts(topLevel);
            if (!decision) return; // 用户「停止」：保留剪贴板，可换个目录再粘贴
            Object.assign(downloadRenameBySrc, remoteNamesFromPlan(topLevel, decision));
            for (const c of topLevel) {
              if (decision[c.dest]?.action === "overwrite") downloadOverwrite.add(c.src);
            }
            // 自输改名可能撞本地已有条目（建议名保证唯一，自输名不保证）：
            // 对齐远程粘贴，传输开始前拦截，避免静默覆盖。
            for (const newName of Object.values(downloadRenameBySrc)) {
              const target = destScheme.join(dest, newName);
              const exists = await statPath(target).then(() => true).catch(() => false);
              if (exists) {
                showError(t("改名目标已存在：{name}", { name: newName }));
                return;
              }
            }
          }
        }
        for (const src of sftpSrcs) {
          const customName = downloadRenameBySrc[src];
          registerTaskMeta("download", customName ?? basename(src), basename(dest));
          const local = await sftpDownloadTo(dest, src, downloadOverwrite.has(src), customName);
          if (local) pasted.push(local);
        }
        for (const src of nfsSrcs) {
          const local = await nfsDownloadTo(dest, src);
          if (local) pasted.push(local);
        }
        if (localSrcs.length > 0) {
          const r = await runTransfer(isCut ? "move" : "copy", localSrcs, dest);
          if (r === null) return; // 用户「停止」：保留剪贴板，不清理
          if (r.moved) {
            pushOp({ kind: "move", pairs: r.moved, dest, srcPane: pid, destPane: pid });
            pasted.push(...r.moved.map(([, to]) => to));
            movedFrom.push(...r.moved.map(([from]) => from));
            // 剪切已消费：源已移走，清空系统剪贴板里的这批文件（与资源管理器行为一致）
            if (clearSystemAfterMove) void clipboardClearFiles().catch(() => {});
          } else if (r.created) {
            pushOp({
              kind: "copy",
              src: localSrcs,
              created: r.created,
              dest,
              srcPane: pid,
              destPane: pid,
            });
            pasted.push(...r.created);
          }
        }
        if (sftpSrcs.length + nfsSrcs.length > 0 && localSrcs.length === 0 && isCut) {
          // 纯远程剪切粘贴：v0.2 按复制处理（不删源）
          showError(t("远程剪切暂按复制处理（不删除源文件）"));
        }
        commitClipboard(null);
        if (pasted.length > 0) {
          // v0.53 粘贴完成发气泡；v0.65 起有传输进度任务行时由面板绿色成功态承担，
          // 无进度帧的瞬时路径（NFS / 同类 rename 等）仍用左下角气泡兜底
          if (!pasteProgressSeenRef.current) flashClipboardTip(t("已粘贴"), 900, "paste");
          if (destIsPaneRoot) {
            if (activePane && pid === activePane.id) {
              // 活动窗格：待列表刷新后定位选中（见目录加载 effect 的 pending 消费）
              pendingSelectRef.current = pasted;
            } else {
              // 非活动窗格兜底：直接写选中，条目在其被激活加载时仍然成立
              setTabs((ts) =>
                ts.map((t) => {
                  const pane = t.panes[pid];
                  if (!pane) return t;
                  return { ...t, panes: { ...t.panes, [pid]: { ...pane, selection: pasted } } };
                }),
              );
            }
          }
        }
        refreshSourcePanes();
        refreshPane(pid);
      } catch (e) {
        // 取消传输不算错误，收敛为轻提示；剪贴板保留可继续粘贴。
        // 真失败（覆盖被拒 / 源被占用…）走中央红色浮层——此前只有状态栏一行小字，
        // 还被 2 秒的传输完成帧盖住，用户以为「没反应」。
        showTransferError(e, localSrcs);
      }
    },
    [commitClipboard, activePane, tabs, refreshPane, refreshPanes, listDir, showError, showTransferError, pushOp, isSftpPath, runTransfer, promptConflicts, flashClipboardTip],
  );
  doPasteLatestRef.current = doPasteInner;

  /** 复制到当前目录（Duplicate） */
  const doDuplicate = useCallback(async () => {
    if (!activePane || activePane.selection.length === 0) return;
    const paneId = activePane.id;
    const dest = activePane.path;
    if (isSftpPath(dest) || isNfsPath(dest)) {
      showError(t("远程复制暂不支持（可拖拽到其他窗格）"));
      return;
    }
    try {
      const r = await runTransfer("copy", activePane.selection, dest);
      if (!r || !r.created) return; // 用户「停止」
      pushOp({
        kind: "copy",
        src: activePane.selection,
        created: r.created,
        dest,
        srcPane: paneId,
        destPane: paneId,
      });
      refreshPane(paneId);
    } catch (e) {
      showTransferError(e, activePane?.selection);
    }
  }, [activePane, refreshPane, showError, showTransferError, pushOp, runTransfer]);

  /** 跨窗格拖拽落盘：目标 pane 的路径执行复制/移动，源、目标均刷新 */
  /** 拖拽落盘核心（v0.27 从 doDropPaths 抽出）：dest 显式给定——跨窗格投放 =
   * 目标窗格当前目录；大图标「拖到文件夹上」= 被投放的文件夹路径。 */
  const transferPaths = useCallback(
    async (
      sourcePaneId: number,
      paths: string[],
      op: "copy" | "move",
      dest: string,
      refreshIds: number[],
      destPaneId: number,
    ) => {
      const srcIsSftp = paths.some(isSftpPath);
      const destIsSftp = isSftpPath(dest);
      const srcIsNfs = paths.some(isNfsPath);
      const destIsNfs = isNfsPath(dest);
      const srcIsHttp = paths.some(isHttpPath);
      const destIsHttp = isHttpPath(dest);
      try {
        // HTTP 为只读协议：远程间传输 / 上传一律拒绝
        if (srcIsHttp && destIsHttp) {
          showError(t("HTTP autoindex 为只读协议，不支持远程间传输"));
          return;
        }
        if (srcIsHttp && destIsSftp) {
          showError(t("HTTP → SFTP 暂不支持"));
          return;
        }
        if (srcIsHttp && destIsNfs) {
          showError(t("HTTP autoindex 为只读协议，不支持上传"));
          return;
        }
        if (!srcIsHttp && destIsHttp) {
          showError(t("HTTP autoindex 为只读协议，不支持上传"));
          return;
        }
        // HTTP → 本地：下载
        if (srcIsHttp) {
          for (const p of paths) {
            registerTaskMeta("download", basename(p), basename(dest));
            await httpDownloadTo(dest, p);
          }
          refreshPanes(refreshIds);
          return;
        }
        // v0.44.0 SFTP → SFTP：经远程临时目录中转（同服务器跨目录 / 跨服务器）。
        // 复制语义不删源；v0.46 同服务器 + Alt=移动 改为服务器端一次 rename（真移动）。
        // SFTP 写入为 FXF_TRUNC 静默覆盖，同本地→远程：先列目标目录，存在同名 →
        // 用户确认后才传
        if (srcIsSftp && destIsSftp) {
          // 投放到自身 / 源所在目录 = 无操作（回写同一路径还会因截断写在失败时损坏源）
          const relayPaths = paths.filter(
            (p) => trimSlash(p) !== trimSlash(dest) && trimSlash(parentPath(p)) !== trimSlash(dest),
          );
          if (relayPaths.length === 0) return;
          const existing = await listDir(dest).catch(() => [] as FileEntry[]);
          const destByName = new Map(existing.map((e) => [e.name, e] as const));
          const clashPaths = relayPaths.filter((p) => destByName.has(basename(p)));
          if (clashPaths.length > 0) {
            const message = await clashConfirmMessage(clashPaths, destByName, (p) =>
              listDir(parentPath(p)).then((es) => es.find((e) => e.name === basename(p))),
            );
            const ok = await appConfirm({
              title: t("覆盖上传"),
              message,
              confirmLabel: t("覆盖"),
              danger: true,
            });
            if (!ok) return;
          }
          // Alt=移动 且同一台服务器：服务器端 rename 直接完成（撞名确认已在上面）
          const destId = parseSftpAuthority(dest)?.id;
          const movePaths = new Set(
            op === "move" && destId
              ? relayPaths.filter((p) => parseSftpAuthority(p)?.id === destId)
              : [],
          );
          for (const p of relayPaths) {
            await (movePaths.has(p) ? sftpMove(p, dest, basename(p)) : sftpRelay(p, dest, basename(p)));
          }
          refreshPanes(refreshIds);
          return;
        }
        // 远程 ⇄ 远程：其余组合（涉及 NFS）暂不支持
        if ((srcIsSftp || srcIsNfs) && (destIsSftp || destIsNfs)) {
          showError(t("双端远程传输暂不支持"));
          return;
        }
        // 远程 → 本地：下载。与 本地→远程 对称：目标已有同名条目先确认，
        // 确认后直接覆盖（默认的自动改名 " (n)" 仅保留给粘贴流程）（v0.22.0）
        if ((srcIsSftp || srcIsNfs) && !destIsSftp && !destIsNfs) {
          const destEntries = await listDir(dest).catch(() => [] as FileEntry[]);
          const destByName = new Map(destEntries.map((e) => [e.name, e] as const));
          const clashPaths = paths.filter((p) => destByName.has(basename(p)));
          let overwrite = false;
          if (clashPaths.length > 0) {
            const message = await clashConfirmMessage(clashPaths, destByName, (p) =>
              listDir(parentPath(p)).then((es) => es.find((e) => e.name === basename(p))),
            );
            // v0.28.0 应用内确认框（Windows 原生 confirm 是经典样式弹窗）
            const ok = await appConfirm({
              title: t("覆盖下载"),
              message,
              confirmLabel: t("覆盖"),
            });
            if (!ok) return;
            overwrite = true;
          }
          for (const p of paths) {
            if (isSftpPath(p)) registerTaskMeta("download", basename(p), basename(dest));
            await (isSftpPath(p)
              ? sftpDownloadTo(dest, p, overwrite)
              : nfsDownloadTo(dest, p, overwrite));
          }
          refreshPanes(refreshIds);
          return;
        }
        // 本地 → 远程：上传。SFTP 写入用 FXF_TRUNC 会静默覆盖同名远程文件，
        // 先列目标目录核对，存在同名 → 用户确认后才传（v0.22.2）
        if (!srcIsSftp && !srcIsNfs && (destIsSftp || destIsNfs)) {
          const existing = await listDir(dest).catch(() => [] as FileEntry[]);
          const remoteByName = new Map(existing.map((e) => [e.name, e] as const));
          const clashPaths = paths.filter((p) => remoteByName.has(basename(p)));
          if (clashPaths.length > 0) {
            const message = await clashConfirmMessage(clashPaths, remoteByName, (p) => statEntry(p));
            // v0.28.0 应用内确认框（Windows 原生 confirm 是经典样式弹窗）
            const ok = await appConfirm({
              title: t("覆盖上传"),
              message,
              confirmLabel: t("覆盖"),
              danger: true,
            });
            if (!ok) return;
          }
          if (destIsSftp) {
            // 本地 → SFTP：顶层条目最多 5 路并发；单项失败不打断其余，结束后汇总报错
            const destLabel = basename(dest);
            const results = await mapWithConcurrency(
              paths,
              SFTP_UPLOAD_CONCURRENCY,
              async (p) => {
                const taskId = nextSftpUploadTaskId();
                registerTaskMetaForId(taskId, "upload", basename(p), destLabel);
                await sftpUpload(p, dest, basename(p), taskId);
              },
            );
            const failures = results
              .map((r, i) => (r.status === "rejected" ? { src: paths[i], reason: r.reason } : null))
              .filter((x): x is { src: string; reason: unknown } => x !== null);
            refreshPanes(refreshIds);
            reportSftpUploadFailures(failures);
            return;
          }
          for (const p of paths) {
            registerTaskMeta("upload", basename(p), basename(dest));
            await nfsUpload(p, dest, basename(p));
          }
          refreshPanes(refreshIds);
          return;
        }
        // 本地 ⇄ 本地：带冲突裁决
        const r = await runTransfer(op, paths, dest);
        if (r === null) return; // 用户「停止」
        if (r.moved) {
          pushOp({ kind: "move", pairs: r.moved, dest, srcPane: sourcePaneId, destPane: destPaneId });
        } else if (r.created) {
          pushOp({
            kind: "copy",
            src: paths,
            created: r.created,
            dest,
            srcPane: sourcePaneId,
            destPane: destPaneId,
          });
        }
        refreshPanes(refreshIds);
      } catch (e) {
        showTransferError(e);
      }
    },
    [refreshPanes, showError, showTransferError, pushOp, runTransfer],
  );

  const doDropPaths = useCallback(
    async (sourcePaneId: number, paths: string[], op: "copy" | "move", targetPaneId: number) => {
      const target = tabs
        .flatMap((t) => Object.values(t.panes))
        .find((p) => p.id === targetPaneId);
      if (!target || target.path === "") return;
      await transferPaths(sourcePaneId, paths, op, target.path, [targetPaneId, sourcePaneId], targetPaneId);
    },
    [tabs, transferPaths],
  );

  /** v0.27 大图标模式「拖到文件夹图标上」：目标为任意目录路径（含同窗格内文件夹）。
   *  v0.31.2 起详情列表目录行同样接入（App 的 window drop 统一解析）；destPaneId
   *  是文件夹所在窗格（跨窗格投放时双方都要刷新），缺省 = 同窗格。 */
  const doDropIntoDir = useCallback(
    async (
      sourcePaneId: number,
      paths: string[],
      op: "copy" | "move",
      destDir: string,
      destPaneId = sourcePaneId,
    ) => {
      await transferPaths(
        sourcePaneId,
        paths,
        op,
        destDir,
        [...new Set([sourcePaneId, destPaneId])],
        destPaneId,
      );
    },
    [transferPaths],
  );

  /** 拖拽目标对应目录路径（文件夹条目本身或目标窗格当前目录），用于解析本地移动/远程上传下载语义 */
  const dropDestPath = useCallback((t: DropTarget | null): string | null => {
    if (!t) return null;
    if (t.dirPath) return t.dirPath;
    return (
      tabsRef.current.flatMap((tb) => Object.values(tb.panes)).find((p) => p.id === t.paneId)?.path ??
      null
    );
  }, []);

  // ─── 搜索结果拖拽（feat/search-drag）回调 ───
  /** 拖拽删除：移入回收站，不弹确认（手势直删，Ctrl+Z 可撤销）；刷新正显示被删
   *  条目父目录的窗格（同 handleSearchRenamed 的刷新逻辑，当前层结果经窗格刷新派生） */
  const doSearchTrashDelete = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      try {
        await deleteEntries(paths);
        pushOp({ kind: "delete", paths, paneId: searchPane?.id ?? -1 });
        const parents = new Set(paths.map((p) => parentPath(p)));
        tabs
          .flatMap((tb) => Object.values(tb.panes))
          .filter((p) => parents.has(p.path))
          .forEach((p) => refreshPane(p.id));
      } catch (e) {
        showError(terr(String(e)));
      }
    },
    [pushOp, searchPane, tabs, refreshPane, showError],
  );
  /** 拖拽复制/移动：目标 = 目录条目（进该目录）或跨窗格（进目标窗格当前目录）；
   *  源窗格 = 面板冻结的 searchPane（关闭后回落活动窗格），冲突走 transferPaths 全套管线 */
  /** 搜索拖拽落点的有效性：目标目录（dirPath 或目标窗格当前目录）== 被拖文件
   *  父目录 = 自复制无意义 → 视为无目标（不亮提示条、不投放）。
   *  注意不能沿用普通拖拽的「同窗格=无操作」：搜索结果（全盘检索）父目录 ≠
   *  冻结窗格目录，同窗格投放同样是跨目录复制；SFTP 窗格（远程目录）同理。 */
  const searchTargetValid = useCallback(
    (t: DropTarget | null, paths: readonly string[]): DropTarget | null => {
      if (!t) return null;
      const parent = parentPath(paths[0] ?? "");
      const dest =
        t.dirPath ??
        tabsRef.current.flatMap((tb) => Object.values(tb.panes)).find((p) => p.id === t.paneId)?.path ??
        "";
      return dest === "" || trimSlash(dest) === trimSlash(parent) ? null : t;
    },
    [],
  );
  const doSearchDropCopy = useCallback(
    (target: { paneId: number; dirPath: string | null }, paths: string[], op: "copy" | "move") => {
      const t = searchTargetValid(target, paths);
      if (!t || !searchPane) return;
      if (t.dirPath) void doDropIntoDir(searchPane.id, paths, op, t.dirPath, t.paneId);
      else void doDropPaths(searchPane.id, paths, op, t.paneId);
    },
    [searchTargetValid, searchPane, doDropIntoDir, doDropPaths],
  );
  /** 原生拖放订阅 effect（空依赖）持有旧帧闭包：经 ref 每帧取新值 */
  const searchTrashRef = useRef(doSearchTrashDelete);
  searchTrashRef.current = doSearchTrashDelete;
  const searchDropRef = useRef(doSearchDropCopy);
  searchDropRef.current = doSearchDropCopy;
  const searchTargetValidRef = useRef(searchTargetValid);
  searchTargetValidRef.current = searchTargetValid;

  // v0.22.2 原生（HTML5）拖拽投放：行 onDragStart 后由浏览器接管拖动，mousemove/mouseup
  // 停发，自研鼠标拖拽收不到松手事件——表现为拖动全程 🚫、松手后提示条才出现、
  // 下一次点击才触发投放。这里在 window 上接原生事件流修复：
  // dragover 实时驱动提示条与投放光标；drop 完成投放；dragend 兜底（Tauri
  // dragDropEnabled 拦截 DOM drop 的平台）；drag 越出窗口（OS 拖出）不触发内部投放。
  // v0.24.x Windows 原生拖出（CF_HDROP）回落本窗口时事件里只有 Files 没有
  // x-rdir-dnd 标记，用 nativeDragOut 会话标记区分"自己发起的拖拽"与"资源管理器拖入"。
  // Windows 原生拖出能力探测：drag_out_files([]) 空列表 no-op。jsdom / e2e-mock（未桩化
  // 命令 throw）/ 纯浏览器预览都会失败 → 回落 HTML5 拖出；真实 Windows 应用成功 → dragstart 走原生
  //
  // v0.34 Windows 原生拖放接管（tauri.windows.conf.json `dragDropEnabled: true`）：
  // Tauri 替换 WebView2 的拖放处理器后，HTML5 drag 事件在 Windows 上不再触发——
  // 应用内原生拖出（CF_HDROP）回落本窗口与资源管理器拖入都改从 Tauri 拖放事件收口：
  // - nativeDragOut 会话存在 = 应用内拖拽：高亮/投放与 HTML5 链路同一套（Alt=移动经
  //   query_modifiers 在投放时查询，事件本身不带按键状态）；
  // - 否则 = 资源管理器拖入（此前只拦住 WebView2 导航、不做任何事）：带真实路径，
  //   投放到窗格/目录 = 复制进去（固定复制：外部来源不做移动，避免误删源文件）。
  // macOS / e2e / 纯浏览器：探测失败不订阅，HTML5 链路照旧（WKWebView 拖入无真实路径，仍不导入）。
  const dropActionsRef = useRef({ doDropPaths, doDropIntoDir });
  dropActionsRef.current = { doDropPaths, doDropIntoDir };
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void probeNativeDragOut().then(async () => {
      if (disposed || !canNativeDragOut()) return;
      let lastKey = "";
      let lastAlt = false;
      let altPollAt = 0;
      const clear = () => {
        tagActionsRef.current.setTagDropTarget(null);
        setDragOver(null);
        setDragDir(null);
        updateDropBadge(null);
        hideNativeGhost();
        // 搜索拖拽 zone 悬停通报复位（面板渲染侧随会话/通报恢复）
        emitSearchDragHover(null);
        lastKey = "";
      };
      /** Tauri 位置是窗口物理像素；elementFromPoint 要的是视口 CSS 像素（÷ DPR）。
       *  v0.49 修复：此前多除了根 CSS zoom——elementFromPoint 一直要的是视口
       *  CSS 像素（与 getBoundingClientRect/clientX 同一视觉空间），多除 zoom
       *  会把解析点按 1/zoom 拉向窗口原点（zoom=1.38462 时光标在 Cargo.toml、
       *  上方第 3 行的 src 被高亮的实测根因；drop 坐标同错会投错目录）。 */
      const toClient = (p: { x: number; y: number }) => {
        const s = window.devicePixelRatio || 1;
        return { x: p.x / s, y: p.y / s };
      };
      const highlight = (
        srcPaneId: number | null,
        t: DropTarget | null,
        op: "copy" | "move",
        alwaysPaneHighlight = false,
      ) => {
        tagActionsRef.current.setTagDropTarget(null);
        const key = `${t?.paneId ?? ""}|${t?.dirPath ?? ""}|${op}|${alwaysPaneHighlight}`;
        if (key === lastKey) return;
        lastKey = key;
        // alwaysPaneHighlight（搜索拖拽）：普通拖拽源=窗格当前目录，同窗格窗格级投放
        // 无意义故不亮提示条；搜索结果父目录 ≠ 冻结窗格目录（有效性已由
        // searchTargetValid 把自复制滤成 null），同窗格窗格级投放同样是真复制，要亮
        setDragOver(t && (alwaysPaneHighlight || t.paneId !== srcPaneId) ? { targetPaneId: t.paneId, op } : null);
        setDragDir(t?.dirPath ? { paneId: t.paneId, path: t.dirPath } : null);
      };
      const drop = (source: number, paths: string[], op: "copy" | "move", x: number, y: number) => {
        if (paths.length === 0) return;
        const t = dropTargetAt(x, y, paths);
        if (!t) return;
        const { doDropPaths: dp, doDropIntoDir: dd } = dropActionsRef.current;
        if (t.dirPath) void dd(source, paths, op, t.dirPath, t.paneId);
        else if (t.paneId !== source) void dp(source, paths, op, t.paneId);
      };
      try {
        unlisten = await getCurrentWebview().onDragDropEvent((ev) => {
          const p = ev.payload;
          if (p.type === "leave") {
            clear();
            return;
          }
          const c = toClient(p.position);
          const native = getNativeDragOut();
          const tagId = tagDropAt(c.x, c.y);
          if (p.type === "drop") {
            if (tagId) {
              const paths = native ? native.paths : p.paths;
              if (native?.search) finishSearchDrag("tagged");
              tagActionsRef.current.assignTagPaths(tagId, paths);
              clear();
              setNativeDragOut(null);
              return;
            }
          } else if (tagId) {
            tagActionsRef.current.setTagDropTarget(tagId);
            setDragOver(null);
            setDragDir(null);
            updateDropBadge(null);
            emitSearchDragHover(null);
            lastKey = "";
            if (native) {
              const searchEntries = native.search
                ? (getSearchDrag()?.entries ?? native.entries)
                : undefined;
              showNativeGhost(
                native.sourcePaneId,
                native.paths,
                "copy",
                c.x,
                c.y,
                null,
                searchEntries,
              );
            }
            return;
          }
          if (native) {
            // 搜索结果拖拽会话（feat/search-drag）：落点先解析专属投放区（右上角取消区/
            // 右下角垃圾箱），悬停经 emitSearchDragHover 通报面板渲染 zone 高亮与拖影提示行；
            // 拖影内容按会话条目回查（搜索行不在窗格条目表）。收尾 finishSearchDrag 恰好
            // 一次，OLE promise（面板侧）读到 finished 不再重复收尾
            const search = native.search ? getSearchDrag() : null;
            if (search) {
              if (p.type === "drop") {
                // 落点解析必须在本处理器内【同步】完成：query_modifiers 是异步 invoke，
                // 其命令要等 DoDragDrop 返回才能执行；而 dragOutFiles 的 promise 在
                // DoDragDrop 返回后先完成 → finishSearchDrag 恢复面板 → 晚到的解析
                // elementFromPoint 命中的是【已恢复的可见面板】→ 恒 null → 既不复制
                // 也不删除（dts feat-search-drag_inapp-drop-noop 取证）。此刻面板仍
                // 隐藏、zone 仍在 DOM，同步解析才命中真实落点。自复制（目标目录 ==
                // 被拖文件父目录）在 searchTargetValid 滤成 null
                const raw = resolveSearchDropAt(c.x, c.y, native.paths);
                const at = raw.kind
                  ? raw
                  : { kind: null, target: searchTargetValidRef.current(raw.target, native.paths) };
                console.info(
                  `[rdir] search-drag: drop @ (${c.x.toFixed(0)},${c.y.toFixed(0)}) kind=${at.kind ?? "null"} target=${at.target ? `pane${at.target.paneId}${at.target.dirPath ? "@" + at.target.dirPath : ""}` : "null"}`,
                );
                if (at.kind === "trash") {
                  // 垃圾箱/取消区不需要 Alt 状态：同步收尾（先于 promise，序确定）
                  finishSearchDrag("deleted");
                  void searchTrashRef.current(native.paths);
                  clear();
                  setNativeDragOut(null);
                  return;
                }
                if (at.kind === "cancel") {
                  finishSearchDrag("cancelled");
                  clear();
                  setNativeDragOut(null);
                  return;
                }
                void queryModifiers()
                  .catch(() => ({ alt: lastAlt }))
                  .then((m) => {
                    clear();
                    if (at.target) {
                      const op = resolveDragOp(native.paths, dropDestPath(at.target), m.alt);
                      void searchDropRef.current(at.target, native.paths, op);
                    }
                    // promise 兜底已按 effect 收尾（copied/cancelled）；此处仅剩收口
                    finishSearchDrag(at.target ? "copied" : "cancelled");
                    setNativeDragOut(null);
                  });
                return;
              }
              const at = resolveSearchDropAt(c.x, c.y, native.paths);
              emitSearchDragHover(at.kind);
              const target = at.kind ? null : searchTargetValidRef.current(at.target, native.paths);
              const op = resolveDragOp(native.paths, dropDestPath(target), lastAlt);
              // zone 悬停时窗格高亮让位（取消区/垃圾箱与窗格提示条不同亮）；
              // 自复制（目标目录==被拖文件父目录）已滤成 null，同窗格窗格级要亮提示条
              highlight(native.sourcePaneId, target, op, true);
              showNativeGhost(
                native.sourcePaneId,
                native.paths,
                op,
                c.x,
                c.y,
                at.target?.dirPath ? basenameOf(at.target.dirPath) : null,
                search.entries,
                at.kind,
              );
              return;
            }
            if (p.type === "drop") {
              void queryModifiers()
                .catch(() => ({ alt: lastAlt }))
                .then((m) => {
                  clear();
                  const t = dropTargetAt(c.x, c.y, native.paths);
                  const op = resolveDragOp(native.paths, dropDestPath(t), m.alt);
                  drop(native.sourcePaneId, native.paths, op, c.x, c.y);
                  setNativeDragOut(null);
                });
              return;
            }
            // over 高频：Alt 状态 120ms 轮询一次驱动提示条文案，投放时再精确查一次
            const now = Date.now();
            if (now - altPollAt > 120) {
              altPollAt = now;
              void queryModifiers()
                .then((m) => {
                  lastAlt = m.alt;
                })
                .catch(() => {});
            }
            const t = dropTargetAt(c.x, c.y, native.paths);
            const op = resolveDragOp(native.paths, dropDestPath(t), lastAlt);
            highlight(native.sourcePaneId, t, op);
            // 应用发起的原生拖拽：跟手拖影（Windows 原生拖拽时 WebView2 区域内
            // 系统拖拽影像不可见，应用自绘），位置随 over 更新
            showNativeGhost(
              native.sourcePaneId,
              native.paths,
              op,
              c.x,
              c.y,
              t?.dirPath ? basenameOf(t.dirPath) : null,
            );
            return;
          }
          // 资源管理器拖入
          if (p.type === "drop") {
            clear();
            drop(-1, p.paths, "copy", c.x, c.y);
            return;
          }
          // 外部拖入：应用条目表里没有可渲染的拖影内容 → 徽章而非拖影
          const t = dropTargetAt(c.x, c.y, []);
          highlight(null, t, "copy");
          updateDropBadge(
            t?.dirPath ? { name: basenameOf(t.dirPath), op: "copy" } : null,
            c.x,
            c.y,
          );
        });
        if (disposed) unlisten();
      } catch (e) {
        console.warn("[rdir] 原生拖放事件订阅失败（回落 HTML5）：", e);
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  /** v0.30 拖窗格头到另一窗格：互换两者在布局树中的位置。
   *  只换树上的叶子，窗格状态（路径/选中/历史）跟随 paneId 不动——
   *  两个窗格的内容随位置对调，活动窗格与标签标题不受影响。 */
  const swapPanePositions = useCallback((a: number, b: number) => {
    if (a === b) return;
    setTabs((ts) =>
      ts.map((t) => (t.panes[a] && t.panes[b] ? { ...t, root: swapPanes(t.root, a, b) } : t)),
    );
  }, []);

  /** v0.73 拖窗格头到目标窗格内容区四边：摘除源窗格并停靠到目标对应半边，
   *  生成新的 50/50 分屏；窗格状态跟随各自 paneId 不动，布局树以外不变。 */
  const dockPaneAtEdge = useCallback((sourceId: number, targetId: number, edge: PaneDockEdge) => {
    if (sourceId === targetId) return;
    const splitId = nextSplitId++;
    setTabs((ts) =>
      ts.map((t) => {
        if (!t.panes[sourceId] || !t.panes[targetId]) return t;
        const root = movePaneToEdge(t.root, sourceId, targetId, edge, splitId);
        return root === t.root ? t : { ...t, root };
      }),
    );
  }, []);

  const droppedAtRef = useRef(0);
  useEffect(() => {
    const DND_TYPE = "application/x-rdir-dnd";
    const isInternal = (e: DragEvent) => !!e.dataTransfer?.types.includes(DND_TYPE);
    // v0.30 窗格交换拖拽（拖窗格头到另一窗格）：独立标记类型，与文件拖拽分流
    const isPaneSwap = (e: DragEvent) => !!e.dataTransfer?.types.includes(PANE_SWAP_DND_TYPE);
    const paneDropAt = (
      x: number,
      y: number,
    ): { paneId: number; zone: PaneDropZone } | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      // PaneView 根（data-pane-swap-root）覆盖窗格头+内容，是命中归一的基准
      const paneEl = el?.closest?.("[data-pane-swap-root]") as HTMLElement | null;
      if (!paneEl) return null;
      const id = Number(paneEl.dataset.paneSwapRoot);
      if (Number.isNaN(id)) return null;
      // 窗格头整体仍属交换区（拖窗格头到另一窗格头 = 交换）；
      // 只在内容区（FileList/IconGrid 的 data-pane-id 根）按四边 25% 判定停靠，
      // 避免头对头交换被误判成目标上边停靠。
      const contentEl = el?.closest?.("[data-pane-id]") as HTMLElement | null;
      if (contentEl) {
        const r = contentEl.getBoundingClientRect();
        return {
          paneId: id,
          zone: paneDropZoneAt({ left: r.left, top: r.top, width: r.width, height: r.height }, x, y),
        };
      }
      if (el?.closest?.("[data-pane-head]")) return { paneId: id, zone: "center" };
      // Git / 标签视图没有 data-pane-id 内容根：以整窗格矩形判定
      const r = paneEl.getBoundingClientRect();
      return {
        paneId: id,
        zone: paneDropZoneAt({ left: r.left, top: r.top, width: r.width, height: r.height }, x, y),
      };
    };
    let seenInternal = false;
    let leftWindow = false;
    let lastKey = "";
    let lastPos = { x: 0, y: 0 };
    let lastTagId: string | null = null;
    let lastSwapHit = "";
    const finishSwap = () => {
      setPaneSwap(null);
      lastSwapHit = "";
    };
    // 拖动起点在窗格头上 → 开启交换会话（视图切换/关闭钮已在组件内 preventDefault，
    // 那些拖拽不会真正发起，defaultPrevented 直接跳过）
    const onDragStart = (e: DragEvent) => {
      if (e.defaultPrevented) return;
      const head = (e.target as HTMLElement | null)?.closest?.(
        "[data-pane-head]",
      ) as HTMLElement | null;
      if (!head) return;
      const paneId = Number(head.dataset.paneHead);
      if (!Number.isNaN(paneId)) setPaneSwap({ source: paneId, target: null, zone: null });
    };
    const onDragEnter = () => {
      leftWindow = false;
    };
    /** 文件拖拽的悬停高亮分流（v0.31.2 起文件夹条目成为一级投放目标）：
     *  命中目录条目（data-drop-dir，详情目录行 / 网格文件夹图标）→ dragDir 精确高亮
     *  该条目；窗格级目标仅跨窗格时亮 dragOver 提示条+描边——同窗格的窗格级投放要么
     *  无操作（详情列表）要么是空槽重摆（图标网格），常驻提示条只会误导。
     *  跨窗格时提示条对「是否悬停在目录行上」保持稳定（不随行切换闪烁），
     *  目录高亮在其上叠加精确提示。 */
    const highlight = (
      srcPaneId: number | null,
      t: DropTarget | null,
      op: "copy" | "move",
      x: number,
      y: number,
      alwaysPaneHighlight = false,
    ) => {
      setTagDropTarget(null);
      const key = `${t?.paneId ?? ""}|${t?.dirPath ?? ""}|${op}|${alwaysPaneHighlight}`;
      if (key === lastKey) return;
      lastKey = key;
      // alwaysPaneHighlight（搜索拖拽）：有效性已由 searchTargetValid 滤掉自复制，
      // 同窗格窗格级投放同样是真复制，要亮提示条（对齐原生链路 highlight 的同参语义）
      setDragOver(t && (alwaysPaneHighlight || t.paneId !== srcPaneId) ? { targetPaneId: t.paneId, op } : null);
      setDragDir(t?.dirPath ? { paneId: t.paneId, path: t.dirPath } : null);
      void x;
      void y;
    };
    const onDragOver = (e: DragEvent) => {
      if (isPaneSwap(e)) {
        e.preventDefault(); // 投放光标从 🚫 变为 move
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        const hit = paneDropAt(e.clientX, e.clientY);
        const key = hit ? `${hit.paneId}|${hit.zone}` : "";
        if (key !== lastSwapHit) {
          lastSwapHit = key;
          setPaneSwap((prev) =>
            prev
              ? { ...prev, target: hit?.paneId ?? null, zone: hit?.zone ?? null }
              : prev,
          );
        }
        return;
      }
      const dragNative = getNativeDragOut();
      const tagId =
        dragNative || isInternal(e) ? tagDropAt(e.clientX, e.clientY) : null;
      if (tagId) {
        e.preventDefault();
        if (isInternal(e)) seenInternal = true;
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        lastPos = { x: e.clientX, y: e.clientY };
        lastTagId = tagId;
        lastKey = "";
        setTagDropTarget(tagId);
        setDragOver(null);
        setDragDir(null);
        updateDropBadge(null);
        emitSearchDragHover(null);
        const html5 = getHtml5Drag();
        const entries =
          dragNative?.search || html5?.search
            ? (getSearchDrag()?.entries ?? dragNative?.entries)
            : undefined;
        showNativeGhost(
          dragNative?.sourcePaneId ?? html5?.sourcePaneId ?? null,
          dragNative?.paths ?? html5?.paths ?? [],
          "copy",
          e.clientX,
          e.clientY,
          null,
          entries,
        );
        return;
      }
      lastTagId = null;
      const native = getNativeDragOut();
      if (native) {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault(); // 投放光标从 🚫 变为 copy/move；非窗格区域松手也不至于让 WebView2 打开文件
        lastPos = { x: e.clientX, y: e.clientY };
        // nativeDragOut 会话带 paths：悬停在被拖文件夹自身上不高亮
        const t = dropTargetAt(e.clientX, e.clientY, native.paths);
        const op = resolveDragOp(native.paths, dropDestPath(t), e.altKey);
        e.dataTransfer.dropEffect = op === "move" ? "move" : "copy";
        highlight(native.sourcePaneId, t, op, e.clientX, e.clientY);
        return;
      }
      if (!isInternal(e)) {
        // 资源管理器拖入的文件：只拦默认行为（不拦的话 drop 会让 WebView2 直接导航打开文件），不做应用内投放。
        // 外部文件不在应用条目表、无拖影内容可渲染 → 悬停目录条目时给落点徽章（固定复制语义）
        if (e.dataTransfer?.types.includes("Files")) {
          e.preventDefault();
          const t = dropTargetAt(e.clientX, e.clientY, []);
          highlight(null, t, "copy", e.clientX, e.clientY);
          updateDropBadge(
            t?.dirPath ? { name: basenameOf(t.dirPath), op: "copy" } : null,
            e.clientX,
            e.clientY,
          );
        } else {
          updateDropBadge(null);
        }
        return;
      }
      seenInternal = true;
      e.preventDefault(); // 投放光标从 🚫 变为 copy/move
      lastPos = { x: e.clientX, y: e.clientY };
      // dragover 阶段 dataTransfer 值不可读，被拖路径从 HTML5 会话取（dragstart 记录）
      const html5 = getHtml5Drag();
      // 搜索结果拖拽会话（feat/search-drag，macOS/浏览器 HTML5 链路）：同原生链路的
      // 专属落点（取消区/垃圾箱）分流，zone 悬停时窗格高亮让位
      const search = html5?.search ? getSearchDrag() : null;
      if (search) {
        const raw = resolveSearchDropAt(e.clientX, e.clientY, html5?.paths ?? []);
        const at = raw.kind
          ? raw
          : { kind: null, target: searchTargetValidRef.current(raw.target, html5?.paths ?? []) };
        emitSearchDragHover(at.kind);
        const target = at.kind ? null : at.target;
        const op = resolveDragOp(html5?.paths ?? [], dropDestPath(target), e.altKey);
        if (e.dataTransfer) e.dataTransfer.dropEffect = op === "move" ? "move" : "copy";
        highlight(html5?.sourcePaneId ?? null, target, op, e.clientX, e.clientY, true);
        showNativeGhost(
          html5?.sourcePaneId ?? null,
          html5?.paths ?? [],
          op,
          e.clientX,
          e.clientY,
          at.target?.dirPath ? basenameOf(at.target.dirPath) : null,
          search.entries,
          at.kind,
        );
        return;
      }
      const t = dropTargetAt(e.clientX, e.clientY, html5?.paths ?? []);
      const op = resolveDragOp(html5?.paths ?? [], dropDestPath(t), e.altKey);
      if (e.dataTransfer) e.dataTransfer.dropEffect = op === "move" ? "move" : "copy";
      highlight(html5?.sourcePaneId ?? null, t, op, e.clientX, e.clientY);
      // 应用发起的 HTML5 会话：跟手拖影（同 Tauri 原生链路）
      showNativeGhost(
        html5?.sourcePaneId ?? null,
        html5?.paths ?? [],
        op,
        e.clientX,
        e.clientY,
        t?.dirPath ? basenameOf(t.dirPath) : null,
      );
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) {
        leftWindow = true;
        // 拖出窗口即清高亮（拖回时 dragover 会重设；原生拖出窗外松手没有 dragend 兜底）
        finishDrag();
      }
    };
    const finishDrag = () => {
      setTagDropTarget(null);
      setDragOver(null);
      setDragDir(null);
      updateDropBadge(null);
      hideNativeGhost();
      lastKey = "";
      lastTagId = null;
    };
    /** 文件拖拽投放（HTML5 / 原生 / dragend 兜底三条链路共用）：目录条目 → 移入/复制
     *  进该目录（同窗格、跨窗格都成立）；窗格级 → 跨窗格复制/移动。同窗格的窗格级
     *  投放在这里是 no-op——图标网格的空槽重摆由网格自己的 onDrop 先行处理。 */
    const fileDrop = (
      source: number,
      paths: string[],
      altKey: boolean,
      x: number,
      y: number,
    ) => {
      if (Number.isNaN(source) || paths.length === 0) return;
      const t = dropTargetAt(x, y, paths);
      if (!t) return;
      const op = resolveDragOp(paths, dropDestPath(t), altKey);
      if (t.dirPath) void doDropIntoDir(source, paths, op, t.dirPath, t.paneId);
      else if (t.paneId !== source) void doDropPaths(source, paths, op, t.paneId);
    };
    const onDrop = (e: DragEvent) => {
      if (isPaneSwap(e)) {
        e.preventDefault();
        const source = Number(e.dataTransfer?.getData(PANE_SWAP_DND_TYPE));
        const hit = paneDropAt(e.clientX, e.clientY);
        finishSwap();
        if (!Number.isNaN(source) && hit && hit.paneId !== source) {
          if (hit.zone === "center") swapPanePositions(source, hit.paneId);
          else dockPaneAtEdge(source, hit.paneId, hit.zone);
        }
        return;
      }
      const dragNative = getNativeDragOut();
      const tagId =
        dragNative || isInternal(e) ? tagDropAt(e.clientX, e.clientY) : null;
      if (tagId) {
        e.preventDefault();
        droppedAtRef.current = Date.now();
        const html5 = getHtml5Drag();
        const search = dragNative?.search || html5?.search ? getSearchDrag() : null;
        const paths =
          dragNative?.paths ??
          html5?.paths ??
          (e.dataTransfer?.getData("text/plain") ?? "").split(/\r?\n/).filter(Boolean);
        finishDrag();
        setHtml5Drag(null);
        setNativeDragOut(null);
        if (search) finishSearchDrag("tagged");
        tagActionsRef.current.assignTagPaths(tagId, paths);
        return;
      }
      const native = getNativeDragOut();
      if (native) {
        e.preventDefault();
        finishDrag();
        fileDrop(
          native.sourcePaneId,
          native.paths,
          e.altKey,
          e.clientX,
          e.clientY,
        );
        setNativeDragOut(null);
        return;
      }
      if (!isInternal(e)) {
        if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); // 别让 WebView2 导航打开文件
        return;
      }
      e.preventDefault();
      droppedAtRef.current = Date.now();
      finishDrag();
      const html5 = getHtml5Drag();
      setHtml5Drag(null);
      const source = Number(e.dataTransfer?.getData(DND_TYPE));
      const paths = (e.dataTransfer?.getData("text/plain") ?? "")
        .split("\n")
        .filter(Boolean);
      // 搜索结果拖拽会话（feat/search-drag）：专属落点分流——垃圾箱=回收站删除（可撤销）、
      // 取消区/空白=取消恢复面板、窗格/目录=复制（Alt=移动，transferPaths 冲突管线）
      if (html5?.search && getSearchDrag()) {
        const raw = resolveSearchDropAt(e.clientX, e.clientY, html5.paths);
        const at = raw.kind
          ? raw
          : { kind: null, target: searchTargetValidRef.current(raw.target, html5.paths) };
        if (at.kind === "trash") {
          finishSearchDrag("deleted");
          void searchTrashRef.current(html5.paths);
        } else if (at.kind === "cancel") {
          finishSearchDrag("cancelled");
        } else if (at.target) {
          const op = resolveDragOp(html5.paths, dropDestPath(at.target), e.altKey);
          void searchDropRef.current(at.target, html5.paths, op);
          finishSearchDrag("copied");
        } else {
          finishSearchDrag("cancelled");
        }
        return;
      }
      fileDrop(source, paths, e.altKey, e.clientX, e.clientY);
    };
    const onDragEnd = (e: DragEvent) => {
      // 窗格交换拖拽收尾（松手 / Esc 取消 / 拖出窗口释放都会触发 dragend）
      finishSwap();
      const html5Session = getHtml5Drag();
      const searchSession = getSearchDrag();
      const fallbackTagId = lastTagId;
      // HTML5 会话无论怎样收场都清掉（drop 已清，这里兜 Esc 取消 / 拖出窗口）
      setHtml5Drag(null);
      // dragend 阶段 dataTransfer 已进入保护模式（types 清空），用 dragover 里的标记
      if (!seenInternal) {
        if (searchSession) finishSearchDrag("cancelled");
        finishDrag();
        return;
      }
      seenInternal = false;
      if (Date.now() - droppedAtRef.current < 300 || leftWindow) {
        if (searchSession) finishSearchDrag("cancelled");
        finishDrag();
        return;
      }
      // DOM drop 被 webview 拦截时：鼠标最后悬停在标签上则按标签投放兜底
      if (fallbackTagId) {
        const fallbackPaths = html5Session?.paths ?? searchSession?.paths ?? [];
        finishDrag();
        if (searchSession) finishSearchDrag("tagged");
        if (fallbackPaths.length > 0) {
          tagActionsRef.current.assignTagPaths(fallbackTagId, fallbackPaths);
        }
        return;
      }
      // 搜索拖拽会话（feat/search-drag）：drop 已收尾时 no-op；Esc 取消（浏览器原生
      // 取消 drag → dragend）与拖出窗口松手在此兜底恢复面板
      if (searchSession) finishSearchDrag("cancelled");
      // DOM drop 被 webview 拦截的平台：dragend + 最近 dragover 坐标兜底完成投放
      const row = (e.target as HTMLElement | null)?.closest?.("[data-pane-id]") as HTMLElement | null;
      const source = row ? Number(row.dataset.paneId) : null;
      finishDrag();
      if (source === null || Number.isNaN(source)) return;
      // dataTransfer 已清空：paths 用源窗格当前选中（拖的就是选中组）或拖动行本身
      const pane = tabsRef.current.flatMap((t) => Object.values(t.panes)).find((p) => p.id === source);
      const rowPath =
        (e.target as HTMLElement | null)?.closest?.("[data-path]")?.getAttribute("data-path") ?? null;
      const paths =
        pane && rowPath && pane.selection.includes(rowPath) ? pane.selection : rowPath ? [rowPath] : [];
      fileDrop(source, paths, e.altKey, lastPos.x, lastPos.y);
    };
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onDragEnd);
    return () => {
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onDragEnd);
    };
  }, [doDropPaths, doDropIntoDir, swapPanePositions, dockPaneAtEdge]);

  // 右键兜底：桌面应用里 WebView2 默认菜单只允许出现在文本编辑上下文。
  // 组件自己的右键菜单（Radix / 手写）已 preventDefault → defaultPrevented 放行；
  // input/textarea/contenteditable 放行系统复制粘贴菜单；其余区域一律屏蔽。
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, [contenteditable]")) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  const startRename = useCallback((paneId: number, entry: FileEntry) => {
    navDebugPush("rename-start", entry.path);
    setRenaming({ paneId, path: entry.path, name: entry.name });
  }, []);

  /** 快捷键动作的选中条目解析（fix-keymap F2）：先查 pane 根条目；树形图选中嵌套
   *  子项时不在 pane.entries（children 由树组件本地持有），stat_entry 异步补真实
   *  元数据（预览栏同款兜底）。此前查不到即静默放弃——F2/Enter 在树形图嵌套项上无效 */
  const resolveSelectedEntry = useCallback(async (pane: PaneState, path: string): Promise<FileEntry | null> => {
    const hit = pane.entries.find((x) => x.path === path);
    if (hit) return hit;
    try {
      return await statEntry(path);
    } catch {
      return null;
    }
  }, []);

  /** 快捷键 / 菜单「粘贴」的活动落点：树形列表选中单个目录时粘进该目录
   *  （含已展开的嵌套子目录），否则沿用窗格当前目录。右键子目录菜单另有显式入口。 */
  const pasteIntoActiveTarget = useCallback(() => {
    const pane = activePane;
    if (pane && pane.viewMode === "tree" && pane.selection.length === 1) {
      const target = pane.selection[0];
      void resolveSelectedEntry(pane, target).then((entry) => {
        if (entry?.is_dir) void doPaste(pane.id, entry.path);
        else void doPaste();
      });
      return;
    }
    void doPaste();
  }, [activePane, resolveSelectedEntry, doPaste]);

  const commitRename = useCallback(
    async (path: string, name: string) => {
      const r = renaming;
      setRenaming(null);
      if (!r) return;
      const trimmed = name.trim();
      if (trimmed === "" || trimmed === r.name) return;
      // HTTP autoindex 只读：此前 URL 直接喂给本地 fs::rename，报一串 ENOENT 让人摸不着头脑
      if (isHttpPath(path)) {
        showError(t("HTTP 目录为只读，不能重命名远程条目；可在标签视图中为其设置显示别名"));
        return;
      }
      // 会话未连接（如重启后窗格还停在远程路径）→ 自动重连再改名，而不是报「未连接到该服务器」
      if (isSftpPath(path) && !(await sftp.ensureConnected(path))) return;
      try {
        const newPath = isSftpPath(path)
          ? await sftpRename(path, trimmed)
          : isNfsPath(path)
            ? await nfsRename(path, trimmed)
            : await renameEntry(path, trimmed);
        if (!isSftpPath(path) && !isNfsPath(path)) {
          pushOp({ kind: "rename", oldPath: path, newPath, paneId: r.paneId });
        }
        refreshPane(r.paneId);
      } catch (e) {
        // 改名撞占用（feat/file-lock IN_USE 码）：列出占用进程，重试直接重走本地改名
        if (isInUseError(String(e))) {
          setLockInfo({
            paths: [path],
            onRetry: () =>
              void renameEntry(path, trimmed)
                .then((newPath) => {
                  if (!r) return;
                  pushOp({ kind: "rename", oldPath: path, newPath, paneId: r.paneId });
                  refreshPane(r.paneId);
                })
                .catch((err) => showError(String(err))),
          });
          return;
        }
        showError(String(e));
      }
    },
    [renaming, refreshPane, showError, pushOp, isSftpPath, sftp],
  );

  /** v0.52 批量改名单条执行：按 scheme 路由（含 SFTP 自动重连），错误原样抛给行状态 */
  const renameForBatch = useCallback(
    async (path: string, newName: string) => {
      if (isSftpPath(path) && !(await sftp.ensureConnected(path))) {
        throw new Error(t("未连接到该服务器"));
      }
      return isSftpPath(path)
        ? await sftpRename(path, newName)
        : isNfsPath(path)
          ? await nfsRename(path, newName)
          : await renameEntry(path, newName);
    },
    [sftp],
  );

  const doDeleteNow = useCallback(
    async (p: number, list: string[]) => {
      try {
        if (list.length > 0 && isSftpPath(list[0])) {
          await sftpDelete(list);
        } else if (list.length > 0 && isNfsPath(list[0])) {
          await nfsDelete(list);
        } else {
          try {
            await deleteEntries(list);
            // 回收站删除可撤销：记录进撤销栈
            pushOp({ kind: "delete", paths: list, paneId: p });
          } catch (trashErr) {
            const trashMsg = String(trashErr);
            // 被占用（feat/file-lock IN_USE 码）：占用详情对话框（列占用进程/可结束/可重试）
            if (isInUseError(trashMsg)) {
              setLockInfo({ paths: list, onRetry: () => void doDeleteNowRef.current(p, list) });
              showError(trashMsg);
              return;
            }
            // 回收站失败（权限/回收站不可用）：对齐资源管理器，给永久删除退路。
            // v0.28.0 应用内确认框（原 Tauri 原生 confirm 在 Windows 是经典样式弹窗）
            const ok = await appConfirm({
              title: t("移入回收站失败"),
              message: t("{err}\n\n要永久删除所选 {n} 项吗？此操作不可恢复。", {
                err: terr(trashMsg),
                n: list.length,
              }),
              confirmLabel: t("永久删除"),
              danger: true,
            });
            if (!ok) return;
            try {
              await permanentDeleteEntries(list);
            } catch (delErr) {
              // 永久删除同样可能被占用 → 占用详情
              if (isInUseError(String(delErr))) {
                setLockInfo({ paths: list, onRetry: () => void doDeleteNowRef.current(p, list) });
                showError(String(delErr));
                return;
              }
              throw delErr;
            }
          }
        }
        setTabs((ts) =>
          ts.map((t) => {
            const pane = t.panes[p];
            if (!pane) return t;
            return {
              ...t,
              panes: { ...t.panes, [p]: { ...pane, selection: [] } },
            };
          }),
        );
        refreshPane(p);
      } catch (e) {
        showError(String(e));
      }
    },
    [refreshPane, showError, isSftpPath, pushOp, appConfirm],
  );
  /** 占用对话框「重试」的重入句柄（同 doPasteLatestRef 模式，避免 useCallback 自引用） */
  const doDeleteNowRef = useRef<(p: number, list: string[]) => Promise<void>>(async () => {});
  doDeleteNowRef.current = doDeleteNow;

  const doDelete = useCallback(
    async (paneId?: number, paths?: string[]) => {
      const p = paneId !== undefined ? paneId : activePane?.id;
      const list = paths ?? activePane?.selection ?? [];
      if (p === undefined || list.length === 0) return;
      // 一律弹确认框（含内部统计：与右键「属性」同一套递归引擎）
      const pane = tabs.flatMap((t) => Object.values(t.panes)).find((x) => x.id === p);
      const known = pane?.entries.filter((e) => list.includes(e.path)) ?? [];
      const knownSet = new Set(known.map((e) => e.path));
      const synthesized: FileEntry[] = list
        .filter((path) => !knownSet.has(path))
        .map((path) => ({
          name: path.split(/[\\/]/).pop() ?? path,
          path,
          is_dir: false,
          is_symlink: false,
          size: 0,
          modified: null,
          created: null,
          permissions: "",
          extension: "",
        }));
      setConfirmDelete({ paneId: p, paths: list, entries: [...known, ...synthesized] });
    },
    [activePane, tabs],
  );

  /** 确认删除弹窗的"删除"按钮 */
  const confirmDeleteNow = useCallback(() => {
    if (!confirmDelete) return;
    const { paneId, paths } = confirmDelete;
    setConfirmDelete(null);
    void doDeleteNow(paneId, paths);
  }, [confirmDelete, doDeleteNow]);

  /** 永久删除（绕过回收站，需确认；不进撤销栈） */
  const doDeletePermanent = useCallback(async () => {
    const p = activePane?.id;
    const list = activePane?.selection ?? [];
    if (p === undefined || list.length === 0) return;
    if (list.some((p) => isSftpPath(p) || isNfsPath(p))) {
      showError(t("远程删除直接生效（服务器无回收站），请使用删除"));
      return;
    }
    // v0.28.0 应用内确认框（原 Tauri 原生 confirm 在 Windows 是经典样式弹窗）
    if (
      !(await appConfirm({
        title: t("永久删除"),
        message: t("永久删除 {n} 项？此操作不可恢复。", { n: list.length }),
        confirmLabel: t("永久删除"),
        danger: true,
      }))
    )
      return;
    try {
      await permanentDeleteEntries(list);
      setTabs((ts) =>
        ts.map((t) => {
          const pane = t.panes[p];
          if (!pane) return t;
          return { ...t, panes: { ...t.panes, [p]: { ...pane, selection: [] } } };
        }),
      );
      refreshPane(p);
    } catch (e) {
      showError(String(e));
    }
  }, [activePane, refreshPane, showError, isSftpPath, appConfirm]);

  const createAndRename = useCallback(
    async (paneId: number, kind: "dir" | "file") => {
      const pane = tabs
        .flatMap((t) => Object.values(t.panes))
        .find((p) => p.id === paneId);
      if (!pane) return;
      // 虚拟视图没有可写文件系统：不落盘、不进重命名（否则后端会在进程
      // 工作目录下创建名为 tags: / http: 的真实怪目录）
      if (!isSftpPath(pane.path) && !isNfsPath(pane.path) && (VIRTUAL_TAG_RE.test(pane.path) || isHttpPath(pane.path))) {
        showError(t("标签 / HTTP 视图不支持新建，请先进入本地或远程目录"));
        return;
      }
      // 自动编号（对齐资源管理器「新建文件夹 (2)」）：先按当前列表跳到空闲序号，
      // 落盘撞名（列表过期的竞态）再靠后端 EXISTS 码逐个顺延重试
      const base = kind === "dir" ? t("新建文件夹") : t("新建文件.txt");
      const taken = new Set(pane.entries.map((e) => e.name));
      let n = 1;
      const takenName = (i: number) => (i === 1 ? base : `${base} (${i})`);
      while (n < 100 && taken.has(takenName(n))) n++;
      const create = (name: string) =>
        isSftpPath(pane.path)
          ? kind === "dir"
            ? sftpMkdir(pane.path, name)
            : sftpCreateFile(pane.path, name)
          : isNfsPath(pane.path)
            ? kind === "dir"
              ? nfsMkdir(pane.path, name)
              : nfsCreateFile(pane.path, name)
            : kind === "dir"
              ? createDir(pane.path, name)
              : createFile(pane.path, name);
      let created: string | null = null;
      let name = base;
      for (; n < 100; n++) {
        name = takenName(n);
        try {
          created = await create(name);
          break;
        } catch (e) {
          const msg = String(e);
          if (!isExistsError(msg)) {
            showError(msg);
            return;
          }
          // 撞名（列表过期）：顺延下一个序号重试；序号耗尽按真错误提示
          if (n === 99) {
            showError(msg);
            return;
          }
        }
      }
      if (!created) return;
      if (!isSftpPath(pane.path) && !isNfsPath(pane.path)) {
        pushOp({ kind: "create", path: created, isDir: kind === "dir", paneId });
      }
      // 乐观插入：长列表的 list_dir 要几百毫秒甚至更久，等刷新完成重命名行才挂载，
      // 体感是「新建了但没进入重命名」。先把新条目塞进 entries 立即渲染输入框，
      // 刷新结果回来时整表替换（同 path 行 key 不变，不重挂载、不闪）。
      const optimistic: FileEntry = {
        name,
        path: created,
        is_dir: kind === "dir",
        is_symlink: false,
        size: 0,
        modified: Date.now(),
        created: null,
        permissions: "",
        extension: kind === "dir" ? "" : name.split(".").pop() ?? "",
      };
      setTabs((ts) =>
        ts.map((tab) => {
          const p = tab.panes[paneId];
          if (!p) return tab;
          return {
            ...tab,
            panes: { ...tab.panes, [paneId]: { ...p, entries: [...p.entries, optimistic] } },
          };
        }),
      );
      refreshPane(paneId);
      setRenaming({ paneId, path: created, name });
    },
    [tabs, refreshPane, showError, pushOp, isSftpPath],
  );

  /** 撤销：copy→删产物；move→按原目录移回；rename→改回；create→删除 */
  const undo = useCallback(async () => {
    const op = undoStack[undoStack.length - 1];
    if (!op) return;
    setUndoStack((s) => s.slice(0, -1));
    try {
      if (op.kind === "copy") {
        await deleteEntries(op.created);
        refreshPane(op.srcPane);
        refreshPane(op.destPane);
      } else if (op.kind === "move") {
        const groups = new Map<string, string[]>();
        for (const [from, to] of op.pairs) {
          const dir = parentPath(from);
          groups.set(dir, [...(groups.get(dir) ?? []), to]);
        }
        for (const [dir, paths] of groups) await moveEntries(paths, dir);
        refreshPane(op.srcPane);
        refreshPane(op.destPane);
      } else if (op.kind === "rename") {
        await renameEntry(op.newPath, basename(op.oldPath));
        refreshPane(op.paneId);
      } else if (op.kind === "create") {
        await deleteEntries([op.path]);
        refreshPane(op.paneId);
      } else if (op.kind === "delete") {
        await restoreFromTrash(op.paths);
        refreshPane(op.paneId);
      }
      setRedoStack((s) => [...s.slice(-49), op]);
    } catch (e) {
      showError(t("撤销失败：{msg}", { msg: String(e) }));
    }
  }, [undoStack, refreshPane, showError]);

  /** 重做：重放原操作 */
  const redo = useCallback(async () => {
    const op = redoStack[redoStack.length - 1];
    if (!op) return;
    setRedoStack((s) => s.slice(0, -1));
    try {
      if (op.kind === "copy") {
        await copyEntries(op.src, op.dest);
        refreshPane(op.srcPane);
        refreshPane(op.destPane);
      } else if (op.kind === "move") {
        await moveEntries(
          op.pairs.map(([from]) => from),
          op.dest,
        );
        refreshPane(op.srcPane);
        refreshPane(op.destPane);
      } else if (op.kind === "rename") {
        await renameEntry(op.oldPath, basename(op.newPath));
        refreshPane(op.paneId);
      } else if (op.kind === "create") {
        await (op.isDir
          ? createDir(parentPath(op.path), basename(op.path))
          : createFile(parentPath(op.path), basename(op.path)));
        refreshPane(op.paneId);
      } else if (op.kind === "delete") {
        await deleteEntries(op.paths);
        refreshPane(op.paneId);
      }
      setUndoStack((s) => [...s.slice(-49), op]);
    } catch (e) {
      showError(t("重做失败：{msg}", { msg: String(e) }));
    }
  }, [redoStack, refreshPane, showError]);

  // M2 分屏
  const splitPane = useCallback(
    (dir: SplitDir) => {
      if (!activeTab || !activePane) return;
      const newPane = makePane(activePane.path);
      const split = makeSplit(
        nextSplitId++,
        dir,
        { type: "pane", paneId: activePane.id },
        { type: "pane", paneId: newPane.id },
      );
      setTabs((ts) =>
        ts.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                root: replacePane(t.root, activePane.id, split),
                panes: { ...t.panes, [newPane.id]: newPane },
                activePane: newPane.id,
                title: newPane.title,
              }
            : t,
        ),
      );
    },
    [activeTab, activePane],
  );

  const closePane = useCallback(() => {
    if (!activeTab || !activePane) return;
    const root = removePane(activeTab.root, activePane.id);
    if (!root) return;
    const first = firstPaneId(root);
    setTabs((ts) =>
      ts.map((t) =>
        t.id === activeTab.id
          ? { ...t, root, activePane: first, title: t.panes[first]?.title ?? t.title }
          : t,
      ),
    );
  }, [activeTab, activePane]);

  /** 窗格头面包屑导航：作用于指定窗格（不要求是活动窗格），并激活该窗格。
   *  与 navigate 的差异：路径来自面包屑段（已是绝对路径，无需解析/补全），
   *  sftp/tags 同样走 patchPane——连接中的会话内导航不涉及连接框分支。 */
  const navigatePane = useCallback((paneId: number, path: string) => {
    navDebugPush("navigatePane", path);
    // v0.66 git:// 写法走 Git 视图打开 / 复用（含仓库校验与根归一）
    if (isGitUrl(path)) {
      void openGitView(path, paneId);
      return;
    }
    setTabs((ts) =>
      ts.map((t) => {
        const p = t.panes[paneId];
        if (!p || p.path === path) return t;
        const history = [...p.history.slice(0, p.histIndex + 1), path];
        const m = path.match(VIRTUAL_TAG_RE);
        return {
          ...t,
          activePane: paneId,
          panes: {
            ...t.panes,
            [paneId]: {
              ...p,
              path,
              title: m ? tagTitle(m[1]) : basename(path),
              tagId: m ? m[1] : undefined,
              gitView: undefined,
              history,
              histIndex: history.length - 1,
              selection: [],
              error: null,
              sftpPrompt: undefined,
            },
          },
        };
      }),
    );
  }, [openGitView]);

  /** 关闭指定窗格（窗格头关闭钮）；单窗格时 removePane 返回空 → 无操作 */
  const closePaneById = useCallback((paneId: number) => {
    setTabs((ts) => {
      const target = ts.find((t) => t.panes[paneId]);
      if (!target) return ts;
      const root = removePane(target.root, paneId);
      if (!root) return ts;
      const first = firstPaneId(root);
      return ts.map((t) =>
        t.id === target.id
          ? { ...t, root, activePane: first, title: t.panes[first]?.title ?? t.title }
          : t,
      );
    });
  }, []);

  /** SFTP 连接提示点「取消并关闭」：直接关掉这个 SFTP 窗格。
   *  分屏时只移除该窗格；标签仅此一格时关闭标签（唯一标签则回落到主目录新标签）。 */
  const dismissSftpPane = useCallback(
    (paneId: number) => {
      const cur = tabsRef.current;
      const target = cur.find((t) => t.panes[paneId]);
      if (!target) return;
      sftp.pendingRestoreRef.current = sftp.pendingRestoreRef.current.filter(
        (sp) => sp.paneId !== paneId,
      );
      const root = removePane(target.root, paneId);
      if (root) {
        const first = firstPaneId(root);
        setTabs((ts) =>
          ts.map((t) => {
            if (t.id !== target.id) return t;
            const wasActive = t.activePane === paneId;
            return {
              ...t,
              root,
              activePane: wasActive ? first : t.activePane,
              title: wasActive ? (t.panes[first]?.title ?? t.title) : t.title,
            };
          }),
        );
        return;
      }
      if (cur.length > 1) {
        closeTab(target.id);
        return;
      }
      const tab = makeTab(homePath || "/");
      setTabs([tab]);
      setActiveId(tab.id);
    },
    [closeTab, homePath, sftp.pendingRestoreRef],
  );

  const focusNextPane = useCallback(() => {
    if (!activeTab) return;
    const ids = collectPaneIds(activeTab.root);
    if (ids.length <= 1) return;
    const idx = ids.indexOf(activeTab.activePane);
    const next = ids[(idx + 1) % ids.length];
    setTabs((ts) =>
      ts.map((t) =>
        t.id === activeTab.id
          ? { ...t, activePane: next, title: t.panes[next]?.title ?? t.title }
          : t,
      ),
    );
  }, [activeTab]);

  const onRatioChange = useCallback(
    (splitId: number, ratio: number) => {
      if (!activeTab) return;
      setTabs((ts) =>
        ts.map((t) =>
          t.id === activeTab.id ? { ...t, root: setSplitRatio(t.root, splitId, ratio) } : t,
        ),
      );
    },
    [activeTab],
  );

  const resetSplitRatio = useCallback(() => {
    if (!activeTab) return;
    setTabs((ts) =>
      ts.map((t) =>
        t.id === activeTab.id ? { ...t, root: resetRatios(t.root) } : t,
      ),
    );
  }, [activeTab]);

  /** 标签页拖拽重排 */
  const reorderTab = useCallback((from: number, to: number) => {
    if (from === to) return;
    setTabs((ts) => {
      const next = [...ts];
      const [t] = next.splice(from, 1);
      next.splice(to, 0, t);
      return next;
    });
  }, []);

  // 搜索外部命令
  const openSearch = useCallback(
    (tab: "name" | "content") => {
      setSearchPaneId(activePane?.id ?? null);
      setSearchOpen(true);
      setSearchCmd({ tab, tick: Date.now() });
    },
    [activePane],
  );

  /** 打开搜索面板：冻结当前活动窗格（切换窗格不再自动重搜） */
  const openSearchPanel = useCallback(() => {
    setSearchPaneId(activePane?.id ?? null);
    setSearchOpen(true);
  }, [activePane]);
  const closeSearchPanel = useCallback(() => {
    setSearchOpen(false);
    // 关闭后焦点归还活动窗格列表（对齐 Radix Dialog 的焦点归还语义）：
    // 否则焦点落在 BODY，详情列表/图标网格的方向键要再点一下行才能用
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-pane-id="${activePane?.id}"] [data-filelist-body]`)
        ?.focus({ preventScroll: true });
    });
  }, [activePane?.id]);
  const toggleSearchPanel = useCallback(() => {
    if (searchOpen) closeSearchPanel();
    else openSearchPanel();
  }, [searchOpen, openSearchPanel, closeSearchPanel]);

  /** v0.8 窗口级缩放更新（Ctrl+滚轮，0.5–2.0，步进 0.1） */
  const setPaneZoom = useCallback((paneId: number, zoom: number) => {
    setTabs((ts) =>
      ts.map((t) => {
        const pane = t.panes[paneId];
        if (!pane) return t;
        const z = Math.min(2, Math.max(0.5, Math.round(zoom * 10) / 10));
        return { ...t, panes: { ...t.panes, [paneId]: { ...pane, zoom: z } } };
      }),
    );
  }, []);

  // ---- v0.27 视图模式 / 图标档位（每窗格独立，随会话保存） ----
  const setPaneViewMode = useCallback((paneId: number, mode: ViewMode) => {
    setTabs((ts) =>
      ts.map((t) => {
        const pane = t.panes[paneId];
        if (!pane) return t;
        return { ...t, panes: { ...t.panes, [paneId]: { ...pane, viewMode: mode } } };
      }),
    );
  }, []);
  const setPaneIconSize = useCallback((paneId: number, size: IconSize) => {
    setTabs((ts) =>
      ts.map((t) => {
        const pane = t.panes[paneId];
        if (!pane) return t;
        return { ...t, panes: { ...t.panes, [paneId]: { ...pane, iconSize: size } } };
      }),
    );
  }, []);

  // ---- v0.27 图标自由摆放位置表（应用数据目录集中存储，防抖整表写回） ----
  const [iconPositions, setIconPositions] = useState<IconPositionMap>({});
  const iconPosTimer = useRef<number | null>(null);
  useEffect(() => {
    iconPositionsLoad()
      .then((m) => setIconPositions(m ?? {}))
      .catch((e) => console.warn("[rdir] 图标位置表读取失败：", e));
  }, []);
  const persistIconPositions = useCallback((next: IconPositionMap) => {
    if (iconPosTimer.current) window.clearTimeout(iconPosTimer.current);
    iconPosTimer.current = window.setTimeout(() => {
      iconPositionsSave(next).catch((e) => console.warn("[rdir] 图标位置表保存失败：", e));
    }, 600);
  }, []);
  const setIconPosition = useCallback(
    (dir: string, name: string, slot: [number, number]) => {
      setIconPositions((prev) => {
        const dirMap = { ...(prev[dir] ?? {}), [name]: slot };
        const next = { ...prev, [dir]: dirMap };
        persistIconPositions(next);
        return next;
      });
    },
    [persistIconPositions],
  );
  const clearIconPositions = useCallback(
    (dir: string) => {
      setIconPositions((prev) => {
        if (!(dir in prev)) return prev;
        const next = { ...prev };
        delete next[dir];
        persistIconPositions(next);
        return next;
      });
    },
    [persistIconPositions],
  );

  // ---- v0.27.1 大图标「自动排列」目录集合（localStorage，访达「保持排列方式」语义） ----
  const [autoArrangeDirs, setAutoArrangeDirs] = useState<string[]>(() => loadAutoArrangeDirs());
  const toggleAutoArrangeDir = useCallback((dir: string) => {
    setAutoArrangeDirs((prev) => {
      const next = prev.includes(dir) ? prev.filter((d) => d !== dir) : [...prev, dir];
      saveAutoArrangeDirs(next);
      return next;
    });
  }, []);

  /** v0.8 压缩选中项（zip / tar / tgz，仅打包，进度走 transfer-progress） */
  const doCompress = useCallback(
    async (paneId: number, paths: string[], format: "zip" | "tar" | "tgz") => {
      const pane = tabs.find((t) => t.panes[paneId])?.panes[paneId];
      if (!pane || paths.length === 0) return;
      try {
        registerTaskMeta(
          "compress",
          paths.length === 1
            ? basename(paths[0])
            : t("{name} 等 {n} 项", { name: basename(paths[0]), n: paths.length }),
          "",
        );
        const out = await compressItems(paths, pane.path, format);
        refreshPane(paneId);
        // 归档消息改走左下角气泡（与「已粘贴」同一张卡片），不再落状态栏小字
        flashClipboardTip(t("已生成 {name}", { name: basename(out) }), 2400);
      } catch (e) {
        flashErrorTip(t("压缩失败：{msg}", { msg: String(e) }));
      }
    },
    [tabs, refreshPane, flashClipboardTip, flashErrorTip],
  );

  /** v0.32 弹解压密码框（Promise 在提交/关闭时兑现：true=已解压成功 / false=放弃） */
  const promptExtractPassword = useCallback(
    (req: { name: string; archivePath: string; targetDir: string; paneId: number; wrong: boolean }) =>
      new Promise<boolean>((resolve) => setExtractPw({ ...req, resolve })),
    [],
  );

  /** v0.32 解压压缩包：here/folder/choose 三种落点；加密包弹密码框就地重试 */
  const doExtract = useCallback(
    async (paneId: number, paths: string[], mode: "here" | "folder" | "choose") => {
      const pane = tabs.find((t) => t.panes[paneId])?.panes[paneId];
      if (!pane || paths.length === 0) return;
      const archives = paths
        .map((p) => pane.entries.find((e) => e.path === p))
        .filter((e): e is FileEntry => !!e && !e.is_dir && isArchiveExt(e.extension));
      if (archives.length === 0) return;
      let targetDir = pane.path;
      if (mode === "choose") {
        const picked = await webDialogOpen({
          title: t("选择解压目标目录"),
          multiple: false,
          directory: true,
        });
        if (!picked || Array.isArray(picked)) return;
        targetDir = picked;
      }
      for (const a of archives) {
        // v0.52 覆盖确认重试环：撞名（EXTRACT_CONFLICT）→ 确认后带 overwrite 重解
        registerTaskMeta("extract", basename(a.name), basename(targetDir));
        let overwrite = false;
        for (;;) {
          try {
            const out = await extractArchive(
              a.path,
              targetDir,
              mode === "folder" ? "folder" : "smart",
              undefined,
              overwrite,
            );
            refreshPane(paneId);
            // 解到别处时同步刷新展示该目录的其他窗格
            if (targetDir !== pane.path) {
              const ids = tabs
                .flatMap((t) => Object.values(t.panes))
                .filter((p) => p.path === targetDir && p.id !== paneId)
                .map((p) => p.id);
              if (ids.length > 0) refreshPanes(ids);
            }
            // 解压完成统一进任务面板成功态（绿色荧光状态列 + 详情），不再另弹气泡
            showExtractSuccess(t("已解压到 {name}（{n} 项）", { name: basename(out.dest), n: out.files }));
            break;
          } catch (e) {
            const msg = String(e);
            if (msg === "NEED_PASSWORD" || msg === "WRONG_PASSWORD") {
              // 密码框内就地重试，true = 已解压成功
              const ok = await promptExtractPassword({
                name: a.name,
                archivePath: a.path,
                targetDir,
                paneId,
                wrong: msg === "WRONG_PASSWORD",
              });
              // prompt 内部已就地重解成功（true）——本归档完成，退出重试环
              if (!ok) return;
              break;
            }
            if (msg.startsWith("EXTRACT_CONFLICT|")) {
              // v0.52 撞名不再静默编号：弹覆盖确认（覆盖=原名合并；取消=放弃本次解压）
              const destName = msg.slice("EXTRACT_CONFLICT|".length) || a.name.replace(/\.[^.]+$/, "");
              const ok = await appConfirm({
                title: t("解压目标已存在"),
                message: t("已存在同名文件夹「{name}」。覆盖将合并写入其中（同名文件将被替换）；取消则放弃本次解压。", { name: destName }),
                confirmLabel: t("覆盖解压"),
              });
              if (ok) {
                overwrite = true;
                continue;
              }
              return;
            }
            showTransferError(e);
            return;
          }
        }
      }
    },
    [tabs, refreshPane, refreshPanes, showExtractSuccess, showTransferError, promptExtractPassword, appConfirm],
  );

  // 快捷键：统一 keydown 分发（动作注册表 keymap.ts）
  const actionsRef = useRef<Record<string, () => void>>({});
  actionsRef.current = {
    goUp: () => void goUp(),
    goBack: () => goBack(),
    goForward: () => goForward(),
    refresh: () => refresh(),
    focusAddress: () => setAddressFocusTick((t) => t + 1),
    goHome: () => homePath && navigate(homePath),
    selectAll: () => activePane && selectAllIn(activePane.id),
    invertSelection: () => activePane && invertSelectionIn(activePane.id),
    clearSelection: () => {
      // 预览面板展开时按 Esc = 退出预览：同时收起面板，避免清空选中后留下空白预览窗
      if (previewPrefs.expanded) updatePreviewPrefs({ expanded: false });
      if (activePane) clearSelection(activePane.id);
      if (renaming) setRenaming(null);
    },
    copy: () => doCopy(),
    cut: () => doCut(),
    paste: () => pasteIntoActiveTarget(),
    duplicate: () => void doDuplicate(),
    rename: () => {
      if (activePane?.selection.length === 1) {
        const path = activePane.selection[0];
        // 树形图选中嵌套子项时不在 pane.entries（children 由树组件本地持有）→
        // stat_entry 异步补真实元数据再起改名（同预览栏 statEntry 兜底，fix-keymap F2）
        void resolveSelectedEntry(activePane, path).then((e) => e && startRename(activePane.id, e));
      }
    },
    open: () => {
      if (activePane?.selection.length === 1) {
        const path = activePane.selection[0];
        void resolveSelectedEntry(activePane, path).then((e) => e && openEntry(activePane.id, e));
      }
    },
    delete: () => void doDelete(),
    deletePermanent: () => void doDeletePermanent(),
    newFolder: () => activePane && void createAndRename(activePane.id, "dir"),
    newFile: () => activePane && void createAndRename(activePane.id, "file"),
    copyPath: () => {
      if (activePane?.selection[0]) copyPath(activePane.selection[0]);
    },
    // v0.47 快捷比较（右键「比较所选两个文件」同路径）；v0.56：
    // - 支持左右分屏各选一个文件（此前只认活动窗格，跨窗格选择时静默失效）
    // - 数量不符 / 含文件夹 / 解析失败时给出提示（此前静默忽略，看起来像快捷键坏了）
    compareSelected: () => {
      const pane = activePane;
      if (!pane) return;
      const others = activeTab
        ? collectPaneIds(activeTab.root)
            .filter((pid) => pid !== pane.id)
            .map((pid) => activeTab.panes[pid])
            .filter((p): p is PaneState => !!p)
        : [];
      const picks = pickComparePaths(pane, others);
      if (!picks) {
        flashClipboardTip(
          t("比较需要两个文件（当前窗格选中 {n} 个）", { n: String(pane.selection.length) }),
          2200,
        );
        return;
      }
      if (picks[0].path === picks[1].path) {
        flashClipboardTip(t("请选择两个不同的文件进行比较"), 2200);
        return;
      }
      void Promise.all(
        picks.map(({ paneId, path }) => {
          const owner = activeTab?.panes[paneId] ?? pane;
          return resolveSelectedEntry(owner, path);
        }),
      ).then(([a, b]) => {
        if (!a || !b) {
          flashErrorTip(t("读取所选文件失败，无法比较"));
          return;
        }
        if (a.is_dir || b.is_dir) {
          flashClipboardTip(t("文件夹不能参与文件比较，请选择两个文件"), 2200);
          return;
        }
        handleCompareSelected([a.path, b.path]);
      });
    },
    undo: () => void undo(),
    redo: () => void redo(),
    properties: () => setShowProperties((v) => !v),
    newTab: () => newTab(),
    closeTab: () => (settingsActive ? closeSettings() : activeTab && closeTab(activeTab.id)),
    nextTab: () => cycleTab(1),
    prevTab: () => cycleTab(-1),
    reopenTab: () => reopenTab(),
    jumpTab1: () => jumpTab(1),
    jumpTab2: () => jumpTab(2),
    jumpTab3: () => jumpTab(3),
    jumpTab4: () => jumpTab(4),
    jumpTab5: () => jumpTab(5),
    jumpTab6: () => jumpTab(6),
    jumpTab7: () => jumpTab(7),
    jumpTab8: () => jumpTab(8),
    jumpTab9: () => jumpTab(9),
    listTabs: () => setTabListTick((n) => n + 1),
    splitRow: () => splitPane("row"),
    splitCol: () => splitPane("col"),
    focusNextPane: () => focusNextPane(),
    closePane: () => closePane(),
    resetSplitRatio: () => resetSplitRatio(),
    focusSearch: () => openSearch("name"),
    focusSearchContent: () => openSearch("content"),
    toggleHidden: () => setShowHidden((v) => !v),
    viewDetails: () => {
      if (activePane) setPaneViewMode(activePane.id, "details");
    },
    viewIcons: () => {
      if (activePane) setPaneViewMode(activePane.id, "icons");
    },
    viewTree: () => {
      if (activePane) setPaneViewMode(activePane.id, "tree");
    },
    toggleTheme: () => toggleTheme(),
    openSettings: () => openSettings(),
    // v0.54 F1 打开独立快捷键一览（再按 F1/Esc 关闭）；改键仍在设置 → 快捷键
    openHelp: () => setShortcutsHelpOpen((v) => !v),
    toggleSyncResults: () => {
      if (!syncLinkRef.current) {
        showError(t("未开启同步比对（命令面板或右上 ⋮ 菜单 → 工具 可开启）"));
        return;
      }
      setSyncResultsOpen((v) => !v);
    },
    // v0.41 空格：未启用时一键开启（启用+展开，点文件即预览）；启用中 = 拉出/收起拉门。
    // 整体关闭只走标题栏按钮/设置——避免焦点在行上时按空格把预览整个关掉（行内消费后无法再开）
    togglePreview: () => {
      if (!previewPrefs.enabled) {
        updatePreviewPrefs({ enabled: true, expanded: true });
        return;
      }
      updatePreviewPrefs({ expanded: !previewPrefs.expanded });
    },
    toggleSidebar: () => toggleSidebar(),
    toggleBrowse: () => {
      if (browseOpen) {
        setBrowseOpen(false);
        setBrowseImagesOnly(false);
        return;
      }
      if (browseList.length === 0) {
        showError(t("当前目录没有可预览的图片或文档"));
        return;
      }
      setBrowseImagesOnly(false);
      setBrowseOpen(true);
    },
    // v0.39 主题调色盘：mod+alt+p 打开 / 展开 / 收回墙内（与预览栏同款滑门）
    toggleThemeStudio: () => {
      // 调色盘需要背后文件界面做实时预览：未打开时先切回文件标签
      if (!studio) setSettingsActive(false);
      toggleThemeStudio();
    },
    // v0.20 命令面板 + 无默认键位的应用命令（面板 / ⋮ 菜单共用此分发表）
    commandPalette: () => setPaletteOpen((v) => !v),
    // 标签收藏夹面板（mod+b，与命令面板同款开关语义）
    openFavorites: () => setFavoritesOpen((v) => !v),
    // v0.34 主动保存会话布局（mod+s，与退出保存 / 自动保存共用同一入口）
    saveSession: () => void saveSessionNow(),
    // v0.23 「退出」统一走确认对话框（与窗口 X 一致），不再静默保存退出
    quit: () => setCloseDialogOpen(true),
    openDiff: () => openDiff(),
    // v0.52 批量改名：对活动窗格当前选中打开（无选中 → 窗口内切「当前目录匹配」模式）
    batchRename: () => {
      if (!activePane) return;
      const entries = activePane.selection
        .map((p) => activePane.entries.find((x) => x.path === p))
        .filter((e): e is FileEntry => !!e);
      setBatchRenameReq({ paneId: activePane.id, entries });
    },
    openSyncDiff: () => toggleSyncDiff(),
    openGitDiff: () => setGitDiffOpen(true),
    openGitView: () => openGitViewForActivePane(),
    toggleExtensions: () => toggleExtensions(),
    checkUpdate: () => void checkUpdate(false),
    openRepo: () => openRepo(),
    openDocs: () => openDocs(),
  };

  /** 命令面板条目 = ACTIONS 注册表（键位提示跟随自定义键位）+ 无键位的应用命令 */
  const paletteItems: CommandItem[] = useMemo(
    () => [
      ...ACTIONS.map((a) => ({
        id: a.id,
        label: a.label,
        group: a.group,
        binding: bindingOf(a),
      })),
      { id: "openDiff", label: "差异比对（左右窗格）…", group: "工具" },
      { id: "batchRename", label: "批量改名…", group: "工具" },
      {
        id: "openSyncDiff",
        label: syncLink ? "断开同步比对" : "同步比对（左右窗格）",
        group: "工具",
      },
      { id: "openGitDiff", label: "打开 Git Diff…", group: "工具" },
      { id: "toggleExtensions", label: "显示 / 隐藏文件扩展名", group: "视图 / 全局" },
      { id: "checkUpdate", label: "检查更新…", group: "帮助" },
      { id: "openRepo", label: "打开 GitHub 仓库", group: "帮助" },
      { id: "openDocs", label: "打开使用指南", group: "帮助" },
      { id: "quit", label: "退出（询问是否保存会话）", group: "文件" },
    ],
    // keymapVer：bindingOf 读模块级自定义键位（非响应式），键位变化后重算
    [syncLink, keymapVer],
  );

  // v0.34.1 弹层打开时暂停全局快捷键分发。syncResultsOpen / browseOpen 不算弹层：
  // mod+shift+x / mod+shift+e 是它们文档化的开关键位，保持可切换。
  const modalActive =
    searchOpen ||
    shortcutsHelpOpen ||
    paletteOpen ||
    favoritesOpen ||
    shareDialogOpen ||
    sharePanelOpen ||
    closeDialogOpen ||
    gitDiffOpen ||
    !!comparePickFor ||
    !!diffTarget ||
    !!textDiffSource ||
    !!conflictReq ||
    !!appConfirmReq ||
    !!confirmDelete ||
    !!propertiesEntries ||
    !!batchRenameReq ||
    !!gitOutputId ||
    gitBranchDialogOpen ||
    sftp.connectOpen ||
    sftp.masterKeyOpen ||
    sftp.importPwOpen ||
    sftp.exportPwOpen ||
    !!extractPw;
  const modalActiveRef = useRef(false);
  modalActiveRef.current = modalActive;
  // 面板类（命令面板 / 收藏夹）打开时，输入框内 mod+k / mod+b 仍放行以便收起
  const paletteKeyRef = useRef(false);
  paletteKeyRef.current = paletteOpen || favoritesOpen;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable === true;
      // v0.34.1 任意弹层打开时暂停全局分发（syncResultsOpen/browseOpen 除外：
      // mod+shift+x / mod+shift+e 是文档化的开关键位）。否则 Delete 会在比对模态
      // 后面拉起隐形确认框、⌘⇧F 会隔着弹层打开搜索面板、Esc 还会顺带清空文件选中。
      // 弹层自身的 Esc/Enter 由各组件的监听器处理，不经过这里。
      if (typing) {
        const combo = keyEventString(e);
        // 输入框聚焦时拦截"刷新"类快捷键，避免漏到 WebView 触发整页重载（状态全丢）
        if ((combo === "f5" || combo === "mod+r") && !modalActiveRef.current && !settingsActiveRef.current) {
          e.preventDefault();
          actionsRef.current.refresh?.();
        }
        // 命令面板开关在输入框内也放行（地址栏/搜索框中 Ctrl+K 直达）；
        // 面板自身打开时放行以便再次按键收起，其余弹层打开时拦截
        if ((combo === "mod+k" || combo === "mod+shift+p") && (!modalActiveRef.current || paletteKeyRef.current)) {
          e.preventDefault();
          actionsRef.current.commandPalette?.();
        }
        // 收藏夹面板同理放行（地址栏打字时 Ctrl+B 直达）
        if (combo === "mod+b" && (!modalActiveRef.current || paletteKeyRef.current)) {
          e.preventDefault();
          actionsRef.current.openFavorites?.();
        }
        return;
      }
      if (modalActiveRef.current) return;
      const combo = keyEventString(e);
      const action = findAction(combo);
      if (!action) return;
      // v0.72 设置标签激活：只放行应用级动作（切标签/命令面板/主题等），屏蔽文件与窗格类快捷键
      if (settingsActiveRef.current && !SETTINGS_ALLOWED_ACTION_IDS.has(action.id)) return;
      // 有非空文本选区时 mod+c 交给 WebView 原生复制（预览文字优先），不抢去做「复制文件」。
      // 点/框选文件会清掉文本选区，文件复制自动恢复，不需要额外状态。
      const sel = window.getSelection();
      if (action.id === "copy" && sel && !sel.isCollapsed) return;
      // 光标/选区在预览文本里（点进去或拖选过）：mod+x 忽略（预览只读，没有可剪的），
      // mod+a 全选预览文本（原生全选会把整个界面都选上）。点文件后选区离开预览，两者恢复原语义。
      const anchor = sel?.anchorNode;
      const host = anchor instanceof Element ? anchor : anchor?.parentElement;
      const pre = host?.closest('[data-testid="preview-text"] pre');
      if (pre && action.id === "cut") {
        e.preventDefault();
        return;
      }
      if (pre && action.id === "selectAll") {
        const range = document.createRange();
        range.selectNodeContents(pre);
        sel?.removeAllRanges();
        sel?.addRange(range);
        e.preventDefault();
        return;
      }
      const fn = actionsRef.current[action.id];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** v0.54 压缩包查看：预览栏 archive 卡 / 浏览窗口共用的应用侧能力装配。
   *  非 zip / 插件停用 → undefined（PreviewBody 回退信息卡） */
  const makeArchiveUi = useCallback(
    (entry: FileEntry | null): ArchiveUiProps | undefined => {
      if (!pluginArchive || !entry || !browsableArchiveOf(entry.name)) return undefined;
      // zip_list 走本地文件系统打开压缩包：远程 zip（sftp/http/nfs）不接入，回退信息卡
      if (isSftpPath(entry.path) || isNfsPath(entry.path) || isHttpPath(entry.path)) return undefined;
      return {
        big: entry.size > ARCHIVE_INLINE_MAX_BYTES,
        onOpenBrowse: () => setZipBrowseReq({ path: entry.path }),
        onConfirm: (r) => appConfirm(r),
        onError: showError,
        onNotify: (msg) => showExtractSuccess(msg),
        onPickFiles: async () => {
          const picked = await webDialogOpen({ title: t("选择要添加的文件"), multiple: true });
          if (!picked) return null;
          return Array.isArray(picked) ? picked : [picked];
        },
        onRefreshTarget: () => {
          const p = activePane;
          if (p) refreshPane(p.id);
        },
        targetDir: activePane?.path ?? "",
      };
    },
    [pluginArchive, appConfirm, showError, showExtractSuccess, refreshPane, activePane, t],
  );

  // SplitView handlers — useMemo 稳定引用：依赖全部是 useCallback 函数与低频状态，
  // 传输进度等高频状态更新不重建本对象，配合 PaneView 的 React.memo 阻断全树重渲染。
  const handlers: PaneHandlers = useMemo<PaneHandlers>(() => ({
    onSort: (paneId, key: SortKey) => {
      setTabs((ts) =>
        ts.map((t) => {
          const pane = t.panes[paneId];
          if (!pane) return t;
          const same = pane.sortKey === key;
          const sortDir: SortDir =
            same
              ? pane.sortDir === "asc"
                ? "desc"
                : "asc"
              : key === "name"
                ? "asc"
                : "desc";
          const updated = { ...pane, sortKey: key, sortDir };
          return { ...t, panes: { ...t.panes, [paneId]: updated } };
        }),
      );
    },
    onSelect: select,
    onSelectRange: selectRange,
    onClearSelection: clearSelection,
    onOpen: openEntry,
    onPreviewImage: openImageViewer,
    onOpenFile: openFileExternal,
    onRevealPath: revealPath,
    onMiddleOpen: (_paneId, path) => newTab(path),
    openers,
    shells,
    vscodeDetected: vscodeOk,
    gitTools,
    pluginGit,
    onGitAction: handleGitAction,
    pluginOpener: plugins?.find((p) => p.id === "opener")?.enabled ?? true,
    pluginTerminal: plugins?.find((p) => p.id === "terminal")?.enabled ?? true,
    onOpenWith: handleOpenWith,
    elevated,
    onRunAsAdmin: handleRunAsAdmin,
    onOpenTerminal: handleOpenTerminal,
    onOpenVscode: handleOpenVscode,
    onOpenGitTool: handleOpenGitTool,
    quickTools,
    onOpenQuickTool: handleOpenQuickTool,
    onConfigureQuickTools: openQuickToolsSettings,
    onAddCustomOpener: handleAddCustomOpener,
    onCopy: (paneId, paths) => doCopy(paneId, paths),
    onCut: (paneId, paths) => doCut(paneId, paths),
    onDelete: (paneId, paths) => void doDelete(paneId, paths),
    onRename: startRename,
    onBatchRename: (paneId, entries) => setBatchRenameReq({ paneId, entries }),
    onRenameCommit: (path, name) => void commitRename(path, name),
    onRenameCancel: () => setRenaming(null),
    onTagRename: (path, name) => void renameTagEntry(path, name),
    entryAliases,
    onCopyPath: copyPath,
    onRefresh: refreshPane,
    onDropPaths: (src, paths, op, target) => void doDropPaths(src, paths, op, target),
    onDragOverChange: setDragOver,
    onDropTag: assignTagPaths,
    onTagHover: setTagDropTarget,
    onActivate: setActivePane,
    onRatioChange,
    onNewFolder: (paneId) => void createAndRename(paneId, "dir"),
    onNewFile: (paneId) => void createAndRename(paneId, "file"),
    onShareDir: async (dir) => {
      setShareDir(dir);
      // 检查是否已有同目录的活跃分享
      try {
        const sessions = await shareList();
        const existing = sessions.find((s) => s.dir === dir);
        if (existing) {
          // 已有活跃分享 → 打开分享面板查看当前配置
          setSharePanelOpen(true);
          return;
        }
      } catch {
        /* ignore */
      }
      setShareDialogOpen(true);
    },
    onPaste: (paneId, destDir) => void doPaste(paneId, destDir),
    onUndo: () => void undo(),
    onRedo: () => void redo(),
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    onSelectAll: selectAllIn,
    onInvertSelection: invertSelectionIn,
    onToggleTag: toggleTag,
    onToggleQuick: toggleQuick,
    onZoomChange: setPaneZoom,
    onViewModeChange: setPaneViewMode,
    onIconSizeChange: setPaneIconSize,
    onSetIconPosition: setIconPosition,
    onClearIconPositions: clearIconPositions,
    iconPositions,
    autoArrangeDirs,
    onToggleAutoArrange: toggleAutoArrangeDir,
    onDropIntoDir: doDropIntoDir,
    onBack: goBack,
    onForward: goForward,
    onCompress: (paneId, paths, fmt) => void doCompress(paneId, paths, fmt),
    onExtract: (paneId, paths, mode) => void doExtract(paneId, paths, mode),
    onCreateShortcuts: doCreateShortcuts,
    menuCfg,
    onProperties: (list) => setPropertiesEntries(list),
    onCheckLock: (paths) => setLockInfo({ paths }),
    // v0.54 压缩包查看：右键「查看内容」→ 小 zip 内嵌预览栏 / 大 zip 浏览窗口
    // （双击已走 openEntry 同语义分支；插件停用时 onBrowseArchive 缺省，菜单项不显示）
    onBrowseArchive: pluginArchive
      ? (paneId, entry) => {
          if (!browsableArchiveOf(entry.name)) return;
          if (entry.size <= ARCHIVE_INLINE_MAX_BYTES) {
            // 预览栏内容跟随焦点窗格主选中：右键目标未必在选中态，先聚焦
            setTabs((ts) =>
              ts.map((tab) => {
                const pane = tab.panes[paneId];
                if (!pane) return tab;
                return { ...tab, panes: { ...tab.panes, [paneId]: { ...pane, selection: [entry.path] } } };
              }),
            );
            if (!previewPrefs.enabled || !previewPrefs.expanded) {
              updatePreviewPrefs({ enabled: true, expanded: true });
            }
          } else {
            setZipBrowseReq({ path: entry.path });
          }
        }
      : undefined,
    onPropertiesDir: (dir) => {
      // 空白处右键：统计当前目录本身（不受地址栏选中路径影响）
      void statEntry(dir)
        .then((e) => setPropertiesEntries([e]))
        .catch((err) => showError(String(err)));
    },
    onDiff: openDiff,
    onSyncDiff: toggleSyncDiff,
    onNavigatePane: navigatePane,
    onClosePane: closePaneById,
    onSftpConnect: (paneId) => void connectSftpPane(paneId),
    onSftpDismiss: dismissSftpPane,
    onSetCompareBase: handleSetCompareBase,
    onCompareWithBase: handleCompareWithBase,
    onComparePick: (entry) => setComparePickFor(entry),
    onCompareSelected: handleCompareSelected,
    onViewPatch: (path) => setTextDiffSource({ kind: "patchFile", path }),
    // v0.66 Git 视图（git:// 窗格）：宿主能力 + 退出 / 子视图回写 / 分支对话框开合
    gitViewHost,
    onGitViewExit: exitGitViewForPane,
    onGitViewChange: (paneId, view) =>
      setTabs((ts) =>
        ts.map((t) => {
          const p = t.panes[paneId];
          if (!p?.gitView || p.gitView.view === view) return t;
          return { ...t, panes: { ...t.panes, [paneId]: { ...p, gitView: { ...p.gitView, view } } } };
        }),
      ),
    onGitBranchDialog: setGitBranchDialogOpen,
  }), [
    // 值依赖（对象/数组仅低频变化；长度是原始值）
    openers,
    shells,
    vscodeOk,
    gitTools,
    plugins,
    elevated,
    previewPrefs,
    updatePreviewPrefs,
    undoStack.length,
    redoStack.length,
    // 函数依赖（均为 useCallback 稳定引用）
    select,
    selectRange,
    clearSelection,
    openEntry,
    openImageViewer,
    openFileExternal,
    revealPath,
    navigatePane,
    closePaneById,
    connectSftpPane,
    dismissSftpPane,
    newTab,
    handleOpenWith,
    handleRunAsAdmin,
    handleOpenTerminal,
    handleOpenVscode,
    handleOpenGitTool,
    handleGitAction,
    gitViewHost,
    exitGitViewForPane,
    quickTools,
    openQuickToolsSettings,
    handleAddCustomOpener,
    doCopy,
    doCut,
    doDelete,
    startRename,
    commitRename,
    renameTagEntry,
    entryAliases,
    copyPath,
    refreshPane,
    doDropPaths,
    doDropIntoDir,
    assignTagPaths,
    setPaneViewMode,
    setPaneIconSize,
    setIconPosition,
    clearIconPositions,
    iconPositions,
    autoArrangeDirs,
    toggleAutoArrangeDir,
    createAndRename,
    doPaste,
    undo,
    redo,
    selectAllIn,
    invertSelectionIn,
    toggleTag,
    toggleQuick,
    goBack,
    goForward,
    doCompress,
    doExtract,
    openDiff,
    toggleSyncDiff,
    handleSetCompareBase,
    handleCompareWithBase,
    handleCompareSelected,
    showError,
    onRatioChange,
    setActivePane,
  ]);

  // Set 化 + 仅在活动窗格数据变化时重算：避免全选万级条目时每次渲染 O(n·m) 字符串比较
  const selectedSize = useMemo(() => {
    if (!activePane) return 0;
    const sel = new Set(activePane.selection);
    return activePane.entries.reduce((s, e) => (sel.has(e.path) ? s + e.size : s), 0);
  }, [activePane]);

  /** 地址栏显示路径（v0.14）：单选文件时直接显示其完整路径；否则当前目录。
   *  v0.66 Git 视图窗格显示 git:// 写法（可编辑回车重新解析）。 */
  const addressPath = (() => {
    if (!activePane) return "";
    const gv = gitViewOf(activePane);
    if (gv) return gitUrlOf(activePane.path, gv.view);
    if (activePane.selection.length === 1) return activePane.selection[0];
    const m = activePane.path.match(VIRTUAL_TAG_RE);
    return m ? tagTitle(m[1], tagNames) : activePane.path;
  })();

  return (
    <LanguageProvider language={language} onLanguageChange={changeLanguage}>
    <>
    {splashVisible && (
      <div
        className={
          "fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-background transition-opacity duration-500 " +
          (splashFading ? "opacity-0" : "opacity-100")
        }
      >
        <div className="relative flex h-12 w-48 items-center justify-center overflow-hidden">
          <Bird
            className="absolute text-primary"
            style={{
              width: 32,
              height: 32,
              animation: "rdir-bird-fly 1.2s ease-in-out forwards",
            }}
          />
        </div>
        <div className="mt-4 h-0.5 w-48 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full bg-primary"
            style={{ animation: "rdir-progress 1.2s ease-out forwards" }}
          />
        </div>
        <style>{`
          @keyframes rdir-bird-fly {
            0% { left: -40px; transform: translateY(0); }
            25% { transform: translateY(-6px); }
            50% { transform: translateY(2px); }
            75% { transform: translateY(-4px); }
            100% { left: 100%; transform: translateY(0); }
          }
          @keyframes rdir-progress {
            0% { width: 0%; }
            70% { width: 85%; }
            100% { width: 100%; }
          }
        `}</style>
      </div>
    )}
    {/* 应用发起的原生/HTML5 拖拽会话跟手拖影（v0.49 特性4 补口）：Windows 原生
        CF_HDROP 拖拽时 WebView2 区域内系统拖拽影像不可见（实测「毫无抓住的感觉」），
        应用自绘 DragGhost 内容；位置命令式驱动（over 高频不进 React），内容仅在
        paths/op/落点变化时重渲染。素=瞬时显隐,雅=透明度过渡 */}
    <div
      ref={nativeGhostRef}
      data-native-ghost=""
      className="pointer-events-none fixed left-0 top-0 z-[55] opacity-0 [transition:opacity_var(--rdir-anim-dur)_linear]"
      style={{ transform: "translate(0px, 0px)" }}
    >
      {nativeGhostInfo && (
        <DragGhostCards
          paths={nativeGhostInfo.paths}
          op={nativeGhostInfo.op}
          entries={nativeGhostInfo.entries ?? entriesOfPane(nativeGhostInfo.sourcePaneId)}
          dropDir={nativeGhostInfo.dropDir}
          hint={
            nativeGhostInfo.hint === "trash"
              ? t("松开删除")
              : nativeGhostInfo.hint === "cancel"
                ? t("松开取消")
                : null
          }
        />
      )}
    </div>
    {/* 落点确认徽章（v0.49 特性4）：仅外部拖入（资源管理器 → 应用）会话——外部文件
        不在应用条目表、无拖影内容可渲染，悬停目录条目时跟手显示「复制到「目录名」」。
        位置命令式直写（updateDropBadge），left/top 不进 JSX——挂载初值由 layout
        effect 在首帧绘制前补写，渲染期样式不会把命令式位置打回旧值 */}
    {dropBadge && (
      <div
        ref={dropBadgeRef}
        data-drop-badge=""
        className="pointer-events-none fixed z-[60]"
      >
        <div className="flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary shadow-elevate backdrop-blur-sm">
          <span className="truncate">
            {dropBadge.op === "move"
              ? t("移动到「{name}」", { name: dropBadge.name })
              : t("复制到「{name}」", { name: dropBadge.name })}
          </span>
        </div>
      </div>
    )}
    <div
      className="flex flex-col overflow-hidden bg-background text-foreground"
      // 根元素带 CSS zoom（界面字体缩放）时，100vh 会被放大成 100vh×zoom 导致整页
      // 溢出滚动、状态栏被顶出视口；高度按 zoom 折算后视觉上恰好占满一屏（v0.18.3）
      style={{ height: "calc(100vh / var(--rdir-zoom, 1))" }}
    >
      <TabBar
        tabs={tabs.map((t) => ({ id: t.id, title: t.customTitle ?? t.title }))}
        tagColors={tabTagColors}
        tabIcons={tabGitIcons}
        activeId={activeId}
        onSelect={selectTab}
        onClose={closeTab}
        onNew={newTab}
        onReorder={reorderTab}
        onRename={renameTab}
        onReopen={reopenTab}
        canReopen={closedTabsRef.current.length > 0}
        onCloseOthers={closeOtherTabs}
        onCloseRight={closeTabsToRight}
        onFavoriteTab={addFavorite}
        onOpenFavorites={() => setFavoritesOpen(true)}
        openListTick={tabListTick}
        utilityTab={
          settingsOpen
            ? {
                title: t("设置"),
                icon: <Settings className="h-3.5 w-3.5" />,
                active: settingsActive,
                onSelect: () => setSettingsActive(true),
                onClose: closeSettings,
              }
            : undefined
        }
        trailing={
          <AppMenu
            keymapVersion={keymapVer}
            onOpenPalette={() => setPaletteOpen(true)}
            onOpenFavorites={() => setFavoritesOpen(true)}
            onBatchRename={() => {
              if (!activePane) return;
              const entries = activePane.selection
                .map((p) => activePane.entries.find((x) => x.path === p))
                .filter((e): e is FileEntry => !!e);
              setBatchRenameReq({ paneId: activePane.id, entries });
            }}
            onNewTab={() => newTab()}
            onCloseTab={() => activeTab && closeTab(activeTab.id)}
            onSaveSession={() => void saveSessionNow()}
            onQuit={() => setCloseDialogOpen(true)}
            onNewFolder={() => activePane && void createAndRename(activePane.id, "dir")}
            onNewFile={() => activePane && void createAndRename(activePane.id, "file")}
            onUndo={() => void undo()}
            canUndo={undoStack.length > 0}
            onRedo={() => void redo()}
            canRedo={redoStack.length > 0}
            onCopy={() => doCopy()}
            onCut={() => doCut()}
            onPaste={() => pasteIntoActiveTarget()}
            canPaste={!!activePane}
            onDuplicate={() => void doDuplicate()}
            canDuplicate={(activePane?.selection.length ?? 0) > 0}
            onRename={() => {
              if (activePane?.selection.length === 1) {
                const e = activePane.entries.find((x) => x.path === activePane.selection[0]);
                if (e) startRename(activePane.id, e);
              }
            }}
            canRename={(activePane?.selection.length ?? 0) === 1}
            onDelete={() => void doDelete()}
            canDelete={(activePane?.selection.length ?? 0) > 0}
            onCopyPath={() => {
              if (activePane?.selection[0]) copyPath(activePane.selection[0]);
            }}
            onToggleProperties={() => setShowProperties((v) => !v)}
            onToggleHidden={() => setShowHidden((v) => !v)}
            showHidden={showHidden}
            onToggleExtensions={toggleExtensions}
            showExtensions={showExtensions}
            viewMode={activePane?.viewMode ?? "details"}
            onViewModeChange={(mode) => activePane && setPaneViewMode(activePane.id, mode)}
            onToggleSearch={toggleSearchPanel}
            onRefresh={refresh}
            onBack={goBack}
            onForward={goForward}
            onUp={goUp}
            onHome={() => homePath && navigate(homePath)}
            onSplitRow={() => splitPane("row")}
            onSplitCol={() => splitPane("col")}
            onClosePane={closePane}
            canClosePane={!!activeTab && !isSinglePane(activeTab.root)}
            onFocusNextPane={focusNextPane}
            onOpenDiff={openDiff}
            onOpenSyncDiff={toggleSyncDiff}
            syncDiffActive={!!syncLink}
            onOpenGitDiff={() => setGitDiffOpen(true)}
            onAddSftp={() => sftp.openConnect({})}
            onMasterKey={() => sftp.setMasterKeyOpen(true)}
            onExportServers={() => void sftp.exportServers()}
            onImportServers={() => void sftp.importServers()}
            onOpenSettings={() => openSettings()}
            onOpenHelp={() => setShortcutsHelpOpen(true)}
            onCheckUpdate={() => void checkUpdate(false)}
            onOpenRepo={openRepo}
            onOpenDocs={openDocs}
            previewOn={previewPrefs.enabled}
            onTogglePreview={() =>
              // v0.41 一键开关：开 = 启用并展开拉门（点任意文件即预览）；关 = 整体隐藏
              updatePreviewPrefs({
                enabled: !previewPrefs.enabled,
                expanded: !previewPrefs.enabled || previewPrefs.expanded,
              })
            }
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={toggleSidebar}
            sidebarShortcut={formatBinding(bindingOf(ACTIONS.find((a) => a.id === "toggleSidebar")!))}
            onOpenGitView={pluginGit ? openGitViewForActivePane : undefined}
            gitDirty={pluginGit && (gitBrief?.dirty ?? 0) > 0}
            gitShortcut={formatBinding(bindingOf(ACTIONS.find((a) => a.id === "openGitView")!))}
            appName={appName}
            appVersion={appVersion}
            dark={effectiveDark}
            onToggleTheme={toggleTheme}
          />
        }
      />

      {/* v0.72 设置伪标签：文件工作区（工具栏+侧栏+窗格+状态栏）与设置视图叠在同一网格单元，
          用 visibility 切换显示（不卸载也不 display:none，保留滚动/选中/输入状态） */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1">
      <div className={cn("col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col", settingsActive && "invisible pointer-events-none")}>
      <Toolbar
        canBack={(activePane?.histIndex ?? 0) > 0}
        canForward={
          !!activePane && activePane.histIndex < activePane.history.length - 1
        }
        onBack={goBack}
        onForward={goForward}
        onUp={goUp}
        onRefresh={refresh}
        onPropertiesDir={handlers.onPropertiesDir}
        path={addressPath}
        cwd={activePane?.path ?? homePath}
        isSftpConnected={isSftpConnectedPath}
        leafIsFile={
          !!activePane &&
          activePane.selection.length === 1 &&
          !(activePane.entries.find((e) => e.path === activePane.selection[0])?.is_dir ?? false)
        }
        onRevealFile={(p) => openSearchResult(parentPath(p), p)}
        onNavigate={navigate}
        searchOpen={searchOpen}
        onToggleSearch={toggleSearchPanel}
        syncDiffActive={!!syncLink}
        onToggleSyncDiff={toggleSyncDiff}
        focusTick={addressFocusTick}
      />

      <div className="relative flex min-h-0 flex-1">
        <Sidebar
          quickAccess={quickAccess}
          volumes={volumes}
          currentPath={activePane?.path ?? ""}
          onNavigate={navigate}
          onMiddleOpen={(path) => newTab(path)}
          customQuick={customQuick}
          onRemoveQuick={toggleQuick}
          entryAliases={entryAliases}
          onRenameQuick={setEntryAlias}
          tagCounts={Object.fromEntries(tags.map((t) => [t.id, tagPaths(t.id).length]))}
          tags={tags}
          tagNames={tagNames}
          onRenameTag={renameTag}
          onAddTag={addTag}
          onTagsFullHint={tagsFullHint}
          activeTagId={activePane?.tagId ?? null}
          onSelectTag={(tagId) => navigate(`tags://${tagId}`)}
          tagDropTargetId={tagDropTarget}
          sftpServers={plugins?.find((p) => p.id === "sftp")?.enabled === false ? [] : sftp.servers}
          onSftpOpen={sftp.openServer}
          onSftpDisconnect={sftp.disconnect}
          onSftpEdit={sftp.editServer}
          onSftpRemove={sftp.removeServer}
          onSftpAdd={() => sftp.openConnect({})}
          onSftpExport={() => void sftp.exportServers()}
          onSftpImport={() => void sftp.importServers()}
          onSftpClearTemp={() => void sftp.clearOpenTemp()}
          onSftpSetGroup={(ids, group) => void sftp.setServerGroup(ids, group)}
          shells={shells}
          pluginTerminal={plugins?.find((p) => p.id === "terminal")?.enabled ?? true}
          onOpenTerminal={handleOpenTerminal}
          onPropertiesDir={handlers.onPropertiesDir}
          onCopyPath={copyPath}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebar}
          collapseShortcut={formatBinding(bindingOf(ACTIONS.find((a) => a.id === "toggleSidebar")!))}
          onCollapsedServerHint={collapsedServerHint}
          remoteTempPath={remoteTempPath}
          onOpenRemoteTemp={(p) => void openRemoteTemp(p)}
        />

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {activeTab
            ? tabs.map((t) => {
                const isActive = t.id === activeId;
                // 未进 keep-alive 集合的非活动标签不挂载（LRU 淘汰态，激活时重建）
                if (!isActive && !keptTabIds.includes(t.id)) return null;
                return (
                  <Activity key={t.id} mode={isActive ? "visible" : "hidden"}>
                    <SplitView
                      node={t.root}
                      panes={t.panes}
                      activePaneId={t.activePane}
                      showHidden={showHidden}
                      showExtensions={showExtensions}
                      showProperties={showProperties}
                      canPaste={!!t.panes[t.activePane]}
                      cutPaths={cutPaths}
                      renaming={renaming}
                      dragOver={dragOver}
                      dragDir={dragDir}
                      paneSwap={paneSwap}
                      fileTags={fileTags}
                      tagScheme={tagScheme}
                      tags={tags}
                      tagNames={tagNames}
                      onRenameTag={renameTag}
                      customQuick={customQuick}
                      onOpenTagFile={openTagFile}
                      onExitTag={exitTagViewForPane}
                      highlight={!isSinglePane(t.root)}
                      diffMarksByPane={syncMarks}
                      linkBadgeByPane={syncBadges}
                      compareBase={compareBase}
                      handlers={handlers}
                    />
                  </Activity>
                );
              })
            : null}
        </div>

        {searchOpen && searchPane && (
          <SearchPanel
            entries={searchPane.entries}
            dir={searchPane.path}
            cmd={searchCmd}
            sourcePaneId={searchPane.id}
            onClose={closeSearchPanel}
            // v0.29.0 模态框化：定位导航发生在遮罩后面的窗格里，关掉框才能看到定位结果
            onReveal={(p, isDir) => {
              revealPath(p, isDir);
              closeSearchPanel();
            }}
            onOpenFile={openFileExternal}
            onCopyPath={copyPath}
            onRenamed={handleSearchRenamed}
            // feat/search-drag：搜索结果拖拽 = 复制到窗格/目录、垃圾箱删除（可撤销）
            onDropCopy={doSearchDropCopy}
            onTrashDelete={doSearchTrashDelete}
            onDropTag={assignTagPaths}
            onTagHover={setTagDropTarget}
            onError={showError}
            // v0.48：全盘索引插件启用时，Ctrl+F 的默认检索引擎 = 全盘索引
            indexPluginEnabled={plugins?.some((p) => p.id === "index-search" && p.enabled) ?? false}
          />
        )}

        {/* v0.28 预览栏：右侧覆盖式拉门（悬浮在侧边栏+文件区上方，工具栏/状态栏保留） */}
        {navDebugEnabled() && (
          <NavDebugOverlay
            panePath={activePane?.path ?? ""}
            loading={!!activePane?.loading}
            selection={activePane?.selection ?? []}
          />
        )}
        {/* v0.54 展示模式二选一：side = 右侧拉门；center = 居中大窗（A4 比例，图片自适应）。
            两态都接收 archiveUi（压缩包查看：zip/tar 系内嵌浏览器，缺省 = 信息卡） */}
        {previewPrefs.displayMode === "center" ? (
          <PreviewCenter
            entry={previewTarget}
            enabled={previewPrefs.enabled}
            expanded={previewPrefs.expanded}
            canBrowse={browseList.length > 0}
            onCollapse={() => updatePreviewPrefs({ expanded: false })}
            onBrowse={() => actionsRef.current.toggleBrowse?.()}
            onOpenExternal={openFileExternal}
            onSwitchSide={() => updatePreviewPrefs({ displayMode: "side", expanded: true })}
            archiveUi={makeArchiveUi(previewTarget)}
            onToast={(text) => flashClipboardTip(text, 1800, "copy")}
            structuredFullscreen={structuredFullscreen && structuredPreview}
            onToggleStructuredFullscreen={() => setStructuredFullscreen((v) => !v)}
          />
        ) : (
          <PreviewDrawer
            entry={previewTarget}
            enabled={previewPrefs.enabled}
            expanded={previewPrefs.expanded}
            width={previewPrefs.width}
            canBrowse={browseList.length > 0}
            onExpand={() => updatePreviewPrefs({ expanded: true })}
            onCollapse={() => updatePreviewPrefs({ expanded: false })}
            onWidthChange={(w) => updatePreviewPrefs({ width: w })}
            onBrowse={() => actionsRef.current.toggleBrowse?.()}
            onOpenExternal={openFileExternal}
            archiveUi={makeArchiveUi(previewTarget)}
            onSwitchCenter={
              previewEntry
                ? () => updatePreviewPrefs({ displayMode: "center", expanded: true })
                : undefined
            }
            onToast={(text) => flashClipboardTip(text, 1800, "copy")}
            structuredFullscreen={structuredFullscreen && structuredPreview}
            onToggleStructuredFullscreen={() => setStructuredFullscreen((v) => !v)}
          />
        )}

        {/* v0.39 主题调色盘：同款右侧滑门，z-50 压过预览栏；背后真实界面即实时预览 */}
        <ThemeStudioDrawer
          session={studio}
          expanded={studioExpanded}
          packs={themePacks ?? []}
          shortcutLabel={formatBinding(bindingOf(ACTIONS.find((a) => a.id === "toggleThemeStudio")!))}
          onChange={(draft) => setStudio((s) => (s ? { ...s, draft } : s))}
          onLoadSource={(source) => void loadStudioSource(source)}
          onReset={resetStudio}
          onExpand={() => setStudioExpanded(true)}
          onCollapse={() => setStudioExpanded(false)}
          onClose={() => void closeThemeStudio()}
          onSave={() => void saveStudio()}
          onExport={() => void exportStudio()}
        />

        {/* v0.28 图文浏览模式：沉浸铺满应用窗口（fixed inset-0），导航即选中（与列表/预览栏三方同步） */}
        {browseOpen && (
          <BrowseMode
            list={imageBrowseList}
            primaryPath={activePane?.selection[0] ?? null}
            onNavigate={(path) => activePane && selectRange(activePane.id, [path])}
            onClose={() => {
              setBrowseOpen(false);
              setBrowseImagesOnly(false);
            }}
            onOpenExternal={openFileExternal}
            onToast={(text) => flashClipboardTip(text, 1800, "copy")}
          />
        )}
      </div>

      {/* v0.18.2 同步比对结果模态:状态栏段 / Ctrl+Shift+X 打开,实时更新;断开链接 = 清理 */}
      {syncLink && syncPanes && (
        <SyncDiffModal
          open={syncResultsOpen}
          link={syncLink}
          leftPath={syncPanes.lp.path}
          rightPath={syncPanes.rp.path}
          alignment={syncPanes.alignment}
          status={syncRun?.status ?? "running"}
          entries={syncRun?.entries ?? null}
          error={syncRun?.error ?? null}
          canCreateMissing={canCreateMissing}
          onRealign={realignSync}
          onSwap={swapSyncSides}
          onCreateMissing={() => void createMissingAndEnter()}
          onReturnAlign={returnToAlignment}
          onUnlink={() => unlinkSync(activeId)}
          onCompare={(l, r, name) => openTextDiff(l, r, name, name)}
          onClose={() => setSyncResultsOpen(false)}
        />
      )}

      {/* v0.54 任务面板：左下角浮动卡片，取代状态栏单槽传输指示 */}
      {/* v0.54 任务面板：左下角浮动卡片（传输 + Git 命令任务），取代状态栏单槽传输指示 */}
      {(tasks.length > 0 || gitTasks.length > 0) && (
        <TaskPanel
          tasks={tasks}
          gitTasks={gitTasks}
          onOpenGitTask={(id) => setGitOutputId(id)}
          onDismissGitTask={(id) => setGitTasks((ts) => ts.filter((x) => x.id !== id))}
          onHeightChange={setTaskPanelH}
          onCancel={(task) => {
            // v0.23 SFTP 递归传输的 id 带 sftp: 前缀走通用取消；
            // 无前缀的 download 是 HTTP 下载（id = url，走专用断点续传取消）
            if (task.id.startsWith("sftp:") || task.phase !== "download") {
              void cancelTransfer(task.id).catch(() => {});
            } else {
              void cancelHttpDownload(task.id);
            }
          }}
          onClose={(task) => {
            setTasks((ts) => ts.filter((x) => x.id !== task.id));
            // 手动关掉最后一行时同步补比对（与自动清除路径一致）
            if (!tasksRef.current.some((x) => x.id !== task.id && !x.done)) {
              setSyncKick((k) => k + 1);
            }
          }}
        />
      )}

      <StatusBar
        path={gitViewOf(activePane) ? addressPath : (activePane?.path ?? "")}
        gitView={!!gitViewOf(activePane)}
        total={activePane?.entries.length ?? 0}
        selected={activePane?.selection ?? []}
        selectedSize={selectedSize}
        showHidden={showHidden}
        error={activePane?.error ?? null}
        notice={notice}
        onSharePanel={() => setSharePanelOpen(true)}
        syncDiff={
          syncLink && syncPanes
            ? {
                summary: {
                  status: syncRun?.status ?? "running",
                  total: syncRun?.entries?.length ?? 0,
                  diffCount: syncDiffCount,
                  diverged: syncPanes.alignment.state === "diverged",
                  error: syncRun?.error ?? null,
                },
                onOpen: () => setSyncResultsOpen(true),
              }
            : undefined
        }
        compareBase={
          compareBase
            ? { name: compareBase.name, path: compareBase.path, onClear: handleClearCompareBase }
            : undefined
        }
        baseHint={compareBaseHint}
        onGitOpen={
          // v0.66 芯片点击 → Git 视图的「历史」页（仓库级日志；文件级日志仍走 GitLogDialog）
          gitBrief && activePanePath
            ? () => void openGitView(gitUrlOf(activePanePath, "history"))
            : undefined
        }
        git={
          pluginGit && gitBrief
            ? {
                branch: gitBrief.branch,
                dirty: gitBrief.dirty,
                ahead: gitBrief.ahead,
                behind: gitBrief.behind,
              }
            : undefined
        }
      />
      </div>

      <SettingsDialog
        open={settingsOpen}
        active={settingsActive}
        onClose={closeSettings}
        onJumpConsumed={() => setSettingsJump(null)}
        onOpenChangelog={openChangelog}
        themeMode={themeMode}
        onThemeModeChange={changeThemeMode}
        animLevel={animLevel}
        onAnimLevelChange={changeAnimLevel}
        tagScheme={tagScheme}
        onTagSchemeChange={changeTagScheme}
        themePacks={themePacks}
        themeErrors={themeErrors}
        activeThemeId={activeThemeId}
        onSelectThemePack={handleSelectThemePack}
        onInstallThemePack={() => void handleInstallThemePack()}
        onDeleteThemePack={(id) => void handleDeleteThemePack(id)}
        onImportNfsPlugin={() => void handleImportNfsPlugin()}
        onFetchNfsPlugin={() => void handleFetchNfsPlugin()}
        onCheckPluginUpdates={() => void handleCheckPluginUpdates()}
        checkingPluginUpdates={checkingPluginUpdates}
        pluginUpdates={pluginUpdates}
        onUninstallNfsPlugin={() => void handleUninstallNfsPlugin()}
        nfsPluginBusy={nfsPluginBusy}
        onOpenThemeStudio={() => {
          // v0.72 主题调色盘需要背后文件界面做实时预览：先切回文件标签（设置伪标签留在栏中）
          setSettingsActive(false);
          setSettingsJump(null);
          openThemeStudio();
        }}
        language={language}
        onLanguageChange={changeLanguage}
        onBindingsChanged={() => setKeymapVer((v) => v + 1)}
        previewEnabled={previewPrefs.enabled}
        onPreviewEnabledChange={(v) => updatePreviewPrefs({ enabled: v })}
        previewWidth={previewPrefs.width}
        onPreviewWidthChange={(n) => updatePreviewPrefs({ width: n })}
        previewDisplayMode={previewPrefs.displayMode}
        onPreviewDisplayModeChange={(m) => updatePreviewPrefs({ displayMode: m })}
        previewSheetSearchBudgetMb={previewPrefs.sheetSearchBudgetMb}
        onPreviewSheetSearchBudgetChange={(mb) => updatePreviewPrefs({ sheetSearchBudgetMb: mb })}
        sheetPalette={sheetPalette}
        onSheetPaletteChange={changeSheetPalette}
        plugins={plugins}
        onTogglePlugin={handleTogglePlugin}
        uiFontSize={uiFontSize}
        onUiFontChange={(n) => {
          setUiFontSize(n);
          saveUiFontSize(n);
        }}
        uiFontFamily={uiFontFamily}
        onUiFontFamilyChange={(id) => {
          setUiFontFamily(id);
          saveUiFontFamily(id);
        }}
        fontFamilies={UI_FONT_FAMILIES}
        openers={openers}
        onAddOpener={() => void handleAddCustomOpener()}
        onRemoveOpener={handleRemoveCustomOpener}
        onSetOpenerExtensions={handleSetOpenerExtensions}
        jumpTo={settingsJump}
        quickTools={quickTools}
        editorSuggestions={editorSugs}
        onAddQuickTool={() => void handleAddQuickTool()}
        onAddSuggestedTool={(c) => void handleAddSuggestedTool(c)}
        onRemoveQuickTool={handleRemoveQuickTool}
        onMoveQuickTool={handleMoveQuickTool}
        onSetQuickToolArgs={handleSetQuickToolArgs}
        menuCfg={menuCfg}
        onMenuCfgChange={updateMenuCfg}
        remoteTempDir={remoteTempDir}
        onRemoteTempDirChange={(d) => {
          saveRemoteTempDir(d);
          setRemoteTempDir(d);
        }}
        onCleanRemoteTemp={() => sftp.clearOpenTemp()}
        appName={appName}
        appVersion={appVersion}
        onOpenRepo={openRepo}
        onOpenDocs={openDocs}
        onCheckUpdate={() => void checkUpdate(false)}
        onOpenFavorites={() => setFavoritesOpen(true)}
      />
      </div>

      <ShareDialog
        open={shareDialogOpen}
        dir={shareDir}
        onClose={() => setShareDialogOpen(false)}
        onCreated={() => {
          setShareDialogOpen(false);
          setSharePanelOpen(true);
        }}
        onError={(msg) => {
          showError(msg);
          setShareDialogOpen(false);
        }}
      />

      <SharePanel
        key={shareVer}
        open={sharePanelOpen}
        onClose={() => setSharePanelOpen(false)}
        onNewShare={() => {
          setSharePanelOpen(false);
          if (activePane) {
            setShareDir(activePane.path);
            setShareDialogOpen(true);
          }
        }}
      />

      {/* v0.20 命令面板：动作经 actionsRef 分发，与快捷键语义一致 */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        items={paletteItems}
        onRun={(id) => actionsRef.current[id]?.()}
      />

      {/* v0.54 快捷键一览：F1 / ⋮ 菜单打开，与命令面板、设置键位区同源（ACTIONS） */}
      <ShortcutsHelp
        open={shortcutsHelpOpen}
        onOpenChange={setShortcutsHelpOpen}
        keymapVersion={keymapVer}
      />

      {/* 标签收藏夹面板：数据与增删改查逻辑在本组件，面板只受控展示 */}
      <FavoritesPalette
        open={favoritesOpen}
        onOpenChange={setFavoritesOpen}
        favorites={favorites}
        onOpenFavorite={openFavorite}
        onAddFavorite={() => activeTab && addFavorite(activeTab.id)}
        onRenameFavorite={renameFavorite}
        onRemoveFavorite={removeFavorite}
        onUpdateFavorite={updateFavorite}
      />

      <ConnectDialog
        open={sftp.connectOpen}
        initial={sftp.connectInitial}
        masterKey={sftp.masterKeyStatus}
        onNeedMasterKey={sftp.requestMasterKey}
        onSaveOnly={(cfg) => sftp.saveServerOnly(cfg)}
        onClose={sftp.closeConnect}
        onConnected={sftp.handleConnected}
        servers={sftp.servers}
        confirmOverwrite={confirmSftpServerOverwrite}
      />

      {/* 主密钥（master-key）：仅内存，用于加密保存的密码 */}
      <MasterKeyDialog
        open={sftp.masterKeyOpen}
        configured={sftp.masterKeyStatus.configured}
        onClose={sftp.closeMasterKey}
        onDone={(ok) => void sftp.handleMasterKeyDone(ok)}
      />

      {/* v0.31 导入服务器清单的主密码框：导出文件含加密密码时必须输入导出方主密码解析 */}
      <PasswordDialog
        open={sftp.importPwOpen}
        title={t("输入主密码")}
        description={
          <>
            {t("导入文件包含加密保存的服务器密码，需输入")}<b>{t("导出时使用的主密码")}</b>{t("解析。")}
            {t("校验通过后按本机主密钥重新加密合并（同 id 服务器跳过）。")}
          </>
        }
        submitLabel={t("导入")}
        onSubmit={sftp.submitImportPassword}
        onClose={sftp.closeImportPassword}
      />

      {/* v0.31.1 导出服务器清单的主密码框：清单里有明文保存的密码且本会话未解锁主密钥时，
          输入主密码就地加密后再写出（首次 = 设置主密码；已设过 = 校验） */}
      <PasswordDialog
        open={sftp.exportPwOpen}
        title={sftp.masterKeyStatus.configured ? t("输入主密码") : t("设置主密码")}
        description={
          sftp.masterKeyStatus.configured ? (
            <>
              {t("清单中有")}<b>{t("以明文保存的服务器密码")}</b>{t("（在主密钥未解锁时保存的）。导出文件会离开本机，")}
              {t("需输入主密码把它们加密后再写出；本机清单同时升级为密文。导入时需要同一主密码。")}
            </>
          ) : (
            <>
              {t("清单中有")}<b>{t("以明文保存的服务器密码")}</b>{t("。导出文件会离开本机，请设置一个主密码用于加密——")}
              {t("导入到其他设备时需要输入同一主密码。本机清单同时升级为密文，之后启动输入此密码解锁。")}
            </>
          )
        }
        placeholder={sftp.masterKeyStatus.configured ? t("输入主密码") : t("设置主密码（请牢记）")}
        submitLabel={t("加密并导出")}
        onSubmit={sftp.submitExportPassword}
        onClose={sftp.closeExportPassword}
      />

      {/* v0.32 解压加密压缩包的密码框：onSubmit 就地重试（抛错 = 框内报错保持打开），
          成功/关闭时兑现 promise（true = 已解压成功，主循环继续下一个归档） */}
      <PasswordDialog
        open={!!extractPw}
        title={extractPw?.wrong ? t("密码错误，请重试") : t("输入归档密码")}
        description={
          <>
            {t("「")}<b>{extractPw?.name}</b>{t("」是加密压缩包，输入密码继续解压。")}
          </>
        }
        placeholder={t("归档密码")}
        submitLabel={t("解压")}
        onSubmit={async (password) => {
          if (!extractPw) return;
          try {
            registerTaskMeta("extract", basename(extractPw.archivePath), basename(extractPw.targetDir));
            const out = await extractArchive(extractPw.archivePath, extractPw.targetDir, "smart", password);
            refreshPane(extractPw.paneId);
            // 密码框重试成功同样统一进任务面板成功态
            showExtractSuccess(t("已解压到 {name}（{n} 项）", { name: basename(out.dest), n: out.files }));
            extractPw.resolve(true);
          } catch (e) {
            const msg = String(e);
            if (msg === "NEED_PASSWORD" || msg === "WRONG_PASSWORD") {
              setExtractPw({ ...extractPw, wrong: true });
              throw new Error(t("密码不正确，请重试"));
            }
            if (isCancelledError(msg)) {
              showError(t("已取消"));
            } else {
              showTransferError(e);
            }
            extractPw.resolve(false);
          }
        }}
        onClose={() => {
          extractPw?.resolve(false);
          setExtractPw(null);
        }}
      />

      {/* 同名冲突裁决弹窗 */}
      {conflictReq && (
        <ConflictDialog conflicts={conflictReq} onDone={finishConflicts} />
      )}
      {/* v0.28.0 应用内确认框（永久删除 / 回收站失败转永久删除等） */}
      {appConfirmReq && (
        <AppConfirmDialog
          req={appConfirmReq}
          onConfirm={() => settleAppConfirm("confirm")}
          onCancel={() => settleAppConfirm("cancel")}
          onAlt={() => settleAppConfirm("alt")}
        />
      )}

      {/* v0.65 应用内更新进度：下载分片百分比 → 安装（安装完成自动重启） */}
      {updateInstall && (
        <div
          data-update-progress=""
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40"
        >
          <div className="w-[380px] max-w-[92vw] rounded-lg border bg-background p-4 shadow-xl">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Download className="h-4 w-4 text-primary" />
              {t("正在更新到 v{ver}", { ver: updateInstall.version })}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {updateInstall.phase === "installing"
                ? t("正在安装更新，完成后将自动重启…")
                : updateInstall.total && updateInstall.total > 0
                  ? t("正在下载更新… {pct}%", {
                      pct: Math.min(
                        100,
                        Math.round((updateInstall.downloaded / updateInstall.total) * 100),
                      ),
                    })
                  : t("正在下载更新…")}
            </p>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{
                  width:
                    updateInstall.phase === "installing"
                      ? "100%"
                      : updateInstall.total && updateInstall.total > 0
                        ? `${Math.min(
                            100,
                            Math.round(
                              (updateInstall.downloaded / updateInstall.total) * 100,
                            ),
                          )}%`
                        : "35%",
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* feat/file-lock 占用详情（删除/移动/改名 IN_USE 失败 + 右键「查看占用」） */}
      {lockInfo && (
        <LockInfoDialog
          req={lockInfo}
          appConfirm={appConfirm}
          onClose={() => setLockInfo(null)}
          onError={(raw) => showError(raw)}
        />
      )}

      {/* 删除确认弹窗（一律确认；目录内部统计与右键「属性」同一套引擎） */}
      {confirmDelete && (
        <DeleteConfirmDialog
          key={confirmDelete.paths.join("|")}
          entries={confirmDelete.entries}
          onConfirm={confirmDeleteNow}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {/* v0.52 批量改名：左规则右预览，执行/撤销仅窗口内（关窗方案即弃） */}
      {batchRenameReq &&
        (() => {
          let pane: PaneState | undefined;
          for (const tb of tabs) {
            const p = tb.panes[batchRenameReq.paneId];
            if (p) {
              pane = p;
              break;
            }
          }
          if (!pane) return null;
          return (
            <BatchRenameDialog
              key={batchRenameReq.entries.map((e) => e.path).join("|")}
              paneId={batchRenameReq.paneId}
              dirPath={pane.path}
              dirEntries={pane.entries}
              selection={batchRenameReq.entries}
              renameOne={renameForBatch}
              onAfterMutation={() => {
                noteSelfMutatedDirs([pane.path]);
                refreshPane(pane.id);
              }}
              refreshDir={() => listDir(pane.path)}
              onClose={() => setBatchRenameReq(null)}
            />
          );
        })()}

      {/* v0.16 属性弹窗：目录递归统计大小 + 滚动数字 */}
      {propertiesEntries && (
        <PropertiesDialog
          key={propertiesEntries.map((e) => e.path).join("|")}
          entries={propertiesEntries}
          onClose={() => setPropertiesEntries(null)}
        />
      )}

      {/* v0.17 差异比对窗口 */}
      {diffTarget && (
        <DiffDialog
          leftDir={diffTarget.left}
          rightDir={diffTarget.right}
          onClose={() => setDiffTarget(null)}
          onLocate={locateFromDiff}
          onSynced={() => {
            refreshPane(diffTarget.leftPane);
            refreshPane(diffTarget.rightPane);
          }}
        />
      )}

      {/* v0.19 文本比较窗口：文件 vs 文件 / git diff 解析共用 */}
      {textDiffSource && (
        <TextDiffDialog source={textDiffSource} onClose={() => setTextDiffSource(null)} />
      )}

      {/* v0.19 与另一文件比较：窗格选择器 */}
      {comparePickFor && (
        <ComparePickDialog
          baseName={comparePickFor.name}
          panes={comparePickPanes}
          onPick={(f) => {
            openTextDiff(comparePickFor.path, f.path, comparePickFor.name, f.name);
            setComparePickFor(null);
          }}
          onClose={() => setComparePickFor(null)}
        />
      )}

      {/* v0.19 Git Diff 粘贴导入 */}
      {gitDiffOpen && (
        <GitDiffDialog
          onConfirm={(text) => {
            setGitDiffOpen(false);
            setTextDiffSource({ kind: "patchText", text });
          }}
          onClose={() => setGitDiffOpen(false)}
        />
      )}

      {/* v0.54 Git 集成：日志面板 / 提交面板 / 提交选择器（读操作入面板，diff 复用 TextDiffDialog） */}
      {/* v0.54 压缩包查看窗口（大 zip / 预览栏「窗口」入口共用） */}
      {zipBrowseReq && (
        <ZipBrowseDialog
          req={zipBrowseReq}
          onClose={() => setZipBrowseReq(null)}
          ui={{
            targetDir: activePane?.path ?? "",
            onConfirm: (r) => appConfirm(r),
            onError: showError,
            onNotify: (msg) => flashClipboardTip(msg, 1400),
            onPickFiles: async () => {
              const picked = await webDialogOpen({
                title: t("选择要添加的文件"),
                multiple: true,
              });
              if (!picked) return null;
              return Array.isArray(picked) ? picked : [picked];
            },
            onRefreshTarget: () => {
              const p = activePane;
              if (p) refreshPane(p.id);
            },
          }}
        />
      )}

      {/* v0.54 Git 命令输出窗口（流式，最小化到任务面板） */}
      {gitOutputId &&
        (() => {
          const task = gitTasks.find((x) => x.id === gitOutputId);
          return task ? (
            <GitOutputDialog
              task={task}
              onMinimize={closeGitOutput}
              onClose={closeGitOutput}
            />
          ) : null;
        })()}

      {gitLogReq && (
        <GitLogDialog
          key={`${gitLogReq.dir}:${gitLogReq.file ?? ""}`}
          req={gitLogReq}
          onOpenDiff={(title, text) => setTextDiffSource({ kind: "patchText", text, title })}
          onClose={() => setGitLogReq(null)}
        />
      )}
      {gitPickReq && (
        <CommitPickerDialog
          dir={gitPickReq.dir}
          fileName={gitPickReq.mode === "file" ? gitPickReq.file.split(/[\\/]/).pop() : undefined}
          pair={gitPickReq.mode === "file"}
          onPick={(c: CommitPick) => {
            if (gitPickReq.mode !== "repo") return;
            const d = gitPickReq.dir;
            setGitPickReq(null);
            setGitLogReq({ dir: d, initialCommit: c.hash, initialMode: "vsWorktree" });
          }}
          onPickPair={(baseC, targetC) => {
            if (gitPickReq.mode !== "file") return;
            const { dir, file } = gitPickReq;
            setGitPickReq(null);
            const nameOf = file.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || file;
            void gitFileDiff(dir, baseC.hash, targetC?.hash, file)
              .then((text) => {
                const label = (c: CommitPick | null) => c?.short ?? t("工作区");
                setTextDiffSource({
                  kind: "patchText",
                  text,
                  title: `${nameOf}（${label(baseC)} → ${label(targetC)}）`,
                });
              })
              .catch(showError);
          }}
          onClose={() => setGitPickReq(null)}
        />
      )}

      {/* v0.14 复制/剪切成功提示；v0.53 iOS 弹窗卡片；v0.54.1 挪到左下角（任务面板
          上方自适应堆叠，marginBottom 随面板实高），约 1 秒消失——
          圆角大卡 + 着色圆形图标槽 + 雅模式丝滑入场（index.css data-toast-card）；
          error 变体 = 传输/覆盖失败（红系同造型、停留更久）。
          宽度贴合内容：短文案不撑开（v0.53 卡片化一度写死 min-w-56，「已复制」右侧大片留白），
          长文案在本浮层共用的入口里确实存在（收藏 / 版本 / 传输失败提示），到 max-w 折行。
          v0.54 去边框（此前 info 蓝边 border-primary/25 / error 红边）：柔和的
          贴边阴影见 index.css [data-toast-card]，配色取主题 token。
          data-toast/data-variant/文本内容为 e2e 断言依赖，保持不变 */}
      {clipboardTip && (
        <div
          key={clipboardTip.tick}
          data-toast=""
          data-variant={clipboardTip.variant ?? "info"}
          style={{ marginBottom: taskPanelH > 0 ? taskPanelH + 8 : 0 }}
          className="pointer-events-none fixed bottom-7 left-2 z-[90] flex w-[440px] max-w-[92vw] justify-start"
        >
          <div
            data-toast-card=""
            className={cn(
              "flex max-w-[min(70vw,36rem)] gap-3 rounded-xl px-5 py-3.5 text-sm font-medium backdrop-blur-md",
              clipboardTip.variant === "error"
                ? "items-start bg-destructive/10 text-destructive"
                : "items-center bg-background/95 text-foreground",
            )}
          >
            {clipboardTip.variant === "error" ? (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive/15">
                <AlertCircle className="h-5 w-5 shrink-0" />
              </span>
            ) : (
              <ToastIconSlot kind={clipboardTip.kind} />
            )}
            <span className="break-words py-1 whitespace-pre-wrap">{clipboardTip.text}</span>
          </div>
        </div>
      )}

      {/* 退出询问：是否保存会话布局（v0.3.0） */}
      {closeDialogOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCloseDialogOpen(false);
          }}
        >
          <div data-quit-dialog="" className="w-[480px] max-w-[92vw] rounded-lg border bg-background p-4 shadow-xl">
            <div className="text-sm font-semibold">{t("保存会话布局？")}</div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {t("会话已随使用自动保存，程序意外中断后下次启动会恢复最近布局。「保存并退出」立即保存当前布局；「不保存」将清除已保存会话，下次启动回到默认页。")}
              <br />
              {t("SFTP 远程目录需验证主密钥后恢复，否则显示占位。")}
            </p>
            {/* v0.52.1 三钮一行：宽度 480 + 去掉钮内键位后缀（键位收进下方 10px 提示行），
                德/英/日等长翻译不再折成两行；取消与不保存同用描边钮，不保存用红色描边
                标示「丢弃已保存会话」的破坏性语义；极窄窗（<520px）才回落换行。 */}
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setCloseDialogOpen(false)}>
                {t("取消")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/40 dark:hover:bg-destructive/15"
                onClick={() => void handleExitNoSave()}
              >
                {t("不保存")}
              </Button>
              <Button size="sm" onClick={() => void handleExitWithSave()} autoFocus>
                {t("保存并退出")}
              </Button>
            </div>
            {/* 键位提示行：10px 弱化文本，从按钮里拆出后可保证按钮单行；文案复用已翻译
                标签，不新增语言包 key（Esc/Ctrl+C/Ctrl+S 与对话框级快捷键监听一致）。 */}
            <div className="mt-2 text-right text-[10px] leading-none text-muted-foreground/80">
              Esc {t("取消")} · Ctrl+C {t("不保存")} · Ctrl+S {t("保存并退出")}
            </div>
          </div>
        </div>
      )}
    </div>
    </>
    </LanguageProvider>
  );
}
