import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Clipboard,
  Crosshair,
  ExternalLink,
  EyeOff,
  File,
  FileSearch,
  FileX,
  Film,
  Folder,
  FolderSearch,
  FolderTree,
  Image as ImageIcon,
  Layers,
  ListFilter,
  Loader2,
  Maximize2,
  Minimize2,
  Package,
  Pencil,
  Regex,
  Search,
  SearchX,
  Server,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { NativeFileIcon } from "@/components/NativeFileIcon";
import { RenameInput } from "@/components/RenameInput";
import { DragGhostCards } from "@/components/DragGhost";
import { useModalLayer } from "@/hooks/useModalLayer";
import { isTopModalLayer } from "@/lib/modal-stack";
import { findFiles, indexSearch, indexStatus, renameEntry, searchContent, dragOutFiles } from "@/lib/api";
import { matchesSearchType, searchTypeParams, type SearchType } from "@/lib/filekind";
import { isSftpPath, isNfsPath, isHttpPath } from "@/lib/sftp-path";
import { canNativeDragOut, fileUriList, setHtml5Drag, setNativeDragOut } from "@/lib/native-drag";
import {
  emitSearchDragHover,
  finishSearchDrag,
  getSearchDrag,
  onSearchDragFinish,
  onSearchDragHover,
  resolveSearchDropAt,
  setSearchDrag,
  type SearchDropKind,
} from "@/lib/search-drag";
import { rootZoomFactor } from "@/lib/zoom";
import { useT } from "@/lib/LanguageProvider";
import { terr } from "@/lib/i18n";
import { isMac } from "@/lib/keymap";
import {
  loadSearchExclude,
  loadSearchFullscreen,
  loadSearchMaxDepth,
  saveSearchExclude,
  saveSearchFullscreen,
  saveSearchMaxDepth,
} from "@/lib/persist";
import { globToRegExp } from "@/lib/batch-rename";
import type { FileEntry, FindEntry, IndexHit, IndexStatusView, SearchMatch } from "@/lib/types";
import { cn } from "@/lib/utils";

function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const idx = name.lastIndexOf(".");
  if (idx <= 0) return "";
  return name.slice(idx + 1).toLowerCase();
}

/** 路径去掉末段后的目录部分（含尾分隔符；无分隔符 → 空串） */
function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i < 0 ? "" : path.slice(0, i + 1);
}

/** 灯芯按钮灯色分组：蓝/绿/青 = 搜索范围，琥珀/紫 = 匹配方式 */
type ChipColor = "blue" | "green" | "teal" | "amber" | "purple";

const CHIP_ON: Record<ChipColor, { frame: string; led: string }> = {
  blue: {
    frame: "border-blue-500/60 bg-blue-500/10 text-blue-600 dark:text-blue-400",
    led: "bg-blue-500 shadow-[0_0_4px_rgba(59,130,246,0.9)]",
  },
  green: {
    frame: "border-emerald-500/60 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    led: "bg-emerald-500 shadow-[0_0_4px_rgba(16,185,129,0.9)]",
  },
  teal: {
    frame: "border-teal-500/60 bg-teal-500/10 text-teal-600 dark:text-teal-400",
    led: "bg-teal-500 shadow-[0_0_4px_rgba(20,184,166,0.9)]",
  },
  amber: {
    frame: "border-amber-500/60 bg-amber-500/10 text-amber-600 dark:text-amber-400",
    led: "bg-amber-500 shadow-[0_0_4px_rgba(245,158,11,0.9)]",
  },
  purple: {
    frame: "border-purple-500/60 bg-purple-500/10 text-purple-600 dark:text-purple-400",
    led: "bg-purple-500 shadow-[0_0_4px_rgba(168,85,247,0.9)]",
  },
};

/** 灯芯开关按钮：左侧 LED 灯珠；点亮 = 彩色边框 + 淡彩底 + 灯珠发光 */
function ToggleChip({
  on,
  color,
  label,
  title,
  icon,
  onClick,
}: {
  on: boolean;
  color: ChipColor;
  label: string;
  title: string;
  /** OD 风格的功能图标；亮灯仍由左侧灯珠 + 彩色描边表达 */
  icon?: ReactNode;
  onClick: () => void;
}) {
  const s = CHIP_ON[color];
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={cn(
        "flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors",
        on
          ? s.frame
          : "border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full transition-all",
          on ? s.led : "bg-border",
        )}
      />
      {icon ? (
        <span className="shrink-0" aria-hidden>
          {icon}
        </span>
      ) : null}
      {label}
    </button>
  );
}

/** 深度下拉：递归搜索层数上限（fd 与内容递归共用持久化值）；哨兵 0 = 不限。
 * v0.46 由原生 select 改为下拉菜单 chip（IntelliJ 式筛选钮），选中项带 ✓。 */
function DepthSelect({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const t = useT();
  const options = [1, 2, 3, 5, 10] as const;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("搜索深度")}
          title={t("递归层数上限（不限 = 一直递归到底）")}
          className={cn(
            "flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors",
            value == null
              ? "border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              : "border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-400",
          )}
        >
          <Layers className="h-3 w-3" />
          {value == null ? t("深度不限") : t("深度：{n} 层", { n: value })}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-32">
        {options.map((n) => (
          <DropdownMenuItem key={n} onSelect={() => onChange(n)}>
            <Check className={cn("h-3.5 w-3.5", n === value ? "opacity-100" : "opacity-0")} />
            {t("深度：{n} 层", { n })}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onChange(null)}>
          <Check className={cn("h-3.5 w-3.5", value == null ? "opacity-100" : "opacity-0")} />
          {t("不限")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 类型下拉（feat/search-filetype）：文件名检索按类型过滤——全部 / 文件夹 / 文件 /
 * 图片 / 视频 / 程序。「文件」= 所有非文件夹，三类扩展名类型是它的快捷子集。
 * fd 与全盘索引在 Rust 侧 500 条截断前过滤（isDir + exts 白名单，filekind 同源），
 * 当前层前端过滤——三引擎语义一致。类型选择不持久化，每次打开重置为「全部」。 */
const SEARCH_TYPE_OPTIONS: ReadonlyArray<{ value: SearchType; icon: typeof Folder }> = [
  { value: "all", icon: ListFilter },
  { value: "folder", icon: Folder },
  { value: "file", icon: File },
  { value: "image", icon: ImageIcon },
  { value: "video", icon: Film },
  { value: "app", icon: Package },
];

/** 类型图标沿用结果行/菜单的图标配色 */
const TYPE_ICON_TINT: Record<SearchType, string> = {
  all: "text-muted-foreground",
  folder: "text-folder",
  file: "text-muted-foreground",
  image: "text-emerald-400",
  video: "text-violet-400",
  app: "text-amber-400",
};

/** 类型名：key 以 t() 字面量集中在此（变量传参 extract-keys 扫不到，
 * 此前「全部 / 视频 / 程序」三键因此漏进语言包）；下拉与状态行共用。 */
function searchTypeLabel(value: SearchType, t: (key: string) => string): string {
  switch (value) {
    case "folder":
      return t("文件夹");
    case "file":
      return t("文件");
    case "image":
      return t("图片");
    case "video":
      return t("视频");
    case "app":
      return t("程序");
    default:
      return t("全部");
  }
}

function TypeSelect({ value, onChange }: { value: SearchType; onChange: (v: SearchType) => void }) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("搜索类型")}
          title={t("按类型过滤结果（文件夹 / 文件 / 图片 / 视频 / 程序）")}
          className={cn(
            "flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors",
            value === "all"
              ? "border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              : "border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-400",
          )}
        >
          <ListFilter className="h-3 w-3" />
          {value === "all" ? t("类型") : t("类型：{t}", { t: searchTypeLabel(value, t) })}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[200px]">
        <DropdownMenuLabel className="text-[10.5px] font-semibold tracking-[0.06em] text-muted-foreground">
          {t("搜索类型")}
        </DropdownMenuLabel>
        {SEARCH_TYPE_OPTIONS.map((o) => (
          <DropdownMenuItem key={o.value} onSelect={() => onChange(o.value)} className="gap-2">
            <o.icon className={cn("h-3.5 w-3.5", TYPE_ICON_TINT[o.value])} />
            <span>{searchTypeLabel(o.value, t)}</span>
            <Check
              className={cn(
                "ml-auto h-3.5 w-3.5 text-primary",
                o.value === value ? "opacity-100" : "opacity-0",
              )}
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 主输入容器（v0.46 IntelliJ 式）：左侧引导图标 + 无边框输入 + 聚焦外圈；onClear 清空按钮 */
function SearchField({
  icon,
  onClear,
  input,
}: {
  icon: ReactNode;
  onClear?: () => void;
  input: ReactNode;
}) {
  const t = useT();
  return (
    <div className="group flex h-10 items-center gap-2 rounded-xl border border-input bg-gradient-to-b from-card/70 to-input px-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)] transition-[border-color,box-shadow,background-color] focus-within:border-ring/60 focus-within:from-card focus-within:to-card focus-within:ring-[3px] focus-within:ring-ring/20">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-focus-within:bg-primary/15 group-focus-within:text-primary">
        {icon}
      </span>
      {input}
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          title={t("清空")}
          aria-label={t("清空")}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <kbd className="hidden h-[18px] shrink-0 items-center rounded-[5px] border border-border bg-card px-1.5 font-mono text-[10.5px] leading-none text-muted-foreground sm:inline-flex">
        {isMac ? "⌘F" : "Ctrl F"}
      </kbd>
    </div>
  );
}

/** 字面量高亮（不区分大小写），返回节点列表 */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const q = query.toLowerCase();
  const lower = text.toLowerCase();
  const parts: { t: string; hit: boolean }[] = [];
  let i = 0;
  while (i < text.length) {
    const idx = lower.indexOf(q, i);
    if (idx < 0) {
      parts.push({ t: text.slice(i), hit: false });
      break;
    }
    if (idx > i) parts.push({ t: text.slice(i, idx), hit: false });
    parts.push({ t: text.slice(idx, idx + q.length), hit: true });
    i = idx + q.length;
  }
  return (
    <>
      {parts.map((p, n) =>
        p.hit ? (
          <mark key={n} className="rounded-sm bg-yellow-300/70 px-0.5 text-foreground">
            {p.t}
          </mark>
        ) : (
          <span key={n}>{p.t}</span>
        ),
      )}
    </>
  );
}

/** 一条搜索结果：单击选中、双击打开（文件走系统关联程序，目录进入）、右键定位/打开/重命名/复制路径；
 *  feat/search-drag 起可左键拖动（draggable + onDragStart 分流三路载体，见 SearchPanel.startSearchDrag） */
function ResultRow({
  path,
  relPath,
  isDir,
  selected,
  entry,
  onActivate,
  onReveal,
  onOpenFile,
  onCopyPath,
  onRename,
  onStartDrag,
  renaming,
  children,
}: {
  path: string;
  relPath: string;
  isDir: boolean;
  selected: boolean;
  /** 本行条目元数据（拖拽会话的拖影回查用；各渲染处已合成 FileEntry） */
  entry: FileEntry;
  onActivate: () => void;
  onReveal: (path: string, isDir: boolean) => void;
  onOpenFile: (path: string) => void;
  onCopyPath: (path: string) => void;
  /** 右键重命名（仅本地路径）：进入行内编辑 */
  onRename?: (path: string, name: string) => void;
  /** 左键拖动起拖（feat/search-drag）：传入即开启行的 draggable */
  onStartDrag?: (e: ReactDragEvent<HTMLButtonElement>, path: string, entry: FileEntry) => void;
  /** 当前行改名中：渲染行内输入框（不再挂右键菜单） */
  renaming?: { name: string; onCommit: (name: string) => void; onCancel: () => void } | null;
  children: ReactNode;
}) {
  // useT 必须在早退分支之前（Rules of Hooks）：useContext 虽不占 hook 链今天没炸，
  // 但仓库无 eslint-plugin-react-hooks 防线——将来在早退前加任何 useState/useEffect
  // 都会触发渲染期 invariant 崩溃，顺序统一收口在这里
  const name = path.split(/[\\/]/).pop() ?? path;
  const t = useT();
  if (renaming) {
    return (
      <div
        data-search-path={path}
        className="flex w-full items-center gap-1.5 px-2 py-1"
      >
        <RenameInput initial={renaming.name} isDir={isDir} onCommit={renaming.onCommit} onCancel={renaming.onCancel} />
      </div>
    );
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          data-search-path={path}
          draggable={!!onStartDrag}
          onDragStart={onStartDrag ? (e) => onStartDrag(e, path, entry) : undefined}
          onClick={onActivate}
          onDoubleClick={() => (isDir ? onReveal(path, true) : onOpenFile(path))}
          className={cn(
            "w-full text-left hover:bg-muted",
            selected && "bg-selected",
          )}
          title={path}
        >
          {children}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={() => onReveal(path, isDir)}>
          <Crosshair className="mr-2 h-4 w-4" /> {isDir ? t("定位到文件夹") : t("定位到文件")}
        </ContextMenuItem>
        {!isDir && (
          <ContextMenuItem onClick={() => onOpenFile(path)}>
            <ExternalLink className="mr-2 h-4 w-4" /> {t("打开（默认应用）")}
          </ContextMenuItem>
        )}
        {onRename && !isSftpPath(path) && !isNfsPath(path) && (
          <ContextMenuItem onClick={() => onRename(path, name)}>
            <Pencil className="mr-2 h-4 w-4" /> {t("重命名")}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onCopyPath(path)}>
          <Clipboard className="mr-2 h-4 w-4" /> {t("复制绝对路径")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onCopyPath(relPath)}>
          <Clipboard className="mr-2 h-4 w-4" /> {t("复制相对路径")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** 搜索拖拽专属投放区（feat/search-drag）：拖动会话期间 portal 到 body（z-60 悬浮于
 *  面板与窗格之上）——右上角「四分支+中心圆」取消区、右下角垃圾箱。
 *  悬停高亮由 dropHover 驱动（面板鼠标链本地解析 / App 原生·HTML5 链路经
 *  emitSearchDragHover 通报——OLE 拖拽期间页面收不到鼠标事件，只能后者）。
 *  data-search-drop：resolveSearchDropAt 的落点锚；垃圾箱禁用态（会话含远程路径，
 *  回收站是本地文件系统概念）带 data-disabled，落点解析按取消处理。 */
function SearchDropZones({
  paths,
  hover,
  ghostRef,
  ghostPaths,
  ghostEntries,
  ghostHint,
}: {
  paths: string[];
  hover: SearchDropKind | null;
  /** 指针链分支的跟手拖影（OLE/HTML5 分支用 App 层原生拖影，此 ref 空转） */
  ghostRef: RefObject<HTMLDivElement | null>;
  ghostPaths: string[];
  ghostEntries: FileEntry[];
  ghostHint: string | null;
}) {
  const t = useT();
  const trashEnabled = paths.every((p) => !isSftpPath(p) && !isNfsPath(p) && !isHttpPath(p));
  return createPortal(
    <>
      {/* 右上角取消区：四臂十字 + 中心圆（圆内 ✕） */}
      <div
        data-search-drop="cancel"
        title={t("松开取消拖拽")}
        className={cn(
          // w-28 固定宽：激活态文案「拖到这里取消→松开取消」变短，无固定宽时框随内容缩窄
          // （垃圾箱同款 w-28 没这个问题），scale-110 的 10% 放大补不回来
          "fixed right-5 top-5 z-[60] flex w-28 flex-col items-center gap-0.5 rounded-xl border-2 p-2 transition-all",
          hover === "cancel"
            ? "scale-110 border-primary bg-primary/15 text-primary shadow-elevate"
            : "border-border/70 bg-background/80 text-muted-foreground shadow-lg backdrop-blur-sm",
        )}
      >
        <svg
          viewBox="0 0 48 48"
          className="h-11 w-11"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          aria-hidden
        >
          <line x1="24" y1="3" x2="24" y2="13" />
          <line x1="24" y1="35" x2="24" y2="45" />
          <line x1="3" y1="24" x2="13" y2="24" />
          <line x1="35" y1="24" x2="45" y2="24" />
          <circle cx="24" cy="24" r="9" />
          <line x1="20.5" y1="20.5" x2="27.5" y2="27.5" strokeWidth={2} />
          <line x1="27.5" y1="20.5" x2="20.5" y2="27.5" strokeWidth={2} />
        </svg>
        <span className="text-[11px] font-medium">{hover === "cancel" ? t("松开取消") : t("拖到这里取消")}</span>
      </div>
      {/* 右下角垃圾箱：拖入 = 删除到回收站（可 Ctrl+Z 撤销）；含远程路径时禁用 */}
      <div
        data-search-drop="trash"
        data-disabled={!trashEnabled || undefined}
        aria-disabled={!trashEnabled}
        title={trashEnabled ? t("松开删除到回收站（Ctrl+Z 可撤销）") : t("回收站仅支持本地文件")}
        className={cn(
          "fixed bottom-6 right-6 z-[60] flex w-28 flex-col items-center gap-1 rounded-xl border-2 p-3 transition-all",
          !trashEnabled && "opacity-40",
          trashEnabled && hover === "trash"
            ? "scale-110 border-destructive bg-destructive/15 text-destructive shadow-elevate"
            : trashEnabled
              ? "border-border/70 bg-background/80 text-muted-foreground shadow-lg backdrop-blur-sm"
              : "border-border/50 bg-background/60 text-muted-foreground/60",
        )}
      >
        <Trash2 className="h-8 w-8" />
        <span className="text-center text-[11px] font-medium">
          {trashEnabled ? (hover === "trash" ? t("松开删除") : t("拖到这里删除")) : t("不可删除")}
        </span>
      </div>
      {/* 指针链分支跟手拖影（portal 在 body：documentElement.zoom 同样放大此子树，
          translate 前须 ÷ rootZoomFactor 折算——同 App 层原生拖影） */}
      <div
        ref={ghostRef}
        data-search-drag-ghost=""
        className="pointer-events-none fixed left-0 top-0 z-[60] opacity-0 [transition:opacity_var(--rdir-anim-dur)_linear]"
        style={{ transform: "translate(0px, 0px)" }}
      >
        <DragGhostCards paths={ghostPaths} op="copy" entries={ghostEntries} hint={ghostHint} />
      </div>
    </>,
    document.body,
  );
}

/**
 * 搜索面板（v0.29.0 起以居中模态框展示；此前为右侧停靠窄栏）。
 * 文件名检索：当前层前端过滤 / fd 递归引擎；内容检索：当前层 / 递归。
 * 选项为灯芯按钮（蓝=递归 绿=隐藏 琥珀=大小写 紫=正则/通配），两 tab 同一套语义。
 * feat/search-drag：结果行可左键拖动——拖到窗格=复制、右下角垃圾箱=删除（可撤销）、
 * Esc/右键/右上角取消区=取消；拖动期间面板隐藏（invisible 不卸载），收尾一律恢复。
 */
/** 全盘索引状态行（自管 2s 轮询 index_status）：轮询只重渲染本行——旧实现
 *  setIdxStatus 新对象进主组件 state，灯钮点亮期间整面板（含至多 500 行结果）
 *  每 2s 全量重渲染一遍（v0.50 评审 P2）。组件仅在面板卸载时随卸载清理。 */
function IndexStatusLine() {
  const t = useT();
  const [status, setStatus] = useState<IndexStatusView | null>(null);
  useEffect(() => {
    let alive = true;
    const poll = () =>
      indexStatus()
        .then((s) => {
          if (alive) setStatus(s);
        })
        .catch(() => {});
    poll();
    const timer = window.setInterval(poll, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  if (!status) return null;
  const text =
    status.phase === "building"
      ? t("索引构建中（已索引 {n} 项）", { n: status.entries })
      : status.phase === "disabled"
        ? t("索引未启用（设置 → 插件 → 全盘索引搜索）")
        : t("已索引 {n} 项", { n: status.entries });
  return ` · ${text}`;
}

export function SearchPanel({
  entries,
  dir,
  cmd,
  sourcePaneId,
  onReveal,
  onOpenFile,
  onCopyPath,
  onRenamed,
  onDropCopy,
  onTrashDelete,
  onError,
  onClose,
  indexPluginEnabled,
}: {
  entries: FileEntry[];
  dir: string;
  /** 外部命令（Ctrl+F / Ctrl+Shift+F）：切换 tab 并聚焦输入框 */
  cmd: { tab: "name" | "content"; tick: number } | null;
  /** 打开面板时冻结的源窗格 id：拖拽投放的 sourcePaneId（transferPaths 双方刷新用） */
  sourcePaneId: number;
  /** 在激活窗格中定位：目录进入，文件跳转所在目录并选中 */
  onReveal: (path: string, isDir: boolean) => void;
  /** 全盘索引插件是否启用：启用时「文件名」tab 默认引擎 = 全盘索引而非当前层匹配（v0.48） */
  indexPluginEnabled: boolean;
  /** 用系统关联程序打开文件（按扩展名） */
  onOpenFile: (path: string) => void;
  /** 复制路径文本（绝对 / 相对） */
  onCopyPath: (path: string) => void;
  /** 搜索结果内联重命名完成：刷新正显示该目录的窗格并定位新条目 */
  onRenamed: (oldPath: string, newPath: string) => void;
  /** 拖拽复制：target.dirPath = 目录条目落点，否则进目标窗格当前目录（Alt=移动由调用方解析） */
  onDropCopy: (
    target: { paneId: number; dirPath: string | null },
    paths: string[],
    op: "copy" | "move",
  ) => void;
  /** 拖拽删除：移入回收站（不弹确认，Ctrl+Z 可撤销；仅本地路径会调到这里） */
  onTrashDelete: (paths: string[]) => void;
  /** 重命名失败的错误提示（App 全局 notice） */
  onError: (msg: string) => void;
  /** 关闭搜索模态框（右上角 × / 遮罩点击 / Esc） */
  onClose: () => void;
}) {
  // v0.34.1 弹层栈登记（条件渲染，挂载即打开）
  useModalLayer("searchPanel", 50, true);
  const [mode, setMode] = useState("name");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const contentInputRef = useRef<HTMLInputElement>(null);
  // v0.47 全屏化（⌘↩ / Ctrl+↩ 或标题栏按钮；仅面板打开期间有意义，布局偏好持久化）
  const [full, setFull] = useState(() => loadSearchFullscreen());
  const toggleFull = useCallback(() => {
    setFull((v) => {
      saveSearchFullscreen(!v);
      return !v;
    });
  }, []);

  // 搜索结果行内重命名（本地路径）
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);

  // Esc 关闭搜索框：document 捕获阶段监听，无论焦点在哪都生效。
  // 此前挂在面板 div 的 React onKeyDown 上，依赖「焦点在面板内」的冒泡——
  // 菜单「关闭即卸载」后（v0.41.1 去掉退出动画），Esc 关掉菜单的瞬间焦点
  // 尚未恢复（radix 回焦 setTimeout 0），紧接着的 Esc 会落空（e2e S5 在 CI 必现）。
  // 捕获阶段先于一切冒泡处理运行：radix 右键/下拉菜单还在 DOM 时（此刻 radix
  // 的冒泡级处理尚未执行，DOM 判定是确定性的）让位，只关菜单一层。
  // IME 组合中的 Esc 是取消候选词，不关面板。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // ⌘↩ / Ctrl+↩ 全屏化切换：面板自身的 document 捕获监听，仅在面板为顶层弹层
      // 时生效（弹层打开期间全局 keymap 分发本就暂停，天然零冲突；重命名输入中让位）
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        if (renaming || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (!isTopModalLayer("searchPanel")) return;
        if (
          document.querySelector(
            '[data-slot="context-menu-content"],[data-slot="dropdown-menu-content"],[data-radix-popper-content-wrapper]',
          )
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        toggleFull();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "f" || e.key === "F")) {
        if (renaming || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (!isTopModalLayer("searchPanel")) return;
        const input = mode === "name" ? nameInputRef.current : contentInputRef.current;
        if (!input) return;
        e.preventDefault();
        input.focus();
        input.select();
        return;
      }
      if (e.key !== "Escape" || e.defaultPrevented || renaming) return;
      // feat/search-drag：拖拽会话中 Esc = 取消拖拽而非关面板——会话自己的 window
      // 捕获监听（见下）已 stopPropagation 先行消费，这里双保险兜底
      if (getSearchDrag()) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopModalLayer("searchPanel")) return;
      if (
        document.querySelector(
          '[data-slot="context-menu-content"],[data-slot="dropdown-menu-content"],[data-radix-popper-content-wrapper]',
        )
      )
        return;
      onClose();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [renaming, onClose, toggleFull, mode]);

  // ─── 搜索结果拖拽（feat/search-drag）───
  // 拖动会话 UI 状态：非 null = 拖动中 → 面板整体 invisible（不卸载：控制器/落点 UI
  // 存活，visibility:hidden 元素不参与 elementFromPoint 命中，下方窗格露出可投放），
  // 右上角取消区 + 右下角垃圾箱经 SearchDropZones portal 到 body。
  const [dragUI, setDragUI] = useState<{ paths: string[]; entries: FileEntry[] } | null>(null);
  const [dropHover, setDropHover] = useState<SearchDropKind | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  /** 指针链分支的取消收口（Esc/右键/失焦共用：摘 mousemove/mouseup、还原 userSelect/拖影） */
  const pointerCancelRef = useRef<(() => void) | null>(null);
  // 卸载兜底：拖拽进行中组件被卸载（父级关面板）→ 摘 window 监听、还原
  // userSelect、终结拖拽会话（对比：上方 Esc/右键守卫只覆盖面板存活期）
  useEffect(
    () => () => {
      pointerCancelRef.current?.();
      pointerCancelRef.current = null;
    },
    [],
  );
  /** 起拖后置位：吞掉松手落回源行时的合成 click（防拖完误改选中），下一宏任务复位 */
  const suppressClickRef = useRef(false);

  // 悬停通报订阅：引擎 A 分支本地 emit / App 原生·HTML5 链路 emit（OLE 拖拽期间
  // 页面收不到鼠标事件，zone 高亮只能由 App 侧解析坐标后通报）→ 驱动 zone 高亮
  useEffect(() => onSearchDragHover(setDropHover), []);

  // 收尾通报订阅：任一方 finishSearchDrag（App 拖放事件 / OLE promise 兜底 /
  // 面板鼠标链 mouseup）→ 恢复面板显示 + 删除完成时乐观移除结果行
  useEffect(
    () =>
      onSearchDragFinish((s) => {
        setDragUI(null);
        setDropHover(null);
        pointerCancelRef.current?.();
        pointerCancelRef.current = null;
        if (s.result === "deleted") {
          const gone = new Set(s.paths);
          setFdResults((rs) => rs.filter((r) => !gone.has(r.path)));
          setIdxResults((rs) => rs.filter((h) => !gone.has(h.path)));
          setCResults((rs) => rs.filter((m) => !gone.has(m.path)));
          setSelected((sel) => (sel && gone.has(sel) ? null : sel));
        }
      }),
    [],
  );

  // 拖动会话期间的场景隔离按键守卫（window 捕获，先于面板 document 捕获 Esc 处理器）：
  // Esc = 取消拖拽；右键 = 取消拖拽（页内分支——OLE 分支页面收不到键鼠事件，右键取消
  // 由原生侧 DropSource 实现；此处对 OLE 分支仅是收不到事件的静默兜底）。
  // 全局 keymap 因 searchOpen ∈ modalActive 本就暂停，无额外冲突。
  useEffect(() => {
    if (!dragUI) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      finishSearchDrag("cancelled");
      pointerCancelRef.current?.();
    };
    const onCtx = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      finishSearchDrag("cancelled");
      pointerCancelRef.current?.();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("contextmenu", onCtx, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("contextmenu", onCtx, true);
    };
  }, [dragUI]);

  /** 指针链分支（Windows 虚拟路径 / e2e 强制旗标）：窗口级 mousemove/mouseup 鼠标链，
   *  落点解析与 OLE/HTML5 链路同一套 resolveSearchDropAt；Alt=移动。 */
  const beginPointerDrag = useCallback(
    (paths: string[]) => {
      let lastOp: "copy" | "move" = "copy";
      const stop = () => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
        window.removeEventListener("blur", cancel);
        document.body.style.userSelect = "";
        if (dragGhostRef.current) dragGhostRef.current.style.opacity = "0";
        pointerCancelRef.current = null;
      };
      const finishWith = (at: ReturnType<typeof resolveSearchDropAt>) => {
        stop();
        if (at.kind === "trash") {
          finishSearchDrag("deleted");
          onTrashDelete(paths);
        } else if (at.kind === "cancel") {
          finishSearchDrag("cancelled");
        } else if (at.target) {
          // 窗格级/目录级统一交 onDropCopy（App 侧 searchTargetValid 过滤自复制：
          // 搜索结果父目录 ≠ 冻结窗格目录，同窗格投放同样是跨目录复制）
          finishSearchDrag("copied");
          onDropCopy(at.target, paths, lastOp);
        } else {
          // 空白处松手：无有效目标 = 取消
          finishSearchDrag("cancelled");
        }
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      };
      const move = (e: MouseEvent) => {
        lastOp = e.altKey ? "move" : "copy";
        const g = dragGhostRef.current;
        if (g) {
          // portal 在 body：documentElement.zoom 放大此子树，translate 前 ÷ 根 zoom
          const z = rootZoomFactor();
          g.style.transform = `translate(${(e.clientX + 10) / z}px, ${(e.clientY + 20) / z}px)`;
          g.style.opacity = "1";
        }
        const at = resolveSearchDropAt(e.clientX, e.clientY, paths);
        emitSearchDragHover(at.kind);
      };
      const up = (e: MouseEvent) => {
        if (e.button !== 0) return; // 右键松开交给 contextmenu 取消
        finishWith(resolveSearchDropAt(e.clientX, e.clientY, paths));
      };
      const cancel = () => {
        stop();
        finishSearchDrag("cancelled");
      };
      pointerCancelRef.current = cancel;
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
      window.addEventListener("blur", cancel);
      document.body.style.userSelect = "none";
    },
    [onDropCopy, onTrashDelete, sourcePaneId],
  );

  /** 结果行 dragstart 分流（对齐 FileList 三路模式）：
   *  ① Windows 本地真实路径 → 原生 OLE 拖拽（cancelOnRightButton：右键取消由原生侧实现；
   *     直接调用对齐 FileList 已验证路径——曾有 setTimeout(0) 包裹，OLE 起拖被推迟一拍）；
   *     应用内落地由 App 拖放事件收尾，promise 兜窗外松手；invoke 失败（OleInitialize/
   *     数据对象构造等命令期错误）回落页内指针链——应用内拖拽（窗格复制/垃圾箱）永不因
   *     原生层故障而失效（fix/search-drag 真机「无法拖拽」加固）。
   *  ② Windows 虚拟路径 / e2e 强制旗标 → 页内指针链（HTML5 dragover/drop 被 wry 接管不进页面）。
   *  ③ macOS / 纯浏览器 → HTML5 file:// uri-list 拖出（App HTML5 链路收口）。 */
  const startSearchDrag = useCallback(
    (e: ReactDragEvent<HTMLButtonElement>, path: string, dragEntry: FileEntry) => {
      if (e.defaultPrevented) return;
      const paths = [path];
      const dragEntries = [dragEntry];
      setSearchDrag({ paths, entries: dragEntries, finished: false });
      setDropHover(null);
      setDragUI({ paths, entries: dragEntries });
      const forcePointer = (() => {
        try {
          return sessionStorage.getItem("rdir.e2e.force-search-pointer-drag") === "1";
        } catch {
          return false;
        }
      })();
      const allLocal = paths.every((p) => !isSftpPath(p) && !isNfsPath(p) && !isHttpPath(p));
      if (canNativeDragOut() && allLocal && !forcePointer) {
        console.info("[rdir] search-drag: 原生 OLE 会话", paths.length, "项 sourcePane", sourcePaneId);
        e.preventDefault();
        setNativeDragOut({ sourcePaneId, paths, entries: dragEntries, search: true });
        dragOutFiles(paths, { cancelOnRightButton: true })
          .then((effect) => {
            // 应用内落地（复制/垃圾箱/取消区）已由 App 拖放事件先行收尾（finished=true
            // 时此处 no-op）；这里兜窗外松手：有目标接收 = 复制完成，无目标 = 取消
            console.info("[rdir] search-drag: OLE 结束 effect=", effect, "已收尾=", getSearchDrag() === null);
            finishSearchDrag(effect === 0 ? "cancelled" : "copied");
          })
          .catch((err) => {
            // 命令期失败（未到 DoDragDrop）：HTML5 拖拽已被 preventDefault 取消、面板
            // 仍处隐藏会话态——立即转入指针链接管，鼠标还按着、mousemove 照常派发，
            // 应用内拖拽（窗格复制/垃圾箱/取消区）照常可用；仅拖出到外部应用不可用
            console.warn("[rdir] search-drag: OLE 失败，回落页内指针链", err);
            setNativeDragOut(null);
            beginPointerDrag(paths);
          })
          .finally(() => setNativeDragOut(null));
        return;
      }
      if (canNativeDragOut() || forcePointer) {
        e.preventDefault();
        beginPointerDrag(paths);
        return;
      }
      e.dataTransfer?.setData("text/uri-list", fileUriList(paths));
      e.dataTransfer?.setData("text/plain", paths.join("\n"));
      e.dataTransfer?.setData("application/x-rdir-dnd", String(sourcePaneId));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "copyMove";
      setHtml5Drag({ sourcePaneId, paths, entries: dragEntries, search: true });
    },
    [beginPointerDrag, sourcePaneId],
  );

  /** 单击选中（拖拽收尾的合成 click 抑制后照常工作） */
  const rowActivate = useCallback(
    (path: string) => () => {
      if (suppressClickRef.current) return;
      setSelected(path);
    },
    [],
  );
  /** rel_path 尾段改名（当前层 results 由窗格 entries 派生，不走这里） */
  const withNewTail = (rel: string, oldName: string, newName: string) =>
    rel.endsWith(oldName) ? rel.slice(0, rel.length - oldName.length) + newName : rel;
  const commitRename = async (oldPath: string, newName: string) => {
    setRenaming(null);
    const trimmed = newName.trim();
    const oldName = oldPath.split(/[\\/]/).pop() ?? "";
    if (!trimmed || trimmed === oldName) return;
    try {
      const newPath = await renameEntry(oldPath, trimmed);
      // 乐观更新递归结果集；当前层结果由窗格 entries 派生，经 onRenamed 刷新窗格后自然更新
      setFdResults((rs) =>
        rs.map((r) =>
          r.path === oldPath ? { ...r, path: newPath, rel_path: withNewTail(r.rel_path, oldName, trimmed) } : r,
        ),
      );
      setCResults((rs) =>
        rs.map((m) =>
          m.path === oldPath ? { ...m, path: newPath, rel_path: withNewTail(m.rel_path, oldName, trimmed) } : m,
        ),
      );
      // 全盘索引结果同样乐观更新（索引本体待下次增量重扫收敛）
      setIdxResults((rs) =>
        rs.map((h) =>
          h.path === oldPath
            ? { ...h, path: newPath, name: newPath.split(/[\\/]/).pop() ?? trimmed }
            : h,
        ),
      );
      onRenamed(oldPath, newPath);
    } catch (e) {
      onError(terr(String(e)));
    }
  };
  const renamingForRow = (path: string) =>
    renaming?.path === path
      ? {
          name: renaming.name,
          onCommit: (name: string) => void commitRename(path, name),
          onCancel: () => setRenaming(null),
        }
      : null;

  // 外部命令：切换 tab + 聚焦对应输入框
  useEffect(() => {
    if (!cmd) return;
    setMode(cmd.tab);
    if (cmd.tab === "name") {
      requestAnimationFrame(() => nameInputRef.current?.focus());
    } else {
      requestAnimationFrame(() => contentInputRef.current?.focus());
    }
  }, [cmd]);

  // 文件名检索：当前层前端过滤 / fd 递归引擎 / 全盘索引引擎；灯钮 = 递归(蓝) 全盘(青) 隐藏(绿) 大小写(琥珀) 正则⇄通配(紫)
  const [fdEnabled, setFdEnabled] = useState(false);
  const [nameHidden, setNameHidden] = useState(false);
  const [nameCase, setNameCase] = useState(false);
  const [nameMode, setNameMode] = useState<"regex" | "glob">("regex");
  // 类型过滤（feat/search-filetype）：全部/文件夹/文件/图片/视频/程序；不持久化，打开即重置
  const [nameType, setNameType] = useState<SearchType>("all");
  const [fdResults, setFdResults] = useState<FindEntry[]>([]);
  const [fdLoading, setFdLoading] = useState(false);
  const [fdError, setFdError] = useState<string | null>(null);
  const fdTimer = useRef<number | null>(null);
  const fdSeq = useRef(0);

  // 全盘索引引擎（v0.45）：与 fd 灯钮互斥——两个都是「文件名递归类」检索源。
  // 默认引擎跟随插件开关（v0.48）：索引插件启用时默认全盘检索，否则维持当前层匹配
  const [idxEnabled, setIdxEnabled] = useState(indexPluginEnabled);
  /** 用户是否手动切过检索引擎灯钮：切过即用户意图，插件开关的默认值不再覆盖 */
  const engineTouchedRef = useRef(false);
  // 插件清单晚于面板挂载到达（App 挂载即拉取、面板随 Ctrl+F 打开，存在竞态窗口）：
  // useState 初值只吃挂载那一刻，未被手动切换前默认引擎持续跟随插件开关
  useEffect(() => {
    if (!engineTouchedRef.current) setIdxEnabled(indexPluginEnabled);
  }, [indexPluginEnabled]);
  const [idxResults, setIdxResults] = useState<IndexHit[]>([]);
  const [idxLoading, setIdxLoading] = useState(false);
  const [idxError, setIdxError] = useState<string | null>(null);
  const idxTimer = useRef<number | null>(null);
  const idxSeq = useRef(0);

  // 内容搜索状态；灯钮 = 递归(蓝) 隐藏(绿) 大小写(琥珀) 正则(紫)
  const [cQuery, setCQuery] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [cHidden, setCHidden] = useState(false);
  const [cRegex, setCRegex] = useState(false);
  // v0.46 vscode 风格排除（`**/node_modules/**, **/dist/**`，逗号/换行分隔），随面板持久化
  const [cExclude, setCExclude] = useState(() => loadSearchExclude());
  const excludeGlobs = useMemo(
    () => cExclude.split(/[,\n]/).map((s) => s.trim()).filter(Boolean),
    [cExclude],
  );
  useEffect(() => {
    saveSearchExclude(cExclude);
  }, [cExclude]);
  const [cResults, setCResults] = useState<SearchMatch[]>([]);
  const [cLoading, setCLoading] = useState(false);
  const [cError, setCError] = useState<string | null>(null);
  const cTimer = useRef<number | null>(null);
  const cSeq = useRef(0);
  const t = useT();

  // 递归搜索深度（fd / 内容递归共用）：null = 不限；持久化到 localStorage，面板每次打开重读
  const [maxDepth, setMaxDepth] = useState<number | null>(() => loadSearchMaxDepth());
  useEffect(() => {
    saveSearchMaxDepth(maxDepth);
  }, [maxDepth]);

  // 文件名搜索（当前层，前端过滤）——匹配语义与 fd 灯钮一致：
  // 正则/通配符整名匹配（无效正则回退字面量包含），隐藏灯控制 `.` 开头项
  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    let test: (name: string) => boolean;
    if (nameMode === "glob") {
      const re = globToRegExp(q, nameCase);
      test = (n) => re.test(n);
    } else {
      try {
        const re = new RegExp(q, nameCase ? "" : "i");
        test = (n) => re.test(n);
      } catch {
        const lq = nameCase ? q : q.toLowerCase();
        test = (n) => (nameCase ? n : n.toLowerCase()).includes(lq);
      }
    }
    return entries
      .filter((e) => (nameHidden ? true : !e.name.startsWith(".")))
      .filter((e) => matchesSearchType(e, nameType))
      .filter((e) => test(e.name))
      .sort((a, b) => Number(b.is_dir) - Number(a.is_dir))
      .slice(0, 200);
  }, [entries, query, nameHidden, nameCase, nameMode, nameType]);

  // fd 快速检索：防抖 250ms，后台线程执行
  useEffect(() => {
    if (fdTimer.current) window.clearTimeout(fdTimer.current);
    const q = query.trim();
    if (!fdEnabled || !q) {
      setFdResults([]);
      setFdLoading(false);
      setFdError(null);
      return;
    }
    setFdLoading(true);
    setFdError(null);
    const seq = ++fdSeq.current;
    fdTimer.current = window.setTimeout(async () => {
      try {
        const { isDir, exts } = searchTypeParams(nameType);
        const res = await findFiles(q, dir, nameHidden, maxDepth, nameMode === "glob", nameCase, isDir, exts);
        if (seq !== fdSeq.current) return;
        setFdResults(res);
      } catch (e) {
        if (seq !== fdSeq.current) return;
        setFdError(terr(String(e)));
        setFdResults([]);
      } finally {
        if (seq === fdSeq.current) setFdLoading(false);
      }
    }, 250);
    return () => {
      if (fdTimer.current) window.clearTimeout(fdTimer.current);
    };
  }, [query, fdEnabled, dir, nameHidden, nameMode, nameCase, maxDepth, nameType]);

  // 全盘索引检索：防抖 250ms；查询走内存倒排（亚毫秒级），忽略面板锚定目录（全盘）
  useEffect(() => {
    if (idxTimer.current) window.clearTimeout(idxTimer.current);
    const q = query.trim();
    if (!idxEnabled || !q) {
      setIdxResults([]);
      setIdxLoading(false);
      setIdxError(null);
      return;
    }
    setIdxLoading(true);
    setIdxError(null);
    const seq = ++idxSeq.current;
    idxTimer.current = window.setTimeout(async () => {
      try {
        const { isDir, exts } = searchTypeParams(nameType);
        const res = await indexSearch(q, nameCase, nameMode === "glob", nameMode === "regex", isDir, exts, nameHidden);
        if (seq !== idxSeq.current) return;
        setIdxResults(res);
      } catch (e) {
        if (seq !== idxSeq.current) return;
        setIdxError(terr(String(e)));
        setIdxResults([]);
      } finally {
        if (seq === idxSeq.current) setIdxLoading(false);
      }
    }, 250);
    return () => {
      if (idxTimer.current) window.clearTimeout(idxTimer.current);
    };
  }, [query, idxEnabled, nameCase, nameMode, nameHidden, nameType]);

  // 内容搜索：防抖 250ms，后台线程执行
  useEffect(() => {
    if (cTimer.current) window.clearTimeout(cTimer.current);
    const q = cQuery.trim();
    if (!q) {
      setCResults([]);
      setCLoading(false);
      setCError(null);
      return;
    }
    setCLoading(true);
    setCError(null);
    const seq = ++cSeq.current;
    cTimer.current = window.setTimeout(async () => {
      try {
        const res = await searchContent(q, dir, recursive, caseSensitive, cHidden, cRegex, maxDepth, excludeGlobs);
        if (seq !== cSeq.current) return;
        setCResults(res);
      } catch (e) {
        if (seq !== cSeq.current) return;
        setCError(terr(String(e)));
        setCResults([]);
      } finally {
        if (seq === cSeq.current) setCLoading(false);
      }
    }, 250);
    return () => {
      if (cTimer.current) window.clearTimeout(cTimer.current);
    };
  }, [cQuery, dir, recursive, caseSensitive, cHidden, cRegex, maxDepth, excludeGlobs]);

  return (
    <>
      {/* 拖动会话专属 UI（feat/search-drag）：右上角取消区 + 右下角垃圾箱 + 指针链拖影，
          portal 到 body 悬浮于一切之上；面板隐藏期间这是唯一的会话界面 */}
      {dragUI && (
        <SearchDropZones
          paths={dragUI.paths}
          hover={dropHover}
          ghostRef={dragGhostRef}
          ghostPaths={dragUI.paths}
          ghostEntries={dragUI.entries}
          ghostHint={
            dropHover === "trash" ? t("松开删除") : dropHover === "cancel" ? t("松开取消") : null
          }
        />
      )}
      {/* v0.29.0 模态框化：原右侧 256px 停靠栏在递归检索时 rel_path 截断严重，
      改为居中浮层（640×70vh），点遮罩或 Esc 关闭；内容结构不变。
      v0.34.1 弹层栈登记：更高层弹层打开时 Esc 让位。
      feat/search-drag：拖动会话中面板整体 invisible（不卸载）——visibility:hidden
      不参与 elementFromPoint 命中、pointer-events 一并失效，下方窗格露出可投放；
      收尾（复制/删除/取消）一律恢复显示 */}
      <div
        className={cn(
          "fixed inset-0 z-50 flex items-center justify-center bg-black/40",
          dragUI && "invisible",
        )}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
    <div
      className={
        full
          ? "flex h-[94vh] w-[94vw] flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
          : "flex h-[70vh] max-h-[620px] w-[760px] max-w-[94vw] flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
      }
    >
      {/* 标题 + 关闭（冻结的搜索目标目录随面板展示） */}
      <div className="flex shrink-0 items-center gap-1.5 border-b px-3 py-2">
        <FileSearch className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-xs font-medium">{t("搜索")}</span>
        <span
          className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground/70"
          title={dir}
        >
          {dir}
        </span>
        <button
          type="button"
          onClick={toggleFull}
          title={t("切换全屏（{key}）", { key: isMac ? "⌘↩" : "Ctrl+↩" })}
          aria-pressed={full}
          className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {full ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={onClose}
          title={t("关闭搜索面板")}
          className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <Tabs value={mode} onValueChange={setMode} className="flex min-h-0 flex-1 flex-col">
        <div className="p-2 pb-0">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="name" className="text-xs">{t("文件名")}</TabsTrigger>
            <TabsTrigger value="content" className="text-xs">{t("内容")}</TabsTrigger>
          </TabsList>
        </div>

        <div className="space-y-1.5 p-2">
          {mode === "name" ? (
            <>
              <SearchField
                icon={<Search className="h-4 w-4 shrink-0 text-muted-foreground" />}
                onClear={query ? () => setQuery("") : undefined}
                input={
                  <input
                    ref={nameInputRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={
                      idxEnabled
                        ? nameMode === "glob"
                          ? t("全盘索引检索（通配符整名，如 *.rs）…")
                          : t("全盘索引检索（输入文件名片段，瞬时返回）…")
                        : fdEnabled
                          ? nameMode === "glob"
                            ? t("检索文件（fd 通配符，如 *.rs）…")
                            : t("检索文件（fd 正则）…")
                          : t("搜索当前层文件名…")
                    }
                    className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
                    autoFocus
                  />
                }
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <ToggleChip
                  on={fdEnabled}
                  color="blue"
                  icon={<FolderTree className="h-3 w-3" />}
                  label={t("递归")}
                  title={t("递归搜索子目录（fd 引擎，尊重 .gitignore）")}
                  onClick={() => {
                    engineTouchedRef.current = true;
                    const next = !fdEnabled;
                    setFdEnabled(next);
                    if (next) setIdxEnabled(false);
                  }}
                />
                <ToggleChip
                  on={idxEnabled}
                  color="teal"
                  icon={<Server className="h-3 w-3" />}
                  label={t("全盘")}
                  title={t("全盘索引检索（Everything 级瞬时返回；需在 设置 → 插件 开启，索引范围可在 设置 → 全盘索引 配置）")}
                  onClick={() => {
                    engineTouchedRef.current = true;
                    const next = !idxEnabled;
                    setIdxEnabled(next);
                    if (next) setFdEnabled(false);
                  }}
                />
                <ToggleChip
                  on={nameHidden}
                  color="green"
                  icon={<EyeOff className="h-3 w-3" />}
                  label={t("隐藏")}
                  title={t("包含隐藏文件 / 目录（. 开头）")}
                  onClick={() => setNameHidden((v) => !v)}
                />
                <ToggleChip
                  on={nameCase}
                  color="amber"
                  label="Aa"
                  title={t("区分大小写")}
                  onClick={() => setNameCase((v) => !v)}
                />
                <button
                  type="button"
                  onClick={() => setNameMode((m) => (m === "regex" ? "glob" : "regex"))}
                  title={
                    nameMode === "regex"
                      ? t("当前：正则匹配，点击切换为通配符（如 *.rs）")
                      : t("当前：通配符匹配，点击切换为正则")
                  }
                  aria-label={t("匹配模式：{mode}", { mode: nameMode === "regex" ? t("正则") : t("通配符") })}
                  className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-purple-500/50 bg-purple-500/10 px-2 text-[11px] font-medium text-purple-600 transition-colors hover:bg-purple-500/20 dark:text-purple-400"
                >
                  {nameMode === "regex" ? t(".* 正则") : t("✱ 通配")}
                </button>
                <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
                <TypeSelect value={nameType} onChange={setNameType} />
                {fdEnabled && <DepthSelect value={maxDepth} onChange={setMaxDepth} />}
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {[
                  fdEnabled ? t("fd 递归中") : idxEnabled ? t("全盘索引中") : t("当前层匹配"),
                  nameMode === "glob" ? t("通配符") : t("正则"),
                  nameHidden ? t("含隐藏") : t("跳过隐藏"),
                  nameCase ? t("区分大小写") : t("不区分大小写"),
                  ...(nameType !== "all" ? [t("类型：{t}", { t: searchTypeLabel(nameType, t) })] : []),
                  fdEnabled ? t("尊重 .gitignore") : idxEnabled ? t("范围：全部索引卷") : t("共 {n} 项", { n: entries.length }),
                  ...(fdEnabled
                    ? [maxDepth == null ? t("深度不限") : t("深度：{n} 层", { n: maxDepth })]
                    : []),

                ].join(" · ")}
                {idxEnabled && <IndexStatusLine />}
              </p>
            </>
          ) : (
            <>
              <SearchField
                icon={<Search className="h-4 w-4 shrink-0 text-muted-foreground" />}
                onClear={cQuery ? () => setCQuery("") : undefined}
                input={
                  <input
                    ref={contentInputRef}
                    value={cQuery}
                    onChange={(e) => setCQuery(e.target.value)}
                    placeholder={cRegex ? t("搜索文件内容（正则）…") : t("搜索文件内容…")}
                    className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
                    autoFocus
                  />
                }
              />
              {/* v0.46 排除的文件（vscode 风格 glob，逗号/换行分隔；目录命中整棵剪枝） */}
              <div className="flex h-8 items-center gap-2 rounded-lg border border-dashed border-input px-2.5 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30">
                <FileX className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
                <span className="shrink-0 text-[11px] text-muted-foreground/80">{t("排除的文件")}</span>
                <input
                  value={cExclude}
                  onChange={(e) => setCExclude(e.target.value)}
                  placeholder={t("如 **/node_modules/**, **/dist/**")}
                  aria-label={t("排除的文件")}
                  className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground/50"
                />
                {cExclude && (
                  <button
                    type="button"
                    onClick={() => setCExclude("")}
                    title={t("清空")}
                    aria-label={t("清空")}
                    className="shrink-0 rounded p-0.5 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <ToggleChip
                  on={recursive}
                  color="blue"
                  icon={<FolderTree className="h-3 w-3" />}
                  label={t("递归")}
                  title={t("递归搜索子目录内容")}
                  onClick={() => setRecursive((v) => !v)}
                />
                <ToggleChip
                  on={cHidden}
                  color="green"
                  icon={<EyeOff className="h-3 w-3" />}
                  label={t("隐藏")}
                  title={t("包含隐藏文件 / 目录（. 开头）")}
                  onClick={() => setCHidden((v) => !v)}
                />
                <ToggleChip
                  on={caseSensitive}
                  color="amber"
                  label="Aa"
                  title={t("区分大小写")}
                  onClick={() => setCaseSensitive((v) => !v)}
                />
                <ToggleChip
                  on={cRegex}
                  color="purple"
                  icon={<Regex className="h-3 w-3" />}
                  label={t("正则")}
                  title={t("查询词按正则解析（默认字面量匹配）")}
                  onClick={() => setCRegex((v) => !v)}
                />
                {recursive && <DepthSelect value={maxDepth} onChange={setMaxDepth} />}
              </div>
            </>
          )}
        </div>

        <TabsContent value="name" className="mt-0 min-h-0 flex-1">
          <ScrollArea className="h-full select-none">
            {idxEnabled ? (
              idxLoading ? (
                <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span className="text-xs">{t("检索中…（全盘索引）")}</span>
                </div>
              ) : idxError ? (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-xs text-destructive">
                  <SearchX className="h-6 w-6" />
                  <span className="break-all">{idxError}</span>
                </div>
              ) : idxResults.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                  {query.trim() ? <SearchX className="h-6 w-6" /> : <FolderSearch className="h-6 w-6" />}
                  <span className="text-xs">
                    {query.trim() ? t("无匹配结果") : t("输入关键词全盘检索")}
                  </span>
                </div>
              ) : (
                <div className="pb-6">
                  {idxResults.map((h) => {
                    // 索引命中自带 size/mtime 真值（优于 fd 结果的占位 0/null）
                    const fe: FileEntry = {
                      name: h.name,
                      path: h.path,
                      is_dir: h.is_dir,
                      is_symlink: false,
                      size: h.size,
                      modified: h.mtime > 0 ? h.mtime : null,
                      created: null,
                      permissions: "",
                      extension: extensionOf(h.path),
                    };
                    return (
                      <ResultRow
                        key={h.path}
                        path={h.path}
                        relPath={h.path}
                        isDir={h.is_dir}
                        selected={selected === h.path}
                        entry={fe}
                        onActivate={rowActivate(h.path)}
                        onReveal={onReveal}
                        onOpenFile={onOpenFile}
                        onCopyPath={onCopyPath}
                        onRename={(p, name) => setRenaming({ path: p, name })}
                        onStartDrag={startSearchDrag}
                        renaming={renamingForRow(h.path)}
                      >
                        <span className="block w-full px-2.5 py-1">
                          <span className="flex items-center gap-1.5 text-xs">
                            <NativeFileIcon entry={fe} size={13} className="shrink-0" />
                            <span className="truncate font-medium">
                              <Highlight text={h.name} query={query.trim()} />
                            </span>
                          </span>
                          {/* 所在目录（暗色小字）：全盘路径动辄上百字符，文件名才是主语 */}
                          {dirOf(h.path) && (
                            <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground/70">
                              {dirOf(h.path)}
                            </span>
                          )}
                        </span>
                      </ResultRow>
                    );
                  })}
                  {idxResults.length >= 500 && (
                    <div className="flex items-center justify-center gap-1 px-2 py-2 text-[11px] text-muted-foreground">
                      <Zap className="h-3 w-3" /> {t("已显示前 500 条")}
                    </div>
                  )}
                </div>
              )
            ) : fdEnabled ? (
              fdLoading ? (
                <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span className="text-xs">{t("检索中…（fd 引擎）")}</span>
                </div>
              ) : fdError ? (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-xs text-destructive">
                  <SearchX className="h-6 w-6" />
                  <span className="break-all">{fdError}</span>
                </div>
              ) : fdResults.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                  {query.trim() ? (
                    <SearchX className="h-6 w-6" />
                  ) : (
                    <FolderSearch className="h-6 w-6" />
                  )}
                  <span className="text-xs">
                    {query.trim() ? t("无匹配结果") : t("输入关键词递归检索")}
                  </span>
                </div>
              ) : (
                <div className="pb-6">
                  {fdResults.map((e) => {
                    const fe: FileEntry = {
                      name: e.rel_path.split(/[\\/]/).pop() ?? e.rel_path,
                      path: e.path,
                      is_dir: e.is_dir,
                      is_symlink: false,
                      size: 0,
                      modified: null,
                      created: null,
                      permissions: "",
                      extension: extensionOf(e.path),
                    };
                    return (
                      <ResultRow
                        key={e.path}
                        path={e.path}
                        relPath={e.rel_path}
                        isDir={e.is_dir}
                        selected={selected === e.path}
                        entry={fe}
                        onActivate={rowActivate(e.path)}
                        onReveal={onReveal}
                        onOpenFile={onOpenFile}
                        onCopyPath={onCopyPath}
                        onRename={(p, name) => setRenaming({ path: p, name })}
                        onStartDrag={startSearchDrag}
                        renaming={renamingForRow(e.path)}
                      >
                        <span className="block w-full px-2.5 py-1">
                          <span className="flex items-center gap-1.5 text-xs">
                            <NativeFileIcon entry={fe} size={13} className="shrink-0" />
                            <span className="truncate font-medium">
                              <Highlight text={fe.name} query={query.trim()} />
                            </span>
                          </span>
                          {(() => {
                            const dir = e.rel_path.slice(0, e.rel_path.length - fe.name.length);
                            return dir ? (
                              <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground/70">
                                {dir}
                              </span>
                            ) : null;
                          })()}
                        </span>
                      </ResultRow>
                    );
                  })}
                  {fdResults.length >= 500 && (
                    <div className="flex items-center justify-center gap-1 px-2 py-2 text-[11px] text-muted-foreground">
                      <Zap className="h-3 w-3" /> {t("已显示前 500 条")}
                    </div>
                  )}
                </div>
              )
            ) : results.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                {query ? <SearchX className="h-6 w-6" /> : <FolderSearch className="h-6 w-6" />}
                <span className="text-xs">{query ? t("无匹配结果") : t("输入关键词开始搜索")}</span>
              </div>
            ) : (
              <div className="pb-6">
                {results.map((e) => (
                  <ResultRow
                    key={e.path}
                    path={e.path}
                    relPath={e.name}
                    isDir={e.is_dir}
                    selected={selected === e.path}
                    entry={e}
                    onActivate={rowActivate(e.path)}
                    onReveal={onReveal}
                    onOpenFile={onOpenFile}
                    onCopyPath={onCopyPath}
                    onRename={(p, name) => setRenaming({ path: p, name })}
                    onStartDrag={startSearchDrag}
                    renaming={renamingForRow(e.path)}
                  >
                    <span className="flex w-full items-center gap-2 px-2.5 py-1.5 text-xs">
                      <NativeFileIcon entry={e} size={14} className="shrink-0" />
                      <span className="truncate">{e.name}</span>
                    </span>
                  </ResultRow>
                ))}
              </div>
            )}
          </ScrollArea>
        </TabsContent>

        <TabsContent value="content" className="mt-0 min-h-0 flex-1">
          <ScrollArea className="h-full select-none">
            {cLoading ? (
              <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                <span className="text-xs">
                  {t("搜索中…")}{recursive ? t("（递归）") : t("（当前层）")}
                </span>
              </div>
            ) : cError ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-xs text-destructive">
                <SearchX className="h-6 w-6" />
                <span className="break-all">{cError}</span>
              </div>
            ) : cResults.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-muted-foreground">
                {cQuery.trim() ? (
                  <>
                    <SearchX className="h-6 w-6" />
                    <span className="text-xs">{t("无匹配结果")}</span>
                  </>
                ) : (
                  <>
                    <FileSearch className="h-6 w-6" />
                    <span className="text-xs">
                      {t("输入关键词搜索文件内容")}
                      <br />
                      {t("默认仅当前层，点亮「递归」深入子目录")}
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div className="pb-6">
                {cResults.map((m) => {
                  const fe: FileEntry = {
                    name: m.rel_path.split(/[\\/]/).pop() ?? m.rel_path,
                    path: m.path,
                    is_dir: false,
                    is_symlink: false,
                    size: 0,
                    modified: null,
                    created: null,
                    permissions: "",
                    extension: extensionOf(m.path),
                  };
                  return (
                    <ResultRow
                      key={`${m.path}:${m.line_number}`}
                      path={m.path}
                      relPath={m.rel_path}
                      isDir={false}
                      selected={selected === m.path}
                      entry={fe}
                      onActivate={rowActivate(m.path)}
                      onReveal={onReveal}
                      onOpenFile={onOpenFile}
                      onCopyPath={onCopyPath}
                      onRename={(p, name) => setRenaming({ path: p, name })}
                      onStartDrag={startSearchDrag}
                      renaming={renamingForRow(m.path)}
                    >
                      <span className="block w-full px-2.5 py-1.5">
                        <span className="flex items-center gap-1.5 text-xs">
                          <NativeFileIcon entry={fe} size={13} className="shrink-0" />
                          <span className="truncate font-medium">{m.rel_path}</span>
                          <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                            L{m.line_number}
                          </span>
                        </span>
                        <span className="mt-0.5 line-clamp-2 block whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
                          <Highlight text={m.line} query={cQuery.trim()} />
                        </span>
                      </span>
                    </ResultRow>
                  );
                })}
                {cResults.length >= 300 && (
                  <div className="flex items-center justify-center gap-1 px-2 py-2 text-[11px] text-muted-foreground">
                    <Zap className="h-3 w-3" /> {t("已显示前 300 条，请缩小关键词范围")}
                  </div>
                )}
              </div>
            )}
          </ScrollArea>
        </TabsContent>
      </Tabs>
    </div>
    </div>
    </>
  );
}
