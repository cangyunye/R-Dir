/**
 * 大图标视图（含缩略图，v0.27.0；原画廊模式于 v0.67 并入）。访达式图标网格：
 * - 布局：槽位坐标 {列,行} 的绝对定位网格 + 按行带虚拟滚动（lib/virtual-scroll）
 * - 自动排列：跟随 sortKey/sortDir；有「自由摆放」记录的条目按记录落位，
 *   其余条目首个空槽补位；右键空白处「整理图标」清空记录回到自动排列
 * - 位置存储：App 集中持有 iconPositions（应用数据目录 icon-positions.json，
 *   Rust iconpos 命令读写），按目录路径 → 条目名 → 槽位索引
 * - 拖拽：条目启用 HTML5 draggable，与详情列表同一套双路径——Windows 原生
 *   CF_HDROP 拖出 / macOS HTML5 file:// uri-list 拖出，因此可以拖到浏览器上传区、
 *   访达 / 资源管理器。应用内投放（文件夹图标 / 跨窗格）由 App 的 window 级
 *   dragover/drop 统一解析；同窗格拖到空槽 = 改摆放位置，由网格自己的 onDrop 处理。
 *   自研鼠标拖拽保留为 dragstart 未发生时的回落路径（jsdom / 极短拖动），
 *   dragstart 一旦触发即 cleanupDrag 交接，避免两套体系同时收尾
 * - v0.67 缩略图：图片等可出缩略图的类型（THUMBNAIL_KINDS）直接渲染真实缩略图（ThumbImage），
 *   其余类型与加载失败回退大类型图标；双击/回车图片在应用内打开大图查看器
 * - 交互复用：橡皮筋框选（纯几何）、慢速双击重命名、条目右键菜单（EntryContextMenu）
 *   QuickJump 后续版本接入。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FileEntry, IconSize, SortKey } from "@/lib/types";
import { sortEntries } from "@/lib/entry-sort";
import { fileKindOf, THUMBNAIL_KINDS } from "@/lib/filekind";
import {
  GRID_GAP,
  GRID_PAD,
  gridCell,
  gridCols,
  visibleGridRange,
} from "@/lib/virtual-scroll";
import { hideExtension } from "@/lib/format";
import { isMac } from "@/lib/keymap";
import { isSftpPath, isHttpPath, isNfsPath } from "@/lib/sftp-path";
import { dragOutFiles } from "@/lib/api";
import {
  canNativeDragOut,
  fileUriList,
  getNativeDragOut,
  setNativeDragOut,
  setHtml5Drag,
} from "@/lib/native-drag";
import { useDragRubberBand } from "@/hooks/useDragRubberBand";
import { useStaleListing } from "@/hooks/useStaleListing";
import { measureZoomRatio } from "@/lib/zoom";
import { DragGhost } from "@/components/DragGhost";
import { computeSlotShift, shiftKey, type ShiftSlot } from "@/lib/slot-shift";
import { isElegant } from "@/lib/anim";
import { useT } from "@/lib/LanguageProvider";
import { NativeFileIcon } from "@/components/NativeFileIcon";
import { ThumbImage } from "@/components/ThumbImage";
import { TagDots } from "@/components/TagView";
import { type RenameState } from "@/components/FileList";
import { RenameInput, routeRenameRowPress } from "@/components/RenameInput";
import { BlankContextMenuContent, EntryContextMenuContent, type GitAction } from "@/components/EntryContextMenu";
import type { QuickToolItem } from "@/lib/openerApi";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { MenuGroup } from "@/components/MenuGroup";
import type { FileTags, MenuConfig, TagDef, TagNames } from "@/lib/persist";
import type { LinkSide } from "@/lib/sync-link";
import type { OpenerItem, ShellItem, GitToolItem } from "@/lib/openerApi";
import { rowClickIntent } from "@/lib/row-click";
import { isImageEntry } from "@/lib/preview";

interface Slot {
  c: number;
  r: number;
}

const slotKey = (s: Slot) => `${s.c}:${s.r}`;
/** 自动排列时使用的空记录表（稳定引用避免重布局） */
const EMPTY_SLOTS: Record<string, [number, number]> = {};

/** 布局：已存槽位优先占用，其余按序首个空槽补位。 */
export function layoutSlots(
  names: string[],
  cols: number,
  saved: Record<string, [number, number]>,
): Map<string, Slot> {
  const out = new Map<string, Slot>();
  const occupied = new Set<string>();
  const rest: string[] = [];
  for (const name of names) {
    const s = saved[name];
    if (s && Number.isInteger(s[0]) && Number.isInteger(s[1]) && s[0] >= 0 && s[0] < cols) {
      const slot = { c: s[0], r: Math.max(0, s[1]) };
      if (!occupied.has(slotKey(slot))) {
        occupied.add(slotKey(slot));
        out.set(name, slot);
        continue;
      }
    }
    rest.push(name);
  }
  let c = 0;
  let r = 0;
  for (const name of rest) {
    while (occupied.has(slotKey({ c, r }))) {
      c += 1;
      if (c >= cols) {
        c = 0;
        r += 1;
      }
    }
    out.set(name, { c, r });
    occupied.add(slotKey({ c, r }));
    c += 1;
    if (c >= cols) {
      c = 0;
      r += 1;
    }
  }
  return out;
}

export function IconGrid({
  paneId,
  iconSize,
  onIconSizeChange,
  entries,
  sortKey,
  sortDir,
  onSort,
  selection,
  onSelect,
  onSelectRange,
  onClearSelection,
  onOpen,
  onPreviewImage,
  onMiddleOpen,
  onCopy,
  onCut,
  onDelete,
  onRename,
  onBatchRename,
  onRenameCommit,
  onRenameCancel,
  onCopyPath,
  onRefresh,
  onShareDir,
  onDropPaths,
  onDropIntoDir,
  onDragOverChange,
  onDropTag,
  onTagHover,
  onNewFolder,
  onNewFile,
  onPaste,
  canPaste,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onSelectAll,
  onInvertSelection,
  fileTags,
  tags: tagsProp,
  tagNames,
  customQuick,
  onToggleTag,
  onToggleQuick,
  currentDir,
  pluginOpener,
  pluginTerminal,
  openers,
  shells,
  vscodeDetected,
  gitTools,
  pluginGit,
  onGitAction,
  quickTools,
  onOpenWith,
  elevated,
  onRunAsAdmin,
  onOpenTerminal,
  onOpenVscode,
  onOpenGitTool,
  onOpenQuickTool,
  onConfigureQuickTools,
  onAddCustomOpener,
  dragTarget,
  dragOp,
  cutPaths,
  dragDir = null,
  showHidden,
  showExtensions,
  renaming,
  onActivate,
  zoom,
  onBack,
  onForward,
  onSyncDiff,
  onCompress,
  onExtract,
  onCreateShortcuts,
  menuCfg,
  onProperties,
  onCheckLock,
  onBrowseArchive,
  onPropertiesDir,
  onDiff,
  compareBase,
  onSetCompareBase,
  onCompareWithBase,
  onComparePick,
  onCompareSelected,
  onViewPatch,
  iconPositions,
  onSetIconPosition,
  onClearIconPositions,
  autoArrange,
  onToggleAutoArrange,
  linkBadge,
}: {
  paneId: number;
  iconSize: IconSize;
  onIconSizeChange: (size: IconSize) => void;
  entries: FileEntry[];
  sortKey: SortKey;
  sortDir: "asc" | "desc";
  onSort: (key: SortKey) => void;
  selection: string[];
  onSelect: (entry: FileEntry, additive: boolean) => void;
  onSelectRange: (paths: string[]) => void;
  onClearSelection: () => void;
  onOpen: (entry: FileEntry) => void;
  /** v0.67 大图标双击/回车图片：由 App 唤起应用内图片查看器 */
  onPreviewImage?: (entry: FileEntry) => void;
  onMiddleOpen: (path: string) => void;
  onCopy: (paths: string[]) => void;
  onCut: (paths: string[]) => void;
  onDelete: (paths: string[]) => void;
  onRename: (entry: FileEntry) => void;
  /** v0.52 批量改名（多选 ≥2；转发右键菜单入口） */
  onBatchRename?: (paneId: number, entries: FileEntry[]) => void;
  onRenameCommit: (path: string, name: string) => void;
  onRenameCancel: () => void;
  onCopyPath: (path: string) => void;
  onRefresh: () => void;
  onShareDir: (dir: string) => void;
  onDropPaths: (
    sourcePaneId: number,
    paths: string[],
    op: "copy" | "move",
    targetPaneId: number,
  ) => void;
  /** v0.27 拖到文件夹图标上：移入/复制（Alt）该目录 */
  onDropIntoDir: (paths: string[], op: "copy" | "move", destDir: string) => void;
  onDragOverChange: (target: { targetPaneId: number; op: "copy" | "move" } | null) => void;
  onDropTag?: (tagId: string, paths: string[]) => void;
  onTagHover?: (tagId: string | null) => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  onPaste: () => void;
  canPaste: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  fileTags: FileTags;
  /** 全量标签 = 预设 + 自定义（v0.28.0；缺省回落预设） */
  tags?: TagDef[];
  tagNames: TagNames;
  customQuick: string[];
  onToggleTag: (path: string, tagId: string) => void;
  onToggleQuick: (path: string) => void;
  currentDir: string;
  pluginOpener: boolean;
  pluginTerminal: boolean;
  openers: OpenerItem[];
  shells: ShellItem[];
  /** v0.29.0 右键「用 VSCode 打开」（文件/目录均可） */
  vscodeDetected: boolean;
  gitTools: GitToolItem[];
  /** Git 集成插件开关（「Git」组显隐） */
  pluginGit: boolean;
  /** Git 动作统一回调（分支/日志/比较/拉取/推送/恢复 HEAD/提交；确认与执行在 App） */
  onGitAction: (a: GitAction) => void;
  /** v0.29.0 常用工具条（菜单第一行横排图标） */
  quickTools: QuickToolItem[];
  onOpenWith: (toolId: string, path: string) => void;
  /** v0.63 右键「以管理员身份运行」：R-Dir 已提权时显示 */
  elevated: boolean;
  onRunAsAdmin: (path: string) => void;
  onOpenTerminal: (shellId: string, path: string) => void;
  onOpenVscode: (path: string) => void;
  onOpenGitTool: (toolId: string, path: string) => void;
  onOpenQuickTool: (id: string, path: string) => void;
  onConfigureQuickTools: () => void;
  onAddCustomOpener: (path?: string, ext?: string) => Promise<void>;
  dragTarget: boolean;
  dragOp: "copy" | "move";
  /** v0.52 剪切置灰：剪贴板 op=cut 的路径集合 */
  cutPaths?: Set<string>;
  /** 原生拖拽悬停在本窗格某个文件夹图标上：该图标高亮为投放目标（App 的 window dragover 解析） */
  dragDir?: string | null;
  showHidden: boolean;
  showExtensions: boolean;
  renaming: RenameState | null;
  onActivate: () => void;
  zoom: number;
  onBack: () => void;
  onForward: () => void;
  /** 空白右键「同步比对（左右窗格）」，与详情列表菜单对齐 */
  onSyncDiff: () => void;
  onCompress: (paths: string[], format: "zip" | "tar" | "tgz") => void;
  /** v0.32 解压压缩包：here=智能落点 / folder=归档名文件夹 / choose=自选目录 */
  onExtract: (paths: string[], mode: "here" | "folder" | "choose") => void;
  /** v0.46 快捷链接组：创建快捷方式（toDesktop=false 同级） / 发送到桌面 */
  onCreateShortcuts: (paths: string[], toDesktop: boolean) => void;
  /** v0.46 右键菜单显隐配置（设置 → 右键菜单） */
  menuCfg?: MenuConfig;
  onProperties: (entries: FileEntry[]) => void;
  /** feat/file-lock 右键「查看占用」（App 弹 LockInfoDialog；不传则菜单不显示该项） */
  onCheckLock?: (paths: string[]) => void;
  /** v0.54 压缩包查看：右键「查看内容」（插件停用时缺省不显示） */
  onBrowseArchive?: (entry: FileEntry) => void;
  onPropertiesDir: (dir: string) => void;
  onDiff: () => void;
  compareBase?: { path: string; name: string } | null;
  onSetCompareBase?: (entry: FileEntry, paneId: number) => void;
  onCompareWithBase?: (entry: FileEntry) => void;
  onComparePick?: (entry: FileEntry) => void;
  onCompareSelected?: (paths: [string, string]) => void;
  onViewPatch?: (path: string) => void;
  /** 当前目录的自由摆放记录（条目名 → [列,行]） */
  iconPositions: Record<string, [number, number]>;
  onSetIconPosition: (name: string, slot: [number, number]) => void;
  onClearIconPositions: () => void;
  /** v0.27.1 自动排列：开启后忽略摆放记录、拖动不再改位（访达「保持排列方式」） */
  autoArrange: boolean;
  onToggleAutoArrange: () => void;
  linkBadge?: LinkSide;
}) {
  const t = useT();
  const sorted = useMemo(
    () => sortEntries(entries, sortKey, sortDir, showHidden),
    [entries, sortKey, sortDir, showHidden],
  );
  const cell = gridCell(iconSize);
  const rowH = cell.h + GRID_GAP;
  /** Windows Git Bash：既是 Git 工具也是终端，空白处右键收进「在此处打开终端」组 */
  const gitBash = gitTools.find((t) => t.id === "gitbash");

  // ---- 滚动/尺寸 ----
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(400);
  const [viewportW, setViewportW] = useState(800);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    setViewportW(el.clientWidth);
    const ro = new ResizeObserver(() => {
      setViewportH(el.clientHeight);
      setViewportW(el.clientWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cols = gridCols(viewportW, cell.w);
  const saved = autoArrange ? EMPTY_SLOTS : iconPositions;
  const slotsByName = useMemo(
    () => layoutSlots(sorted.map((e) => e.name), cols, saved),
    [sorted, cols, saved, autoArrange],
  );
  const bySlot = useMemo(() => {
    const m = new Map<string, FileEntry>();
    for (const e of sorted) {
      const s = slotsByName.get(e.name);
      if (s) m.set(slotKey(s), e);
    }
    return m;
  }, [sorted, slotsByName]);
  const totalRows = useMemo(() => {
    let maxR = 0;
    for (const s of slotsByName.values()) maxR = Math.max(maxR, s.r);
    return maxR + 1;
  }, [slotsByName]);
  const { startRow, endRow, totalH } = visibleGridRange(totalRows, cell.h, scrollTop, viewportH);

  // v0.34.1 性能：按行分组可视条目。此前对全部 sorted map、越界 return null——
  // 10k 条目时每个滚动帧 React 都要 reconcile 一万个 keyed child（虚拟化只省了
  // 挂载没省 reconcile）；分组后每帧只遍历可视行内的条目。
  const rowsByIndex = useMemo(() => {
    const m = new Map<number, FileEntry[]>();
    for (const e of sorted) {
      const s = slotsByName.get(e.name);
      if (!s) continue;
      const arr = m.get(s.r);
      if (arr) arr.push(e);
      else m.set(s.r, [e]);
    }
    return m;
  }, [sorted, slotsByName]);
  const visibleEntries = useMemo(() => {
    const out: FileEntry[] = [];
    for (let r = startRow; r < endRow; r++) {
      const row = rowsByIndex.get(r);
      if (row) out.push(...row);
    }
    return out;
  }, [rowsByIndex, startRow, endRow]);

  const selectionSet = useMemo(() => new Set(selection), [selection]);
  // v0.52 列表陈旧判定：导航后新列表到达前禁点（防快速连钻误点残留行）
  const staleListing = useStaleListing(currentDir, entries);
  const primary = selection.length > 0 ? selection[0] : null;

  // 主选中滚入可视区（与 FileList 同语义）
  useEffect(() => {
    if (!primary) return;
    const el = scrollRef.current;
    if (!el) return;
    const slot = slotsByName.get(sorted.find((x) => x.path === primary)?.name ?? "");
    if (!slot) return;
    const ae = document.activeElement as HTMLElement | null;
    if (ae && ae !== el && el.contains(ae)) el.focus({ preventScroll: true });
    const target = slot.r * rowH;
    const top = el.scrollTop;
    const bottom = top + el.clientHeight - rowH;
    if (target < top) el.scrollTop = target;
    else if (target > bottom) el.scrollTop = target - el.clientHeight + rowH * 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primary]);

  // v0.35 新建文件/文件夹后滚动定位（与 FileList 同语义）：重命名行在视口外时推过去
  useEffect(() => {
    if (!renaming) return;
    const el = scrollRef.current;
    if (!el) return;
    const slot = slotsByName.get(sorted.find((x) => x.path === renaming.path)?.name ?? "");
    if (!slot) return;
    const target = slot.r * rowH;
    const top = el.scrollTop;
    const bottom = top + el.clientHeight - rowH;
    if (target < top) el.scrollTop = target;
    else if (target > bottom) el.scrollTop = target - el.clientHeight + rowH * 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renaming?.path, sorted]);

  const lastClickRef = useRef<{ path: string; time: number } | null>(null);
  const [expandedMenu, setExpandedMenu] = useState<string | null>(null);
  const toggleMenuGroup = (id: string) => setExpandedMenu((cur) => (cur === id ? null : id));
  const [zoomTip, setZoomTip] = useState<number | null>(null);
  const zoomTipTimer = useRef<number | null>(null);
  const showZoomTip = (z: number) => {
    setZoomTip(z);
    if (zoomTipTimer.current) window.clearTimeout(zoomTipTimer.current);
    zoomTipTimer.current = window.setTimeout(() => setZoomTip(null), 1200);
  };

  /** 指针位置 → 最近槽位（相对滚动内容坐标）。
   *  zoom 折算（v0.49）：clientX/cRect 是视觉像素、GRID_PAD 与槽距是布局像素——
   *  之前直接混算,zoom≠1 时槽位随索引漂移（slot5 算成 6,v0.49 特性5 落位错一格
   *  的根因）。视觉偏移先除以有效缩放比（探针量法,与 useDragRubberBand 同源）再进
   *  布局数学;scrollLeft/scrollTop 本就是布局像素,不折算。比例按 zoom prop 缓存。 */
  const zoomRatioRef = useRef(1);
  useEffect(() => {
    const el = scrollRef.current;
    zoomRatioRef.current = el ? measureZoomRatio(el) : 1;
  }, [zoom, iconSize]);
  const slotAt = (clientX: number, clientY: number): Slot => {
    const el = scrollRef.current;
    const cRect = el?.getBoundingClientRect();
    if (!cRect || !el) return { c: 0, r: 0 };
    const ratio = zoomRatioRef.current;
    const x = (clientX - cRect.left) / ratio + (el?.scrollLeft ?? 0) - GRID_PAD;
    const y = (clientY - cRect.top) / ratio + (el?.scrollTop ?? 0) - GRID_PAD;
    return {
      c: Math.round(x / (cell.w + GRID_GAP)),
      r: Math.round(y / (cell.h + GRID_GAP)),
    };
  };

  /** 同窗格空槽重摆（自研回落 mouseup 与 HTML5 drop 两条路径共用）：被拖项（多选按序）
   *  从落点槽位开始排，被占槽跳过；落点与原槽一致（原位单击拖动）则不产生任何变化。
   *  经 ref 每帧换新闭包——window 监听器持有旧帧，直引会拿到过期 slotsByName。 */
  const slotDropRef = useRef<(paths: string[], clientX: number, clientY: number) => void>(
    () => {},
  );
  slotDropRef.current = (paths, clientX, clientY) => {
    if (autoArrange || paths.length === 0) return;
    let { c, r } = slotAt(clientX, clientY);
    c = Math.max(0, c);
    r = Math.max(0, r);
    // 雅·插入语义（v0.49 特性5,与挤开预览共用 computeSlotShift——预览即终态）：
    // 单选拖拽在生效级别为雅时,落点槽位插入、被越过的占用项沿行主序链推移一位；
    // 素/多选拖拽维持 v0.27「找空位」语义（雅特有效果,见用户需求描述）
    if (isElegant() && paths.length === 1) {
      const name = sorted.find((e) => e.path === paths[0])?.name;
      const from = name ? slotsByName.get(name) : undefined;
      if (name && from) {
        const idxTo = r * cols + c;
        const idxFrom = from.r * cols + from.c;
        if (idxTo === idxFrom) return; // 原位
        const shift = computeSlotShift(from, { c, r }, cols, slotsByName, new Set([name]));
        if (shift) {
          for (const [n, s] of shift) onSetIconPosition(n, [s.c, s.r]);
        }
        onSetIconPosition(name, [c, r]);
        return;
      }
    }
    const occupant = new Map<string, string>(); // slotKey -> name
    for (const [name, s] of slotsByName) occupant.set(`${s.c}:${s.r}`, name);
    const order = sorted.filter((x) => paths.includes(x.path)).map((x) => x.name);
    const draggedNames = new Set(order);
    let placed = 0;
    for (const name of order) {
      const cur = slotsByName.get(name);
      for (let guard = 0; guard < 4096; guard++) {
        const key = `${c}:${r}`;
        const holder = occupant.get(key);
        const isSelfSlot = cur && cur.c === c && cur.r === r;
        if (isSelfSlot && placed === 0 && order.length === 1) break; // 原位
        if (!holder || draggedNames.has(holder)) {
          onSetIconPosition(name, [c, r]);
          if (holder) occupant.delete(key);
          occupant.set(key, name);
          placed += 1;
          break;
        }
        c += 1;
        if (c >= cols) {
          c = 0;
          r += 1;
        }
      }
    }
  };

  /** HTML5 / 原生拖回落回本窗格、且落点不是文件夹图标：应用内「空槽重摆」。
   *  文件夹图标与跨窗格投放不在这里拦（不 stopPropagation）——事件继续冒泡到
   *  window，由 App 的 drop 监听统一解析收尾（清会话 / 提示条）。 */
  const onBodyDrop = (e: React.DragEvent) => {
    const native = getNativeDragOut();
    const dt = e.dataTransfer;
    if (!native && !dt?.types.includes("application/x-rdir-dnd")) return;
    const srcId = native ? native.sourcePaneId : Number(dt!.getData("application/x-rdir-dnd"));
    if (srcId !== paneId) return;
    const paths = native
      ? native.paths
      : (dt!.getData("text/plain") ?? "").split("\n").filter(Boolean);
    if (paths.length === 0) return;
    const el = document.elementFromPoint?.(e.clientX, e.clientY) as HTMLElement | null;
    const dirPath =
      el?.closest?.("[data-grid-item][data-drop-dir]")?.getAttribute("data-path") ?? null;
    if (dirPath && !paths.includes(dirPath)) return; // 文件夹投放 → App 处理
    e.preventDefault();
    slotDropRef.current(paths, e.clientX, e.clientY);
  };

  // ---- 自研拖拽 + 橡皮筋（引擎抽在 useDragRubberBand，与 FileList 共用）----
  // 本侧注入：文件夹图标命中（[data-grid-item][data-drop-dir]，排除被拖路径自身）、
  // 窗格级落点排除本窗格、空槽重摆回落与 folderHover 高亮
  const [folderHover, setFolderHover] = useState<string | null>(null);
  /** 拖影内容状态（v0.49 特性4）：引擎起拖/操作切换/结束时上报 */
  const [dragGhostState, setDragGhostState] = useState<{
    paths: string[];
    op: "copy" | "move";
  } | null>(null);
  /** 雅·挤开预览（v0.49 特性5）：引擎 A 拖拽悬停本窗格空白时的插入推移映射
   *  （name → 目标槽位）。预览与 slotDrop 插入分支共用 computeSlotShift——
   *  预览即终态,松手零跳动。key 为 shiftKey 序列化（mousemove 去重）。 */
  const [slotPreview, setSlotPreview] = useState<{
    key: string;

    map: Map<string, { c: number; r: number }> | null;
  }>({ key: "", map: null });

  /** 挤开预览的上一帧（from,to）槽位：目标槽未变时短路 computeSlotShift 重算 */
  const slotPreviewFromRef = useRef<ShiftSlot | null>(null);
  const slotPreviewToRef = useRef<ShiftSlot | null>(null);
  const {
    rubber,
    suppressClickRef,
    ghostRef,
    startRubber,
    beginDragCandidate,
    armDragListeners,
    cleanupDrag,
  } = useDragRubberBand({
    rectRef: containerRef,
    hitRootRef: scrollRef,
    hitSelector: "[data-grid-item]",
    paneId,
    // 图标间缝隙被全尺寸内层 relative div 盖住（v0.49 框选起不来的根因），按
    // 「target 不在条目内」判空白：缝隙/边缘/空态都能起框；按在图标上仍由
    // startItemPress 接管（选中+拖拽候选，访达语义不变）
    isBlankPress: (target) =>
      !(target instanceof Element) || target.closest("[data-grid-item]") === null,
    // 拖影内容状态（v0.49 特性4）：起拖/操作切换/结束上报，DragGhost 据此渲染；
    // 结束时同步清掉雅·挤开预览（拖拽会话终止,落位由 slotDrop 完成）
    onDragActiveChange: (s) => {
      setDragGhostState(s);
      if (!s) setSlotPreview((prev) => (prev.key === "" ? prev : { key: "", map: null }));
    },
    selection,
    resolveTarget: (x, y, draggedPaths) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) {
        setSlotPreview((prev) => (prev.key === "" ? prev : { key: "", map: null }));
        return { paneId: null, dirPath: null, destPath: currentDir };
      }
      const dirEl = el.closest("[data-grid-item][data-drop-dir]") as HTMLElement | null;
      if (dirEl) {
        const p = dirEl.dataset.path;
        if (p && !draggedPaths.includes(p)) {
          // 文件夹落点 = 投放语义,不做槽位挤开预览（与 folderHover 高亮同源）
          setSlotPreview((prev) => (prev.key === "" ? prev : { key: "", map: null }));
          return { paneId: null, dirPath: p, destPath: p };
        }
      }
      const paneEl = el.closest("[data-pane-id]") as HTMLElement | null;
      if (paneEl) {
        const id = Number(paneEl.dataset.paneId);
        if (id !== paneId) {
          setSlotPreview((prev) => (prev.key === "" ? prev : { key: "", map: null }));
          return { paneId: id, dirPath: null, destPath: paneEl.dataset.panePath ?? null };
        }
      }
      // 本窗格空白 → 雅·挤开预览：插入推移映射（素/autoArrange/多选 → 清空）
      updateSlotPreview(x, y, draggedPaths);
      return { paneId: null, dirPath: null, destPath: currentDir };
    },
    onSelectRange,
    onClearSelection,
    onDropPaths,
    onDropIntoDir,
    onSlotDrop: (paths, clientX, clientY) => slotDropRef.current(paths, clientX, clientY),
    onHoverChange: setFolderHover,
    onDragOverChange,
    onDropTag,
    onTagHover,
  });

  /** 雅·挤开预览更新（引擎 A 拖拽悬停本窗格空白时逐 move 调用）：计算插入推移
   *  映射并去重 setState。素/autoArrange/多选拖拽一律清空（与 slotDrop 插入分支
   *  同条件同函数——预览即终态）。 */
  const updateSlotPreview = (x: number, y: number, draggedPaths: readonly string[]) => {
    const clear = () => setSlotPreview((prev) => (prev.key === "" ? prev : { key: "", map: null }));
    if (!isElegant() || autoArrange || draggedPaths.length !== 1) {
      clear();
      return;
    }
    const name = sorted.find((e) => e.path === draggedPaths[0])?.name;
    const from = name ? slotsByName.get(name) : undefined;
    if (!name || !from) {
      clear();
      return;
    }
    const to = slotAt(x, y);
    // 跨槽位边界才可能改变推移结果：目标槽与上一帧相同（光标在格子内部移动）
    // 时直接短路——shiftKey 去重只防住了重渲染，computeSlotShift 的 O(n) 占用表
    // 重建此前每帧照跑（10k 图标目录 × 60Hz 的纯浪费）
    if (slotPreviewFromRef.current === from && slotPreviewToRef.current === to) return;
    slotPreviewFromRef.current = from;
    slotPreviewToRef.current = to;
    const map = computeSlotShift(from, to, cols, slotsByName, new Set([name]));
    const key = shiftKey(map);
    setSlotPreview((prev) => (prev.key === key ? prev : { key, map }));
  };

  const startItemPress = (e: React.MouseEvent, entry: FileEntry) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // 重命名输入框内按下：交还给文本拖选（拖拽引擎会把 >5px 的移动升级成
    // 文件拖拽——userSelect=none + 幽灵标签，直接掐断框内选区）
    if ((e.target as HTMLElement).closest?.("input")) return;
    // F2 准心路由（v0.48.1）：重命名图标格上、输入框之外的左键按压 → 转为输入框
    // 文本拖选（同 FileList；图标格输入框带 fitWidth 更窄，更容易按在框外）
    if (
      renaming?.path === entry.path &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey
    ) {
      const inputEl = (e.currentTarget as HTMLElement).querySelector("input");
      if (inputEl) {
        // preventDefault：防原生默认把焦点抢给可聚焦的格子元素（同 FileList）
        e.preventDefault();
        routeRenameRowPress(inputEl, e.clientX);
        return;
      }
    }
    const additive = e.metaKey || e.ctrlKey;
    if (e.shiftKey || additive) return; // 修饰键选择交给 click
    // 图标视图语义（访达一致）：按下未选中图标 = 立即选中并直接成为拖拽候选；
    // 已选中图标按下 = 携带全部选中项拖拽。空白处按下才是框选（startRubber）。
    if (!selectionSet.has(entry.path)) onSelect(entry, false);
    beginDragCandidate(
      e.clientX,
      e.clientY,
      selectionSet.has(entry.path) ? selection : [entry.path],
    );
    armDragListeners();
  };

  // ---- 键盘：方向键网格导航（基于槽位），Enter 打开，Space 加选 ----
  const moveFocus = (dc: number, dr: number) => {
    const cur = slotsByName.get(sorted.find((x) => x.path === primary)?.name ?? "");
    let target: Slot | undefined;
    if (!cur) {
      target = { c: 0, r: 0 };
    } else {
      let c = cur.c + dc;
      let r = cur.r + dr;
      if (dc !== 0 && (c < 0 || c >= cols)) return; // 左右越界不动
      if (r < 0) return;
      // 找最近的占用槽（跳过空洞，直到越界放弃）
      for (let guard = 0; guard < cols * 2 + 8; guard++) {
        if (c >= cols) {
          c = dc > 0 ? 0 : cols - 1;
          r += dc > 0 ? 1 : -1;
          if (r < 0) return;
        }
        const hit = bySlot.get(`${c}:${r}`);
        if (hit) {
          target = { c, r };
          break;
        }
        c += Math.sign(dc) || 0;
        r += Math.sign(dr) || 0;
      }
      if (!target) return;
    }
    const entry = bySlot.get(`${target.c}:${target.r}`);
    if (entry) onSelect(entry, false);
  };

  /** v0.67 图片走应用内查看器；其余条目维持原打开语义（系统默认） */
  const openItem = (entry: FileEntry) => {
    if (onPreviewImage && isImageEntry(entry)) {
      onPreviewImage(entry);
      return;
    }
    onOpen(entry);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        moveFocus(-1, 0);
        break;
      case "ArrowRight":
        e.preventDefault();
        moveFocus(1, 0);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveFocus(0, -1);
        break;
      case "ArrowDown":
        e.preventDefault();
        moveFocus(0, 1);
        break;
      case "Enter": {
        // mod/alt+Enter 留给应用级快捷键（v0.63 结构化预览全屏）
        if (e.ctrlKey || e.metaKey || e.altKey) break;
        const p = sorted.find((x) => x.path === primary);
        if (p) {
          e.preventDefault();
          // 阻断冒泡：全局 keymap「open」会再开一次（文件双开 / SFTP 双下载）
          e.stopPropagation();
          openItem(p);
        }
        break;
      }
      case " ": {
        // 空格 = 预览开关（App 全局 togglePreview）：网格不再消费为切换选中。
        // preventDefault 防网格滚动，放行冒泡
        e.preventDefault();
        break;
      }
    }
  };

  const hasPositions = Object.keys(saved).length > 0;

  return (
    <div
      ref={containerRef}
      data-pane-id={paneId}
      data-pane-path={currentDir}
      style={{ zoom }}
      onWheel={(e) => {
        // Ctrl+滚轮：图标档位循环（与详情列表的窗口缩放区分开）
        if (!e.ctrlKey) return;
        e.preventDefault();
        const sizes: IconSize[] = [48, 64, 96, 128];
        const idx = sizes.indexOf(iconSize);
        const next = sizes[Math.min(sizes.length - 1, Math.max(0, idx + (e.deltaY < 0 ? 1 : -1)))];
        if (next !== iconSize) {
          onIconSizeChange(next);
          showZoomTip(next);
        }
      }}
      onMouseUp={(e) => {
        if (e.button === 3) {
          e.preventDefault();
          onBack();
        } else if (e.button === 4) {
          e.preventDefault();
          onForward();
        }
      }}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background transition-shadow",
        dragTarget && "shadow-[inset_0_0_0_2px_color-mix(in_oklch,var(--primary)_70%,transparent)]",
      )}
      onClick={onActivate}
      onContextMenu={onActivate}
    >
      {linkBadge && (
        <div
          data-sync-link-side={linkBadge}
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5"
          style={{
            background:
              linkBadge === "left"
                ? "var(--sync-mark-left, #f59e0b)"
                : "var(--sync-mark-right, #0ea5e9)",
          }}
        />
      )}
      {zoomTip !== null && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-primary/25 bg-background/85 px-4 py-1.5 text-xl font-semibold text-primary shadow-elevate backdrop-blur-sm">
          {zoomTip}px
        </div>
      )}
      <ContextMenu
        modal={false}
        onOpenChange={(o) => {
          if (!o) setExpandedMenu(null);
        }}
      >
        <ContextMenuTrigger asChild>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              ref={scrollRef}
              data-icongrid-body=""
              tabIndex={0}
              className={cn(
                "min-h-0 flex-1 overflow-y-auto outline-none select-none",
                staleListing && "pointer-events-none opacity-60",
              )}
              onMouseDown={startRubber}
              onKeyDown={handleKeyDown}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              onDrop={onBodyDrop}
            >
              {dragTarget && (
                // pointer-events-none + -mb-6：纯展示浮层，不占流式高度、不抢首行命中，跨窗格拖入时网格内容不在光标下移动
                <div className="pointer-events-none -mb-6 sticky top-0 z-10 flex h-6 items-center justify-center bg-primary/10 text-[11px] font-medium text-primary">
                  {dragOp === "move"
                    ? t("移动到此处（按住 {key} 复制）", { key: isMac ? "Option" : "Alt" })
                    : t("复制到此处")}
                </div>
              )}
              <div className="relative" style={{ height: totalH }}>
                {visibleEntries.map((entry) => {
                  const slot = slotsByName.get(entry.name)!;
                  const selected = selectionSet.has(entry.path);
                  const isPrimary = primary === entry.path;
                  const isRenaming = renaming?.path === entry.path;
                  const kind = fileKindOf(entry);
                  const showThumb = THUMBNAIL_KINDS.has(kind) && !entry.is_dir;
                  const targets = selectionSet.has(entry.path) ? selection : [entry.path];
                  const gridLabel = showExtensions ? entry.name : hideExtension(entry.name, entry.is_dir);
                  return (
                    <ContextMenu
                      key={entry.path}
                      onOpenChange={(o) => {
                        if (!o) setExpandedMenu(null);
                      }}
                    >
                      <ContextMenuTrigger asChild>
                        <div
                          data-grid-item=""
                          data-path={entry.path}
                          data-drop-dir={entry.is_dir ? "" : undefined}
                          role="gridcell"
                          aria-selected={selected}
                          tabIndex={-1}
                          // 重命名会话中禁用条目拖拽：拖选路由（startItemPress 的
                          // renaming 分支）preventDefault mousedown 已能拦住原生
                          // 拖拽，这里彻底关掉来源，防个别按压点漏 preventDefault
                          // 被真硬件鼠标的原生拖拽劫持（v0.49 BUG2 硬化）
                          draggable={!isRenaming}
                          onDragStart={(e) => {
                            // 拖拽已被外部取消（测试钩子/上层否决）→ 浏览器不会进入
                            // 原生拖拽，mousemove 照常派发，自研引擎 A 继续接管
                            if (e.defaultPrevented) return;
                            const paths = selectionSet.has(entry.path) ? selection : [entry.path];
                            // 原生拖出仅支持真实文件系统路径；sftp://、http:// 等虚拟路径走 HTML5 文本拖拽
                            // （应用内投放两条链路都由 App 的 window 监听完成，目标窗格类型无关）
                            const canNative =
                              canNativeDragOut() &&
                              paths.every((p) => !isSftpPath(p) && !isNfsPath(p) && !isHttpPath(p));
                            if (canNative) {
                              // Windows 原生拖出（OLE 拖拽携带 CF_HDROP 文件引用）：浏览器上传
                              // 投放区 / 资源管理器只认真实文件，HTML5 的 text/uri-list 文本
                              // 格式一律被拒。preventDefault 后 HTML5 拖拽不会发生，拖回落到
                              // 本窗口的 dragover/drop 由 App 的 window 监听按 nativeDragOut 会话驱动
                              e.preventDefault();
                              cleanupDrag();
                              setNativeDragOut({ sourcePaneId: paneId, paths });
                              dragOutFiles(paths)
                                .catch((err) => console.warn("[rdir] 原生拖出失败：", err))
                                .finally(() => {
                                  setNativeDragOut(null);
                                  // 拖出窗外松手时 JS 收不到 drop/dragend，在此兜底清提示条
                                  cleanupDrag();
                                });
                              return;
                            }
                            if (canNativeDragOut()) {
                              // v0.34 Windows 原生拖放接管后 HTML5 投放不再到达页面：虚拟路径
                              // （sftp/http）保留自研鼠标拖拽（按下即是拖拽候选），只需阻止 HTML5 拖拽
                              e.preventDefault();
                              return;
                            }
                            // macOS / 非 Tauri 环境：HTML5 拖出（WKWebView 把 file:// uri-list 映射为
                            // NSURL；路径须百分号编码 + CRLF 结尾，中文/空格文件名才能进
                            // Finder / Dock 废纸篓，见 fileUriList）。选中文本为空时拖当前项，
                            // 否则拖选中项
                            e.dataTransfer.setData("text/uri-list", fileUriList(paths));
                            e.dataTransfer.setData("text/plain", paths.join("\n"));
                            // 应用内拖拽标记：window 的 dragover/drop 据此驱动投放高亮与落盘
                            e.dataTransfer.setData("application/x-rdir-dnd", String(paneId));
                            e.dataTransfer.effectAllowed = "copyMove";
                            setHtml5Drag({ sourcePaneId: paneId, paths });
                            // 原生拖拽接管后 mousemove/mouseup 停发——停掉自研鼠标拖拽，
                            // 两套体系只留一套收尾（v0.27 旧实现因此冲突才禁用 draggable）
                            cleanupDrag();
                          }}
                          onMouseDown={(e) => startItemPress(e, entry)}
                          onClick={(e) => {
                            if (suppressClickRef.current) {
                              suppressClickRef.current = false;
                              return;
                            }
                            // v0.52 双击改由单击自行判定（lib/row-click），不再挂 onDoubleClick：
                            // WKWebView 只在连击序号==2 时派发 dblclick，连续快速点击后的偶数击
                            // 不再触发（快速连钻卡在下一层的根因）；重命名框内点击不参与判定
                            const now = Date.now();
                            const last = lastClickRef.current;
                            const intent = (e.target as HTMLElement).closest?.("input")
                              ? "select"
                              : rowClickIntent(
                                  e.detail,
                                  last && last.path === entry.path ? now - last.time : Infinity,
                                );
                            if (intent === "open") {
                              lastClickRef.current = null;
                              openItem(entry);
                              return;
                            }
                            if (intent === "rename") {
                              // 慢速双击（Finder 风格）：两次独立单击同一条目、间隔 >450ms
                              lastClickRef.current = null;
                              onRename(entry);
                              return;
                            }
                            if (e.detail === 1) lastClickRef.current = { path: entry.path, time: now };
                            if (e.shiftKey) {
                              e.preventDefault();
                              const clickIdx = sorted.findIndex((x) => x.path === entry.path);
                              const anchorIdx = sorted.findIndex((x) => x.path === selection[0]);
                              if (anchorIdx >= 0 && clickIdx >= 0 && anchorIdx !== clickIdx) {
                                const [lo, hi] =
                                  anchorIdx < clickIdx
                                    ? [anchorIdx, clickIdx]
                                    : [clickIdx, anchorIdx];
                                onSelectRange(sorted.slice(lo, hi + 1).map((x) => x.path));
                                return;
                              }
                              onSelect(entry, false);
                              return;
                            }
                            // 未选中项在 mousedown 已立即单选：随后 click 不再重复提交同一结果；
                            // 修饰键（加选/切换）与多选收敛为单选仍走 onSelect。
                            const additive = e.metaKey || e.ctrlKey;
                            if (!additive && selection.length === 1 && selection[0] === entry.path) return;
                            onSelect(entry, additive);
                          }}
                          onAuxClick={(e) => {
                            if (e.button === 1) {
                              e.preventDefault();
                              if (entry.is_dir) onMiddleOpen(entry.path);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                              openItem(entry);
                            }
                          }}
                          className={cn(
                            "group absolute flex cursor-default flex-col items-center gap-1 rounded-lg p-2",
                            // v0.67 缩略图卡片底：照片墙每格带卡片底（选中/悬停仍按原语义覆盖）
                            showThumb && !selected && "bg-muted/50",
                            selected ? "bg-selected" : "hover:bg-muted",
                            // v0.52.1 重命名框按内容向右扩出格子：置顶整格，否则 DOM 靠后的
                            // 图标（含文件名）后绘制会把输入框压住（真机表现为邻格文件名叠在
                            // 输入文字上）。输入框自带不透明底，扩出部分不会透出邻格内容。
                            isRenaming && "z-30",
                            // v0.52 剪切置灰（Windows 语义）：剪贴板 op=cut 的行半透明
                            cutPaths?.has(entry.path) && "opacity-50",
                            isPrimary && "ring-1 ring-inset ring-primary/40",
                            (dragDir === entry.path || folderHover === entry.path) &&
                              "bg-primary/15 ring-2 ring-inset ring-primary",
                          )}
                          style={{
                            left: GRID_PAD + slot.c * (cell.w + GRID_GAP),
                            top: GRID_PAD + slot.r * rowH,
                            width: cell.w,
                            height: cell.h,
                            // 雅·挤开预览（v0.49 特性5）：被推移项按目标槽位差施加
                            // transform（transition 0ms=素,雅=var 驱动的平滑推移）。
                            // 左/顶不动、只走 transform,松手落位(改 left/top)与预览
                            // 同帧衔接零跳动
                            transform: (() => {
                              const ps = slotPreview.map?.get(entry.name);
                              if (!ps) return undefined;
                              return `translate(${(ps.c - slot.c) * (cell.w + GRID_GAP)}px, ${(ps.r - slot.r) * rowH}px)`;
                            })(),
                            transition: "transform var(--rdir-anim-dur) var(--rdir-anim-ease, ease)",
                          }}
                        >
                          {showThumb ? (
                            <ThumbImage
                              path={entry.path}
                              mtime={entry.modified}
                              size={iconSize}
                              className="shrink-0"
                              fallback={
                                <NativeFileIcon entry={entry} size={iconSize} className="drop-shadow-md" />
                              }
                            />
                          ) : (
                            <NativeFileIcon
                              entry={entry}
                              size={iconSize}
                              className="shrink-0 drop-shadow-md"
                            />
                          )}
                          {isRenaming ? (
                            // -my-[5px]：24px 输入框替换 ~14px 行高的名称标签，不加负
                            // 外边距字形比原名称低约 5px（重命名「往下微移」）——上下
                            // 各收 5px 让框中心对齐原标签行中心，越出的 1px 落进图标
                            // 下方 gap 与格子底部留白，无遮挡
                            <div className="-my-[5px] w-full shrink-0">
                              <RenameInput
                                initial={renaming.name}
                                isDir={entry.is_dir}
                                fitWidth={{
                                  // 宽度下限=格子内容宽；上限=从格子内容左缘到窗格右缘的余量，
                                  // 框允许越出格子向右扩展（对齐资源管理器）但不产生横向滚动
                                  min: cell.w - 16,
                                  max: Math.max(
                                    cell.w - 16,
                                    viewportW -
                                      (GRID_PAD + slot.c * (cell.w + GRID_GAP) + 10) -
                                      4,
                                  ),
                                }}
                                onCommit={(name) => onRenameCommit(entry.path, name)}
                                onCancel={onRenameCancel}
                              />
                            </div>
                          ) : (
                            <>
                              {/* shrink-0：标签绝不参与 flex 压缩——空间不足时被挤矮 +
                                  overflow:hidden 会把第二行文字拦腰切断（v0.41 修复） */}
                              <span
                                className={cn(
                                  "w-full shrink-0 line-clamp-2 break-words text-center text-[11px] leading-tight",
                                  entry.is_dir && "font-medium",
                                  entry.is_symlink && "italic",
                                  selected && "font-semibold",
                                )}
                                title={entry.name}
                              >
                                {gridLabel}
                              </span>
                              {/* 选中/悬停展开全名浮层：绝对定位盖到下方内容上，
                                  最多 4 行（长哈希名两行内放不下的兜底，悬停 title 仍在）。
                                  pointer-events-none：浮层延伸到格子下方的缝隙里，可点会
                                  把「缝隙起框选」的按压吞成条目拖拽候选（v0.49，同 FileList
                                  nameTip 的处理） */}
                              <span
                                data-testid="grid-label-full"
                                className={cn(
                                  "pointer-events-none absolute inset-x-1 top-full z-20 hidden rounded-md border bg-background px-1.5 py-1 text-center text-[11px] leading-snug break-words shadow-lg",
                                  isPrimary ? "block" : "group-hover:block",
                                )}
                                aria-hidden
                              >
                                {gridLabel}
                              </span>
                            </>
                          )}
                          <TagDots path={entry.path} fileTags={fileTags} tags={tagsProp} tagNames={tagNames} />
                        </div>
                      </ContextMenuTrigger>
                      <EntryContextMenuContent
                        entry={entry}
                        targets={targets}
                        entries={sorted}
                        paneId={paneId}
                        pluginOpener={pluginOpener}
                        pluginTerminal={pluginTerminal}
                        openers={openers}
                        shells={shells}
                        vscodeDetected={vscodeDetected}
                        gitTools={gitTools}
                        pluginGit={pluginGit}
                        onGitAction={onGitAction}
                        quickTools={quickTools}
                        onOpenVscode={onOpenVscode}
                        onOpenGitTool={onOpenGitTool}
                        onOpenQuickTool={onOpenQuickTool}
                        onConfigureQuickTools={onConfigureQuickTools}
                        fileTags={fileTags}
                        tags={tagsProp}
                        tagNames={tagNames}
                        customQuick={customQuick}
                        compareBase={compareBase}
                        renaming={renaming}
                        canUndo={canUndo}
                        canRedo={canRedo}
                        expandedMenu={expandedMenu}
                        onToggleGroup={toggleMenuGroup}
                        onOpen={openItem}
                        onOpenWith={onOpenWith}
                        elevated={elevated}
                        onRunAsAdmin={onRunAsAdmin}
                        onAddCustomOpener={onAddCustomOpener}
                        onOpenTerminal={onOpenTerminal}
                        onShareDir={onShareDir}
                        onCompress={onCompress}
                        onExtract={onExtract}
                onCreateShortcuts={onCreateShortcuts}
                menuCfg={menuCfg}
                        onCopy={onCopy}
                        onCut={onCut}
                        onRename={onRename}
                        onBatchRename={onBatchRename}
                        onDelete={onDelete}
                        onUndo={onUndo}
                        onRedo={onRedo}
                        onCopyPath={onCopyPath}
                        onSetCompareBase={onSetCompareBase}
                        onCompareWithBase={onCompareWithBase}
                        onComparePick={onComparePick}
                        onCompareSelected={onCompareSelected}
                        onViewPatch={onViewPatch}
                        onToggleTag={onToggleTag}
                        onToggleQuick={onToggleQuick}
                        onRefresh={onRefresh}
                        onProperties={onProperties}
                        onCheckLock={onCheckLock}
                        onBrowseArchive={onBrowseArchive}
                        onNewFolder={onNewFolder}
                        onNewFile={onNewFile}
                      />
                    </ContextMenu>
                  );
                })}
              </div>
              {sorted.length === 0 && (
                <div className="flex h-24 items-center justify-center text-xs text-muted-foreground">
                  {t("此目录为空")}
                </div>
              )}
              {rubber && (
                <div
                  className="pointer-events-none absolute z-10 border border-primary/70 bg-primary/10"
                  style={{
                    left: rubber.left,
                    top: rubber.top,
                    width: Math.max(0, rubber.right - rubber.left),
                    height: Math.max(0, rubber.bottom - rubber.top),
                  }}
                />
              )}
            </div>

            {/* 拖拽拖影（v0.49 特性4）：位置仍由引擎 ghostRef 命令式驱动。
                dropDirName = folderHover 的显示名（引擎 A 命中文件夹图标时给出
                「复制/移动到「XX」」落点确认行,与 folderHover 高亮同源） */}
            <DragGhost
              ghostRef={ghostRef}
              paths={dragGhostState?.paths ?? []}
              op={dragGhostState?.op ?? "copy"}
              entries={sorted}
              dropDir={folderHover ? (sorted.find((e) => e.path === folderHover)?.name ?? null) : null}
            />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          className="max-h-[var(--radix-context-menu-content-available-height)] min-w-48 overflow-y-auto [scrollbar-width:thin]"
          collisionPadding={10}
        >
          <BlankContextMenuContent
            currentDir={currentDir}
            pluginOpener={pluginOpener}
            pluginTerminal={pluginTerminal}
            showTerminal={pluginTerminal && shells.length > 0}
            terminalIcon={<span className="mr-2 h-4 w-4" />}
            terminalSeparator={false}
            quickTools={quickTools}
            onOpenQuickTool={onOpenQuickTool}
            onConfigureQuickTools={onConfigureQuickTools}
            shells={shells}
            gitBash={gitBash}
            onOpenTerminal={onOpenTerminal}
            onOpenGitTool={onOpenGitTool}
            pluginGit={pluginGit}
            onGitAction={onGitAction}
            expandedMenu={expandedMenu}
            onToggleGroup={toggleMenuGroup}
            onNewFolder={onNewFolder}
            onNewFile={onNewFile}
            canPaste={canPaste}
            onPaste={onPaste}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={onUndo}
            onRedo={onRedo}
            onSelectAll={onSelectAll}
            onInvertSelection={onInvertSelection}
            onDiff={onDiff}
            onSyncDiff={onSyncDiff}
            onRefresh={onRefresh}
            onPropertiesDir={onPropertiesDir}
            gridExtras={
              <>
                <MenuGroup
                  id="sortGrid"
                  label={t("排序方式")}
                  icon={<LayoutGrid className="mr-2 h-4 w-4" />}
                  expanded={expandedMenu === "sortGrid"}
                  onToggle={toggleMenuGroup}
                >
                  {(
                    [
                      ["name", t("名称")],
                      ["size", t("大小")],
                      ["modified", t("修改时间")],
                      ["type", t("类型")],
                    ] as [SortKey, string][]
                  ).map(([key, label]) => (
                    <ContextMenuItem key={key} onSelect={() => onSort(key)}>
                      {label}
                      {sortKey === key && " ✓"}
                    </ContextMenuItem>
                  ))}
                </MenuGroup>
                <MenuGroup
                  id="iconSize"
                  label={t("图标大小")}
                  icon={<LayoutGrid className="mr-2 h-4 w-4" />}
                  expanded={expandedMenu === "iconSize"}
                  onToggle={toggleMenuGroup}
                >
                  {([48, 64, 96, 128] as IconSize[]).map((s) => (
                    <ContextMenuItem key={s} onSelect={() => onIconSizeChange(s)}>
                      {s === 48 ? t("小") : s === 64 ? t("中") : s === 96 ? t("大") : t("超大")}
                      {iconSize === s && " ✓"}
                    </ContextMenuItem>
                  ))}
                </MenuGroup>
                <ContextMenuItem
                  onSelect={onToggleAutoArrange}
                  data-auto-arrange-item=""
                >
                  <LayoutGrid className="mr-2 h-4 w-4" /> {t("自动排列")}
                  {autoArrange && <span className="ml-1">✓</span>}
                </ContextMenuItem>
                {hasPositions && !autoArrange && (
                  <ContextMenuItem onSelect={onClearIconPositions}>
                    <LayoutGrid className="mr-2 h-4 w-4" /> {t("整理图标")}
                  </ContextMenuItem>
                )}
              </>
            }
          />
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}
