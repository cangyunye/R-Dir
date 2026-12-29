import {
  ChevronsLeft,
  ChevronsRight,
  ChevronRight,
  Copy,
  Download,
  Film,
  Folder,
  FolderHeart,
  FolderOpen,
  HardDrive,
  Home,
  Image,
  Info,
  MonitorSmartphone,
  Music,
  Pencil,
  Plug,
  Plus,
  Server,
  SquarePlus,
  Star,
  Tag,
  TerminalSquare,
  Trash2,
  Unplug,
  Upload,
  User,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { formatSize } from "@/lib/format";
import { hasScheme } from "@/lib/cmdline";
import { canPointerDnd } from "@/lib/native-drag";
import type { QuickAccessItem, SftpServerView, VolumeInfo } from "@/lib/types";
import type { ShellItem } from "@/lib/openerApi";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { MenuGroup } from "@/components/MenuGroup";
import {
  MAX_TAGS,
  TAG_COLOR_PALETTE,
  makeTagId,
  tagLabel,
  entryDisplayName,
  loadSidebarGroupsCollapsed,
  saveSidebarGroupsCollapsed,
  type EntryAliases,
  type TagDef,
  type TagNames,
} from "@/lib/persist";
import { useT } from "@/lib/LanguageProvider";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const QUICK_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  home: Home,
  desktop: User,
  documents: Folder,
  downloads: Download,
  pictures: Image,
  music: Music,
  movies: Film,
};

// { id, label } 数组声明（label: 字面量可被 LITERAL_PROP_FILES 提取），还原查找表；
// 内置项显示名经 t() 翻译，自定义项回落路径（数据）
const QUICK_LABELS = Object.fromEntries(
  (
    [
      { id: "home", label: "主目录" },
      { id: "desktop", label: "桌面" },
      { id: "documents", label: "文档" },
      { id: "downloads", label: "下载" },
      { id: "pictures", label: "图片" },
      { id: "music", label: "音乐" },
      { id: "movies", label: "影片" },
    ] as { id: string; label: string }[]
  ).map((s) => [s.id, s.label]),
);

/** v0.31 侧边栏服务器拖拽换组的 DnD 标记类型（与文件拖拽/窗格交换分流互不干扰） */
const SERVER_DND_TYPE = "application/x-rdir-server-id";

/** 占用百分比（0–100 钳位）。总量无效（null/0）由调用方判空。 */
function usagePct(used: number, total: number): number {
  return Math.min(100, Math.max(0, (used / total) * 100));
}

/** 百分比展示：≥10 取整（44%），不足 10 保留一位小数（3.5%） */
function formatPct(pct: number): string {
  return pct >= 10 ? String(Math.round(pct)) : pct.toFixed(1);
}

/** 卷用量分档：<70% 绿（充裕）/ ≥70% 黄（偏高）/ ≥90% 红（告急），与主流文件管理器一致。
    bar = 用量条填充：左浅右深渐变（400 → 600，跨两档，趋势一眼可辨）；
    text = 百分比文字色（代码库惯例 600 / dark:500） */
function usageTier(pct: number): { bar: string; text: string } {
  if (pct >= 90)
    return { bar: "bg-linear-to-r from-red-400 to-red-600", text: "text-red-600 dark:text-red-500" };
  if (pct >= 70)
    return {
      bar: "bg-linear-to-r from-amber-400 to-amber-600",
      text: "text-amber-600 dark:text-amber-500",
    };
  return {
    bar: "bg-linear-to-r from-emerald-400 to-emerald-600",
    text: "text-emerald-600 dark:text-emerald-500",
  };
}

/** v0.50.2 卷用量条：细横向彩条 + 悬停 tooltip（已用 / 总量 / 百分比）。
    25/50/75/100 处叠 1px 标尺刻度线（无数字）：浅色主题白线 / 深色主题黑线，
    低透明度弱化不抢眼；叠在填充之上，读数不用对齐条端。
    数据源 VolumeInfo.used_bytes/total_bytes，网络卷或查询失败不渲染。 */
const USAGE_TICKS = [25, 50, 75, 100];

function VolumeUsageBar({ used, total }: { used: number; total: number }) {
  const t = useT();
  const pct = usagePct(used, total);
  return (
    <span
      className="relative mt-0.5 block h-1 w-full overflow-hidden rounded-full bg-muted"
      title={t("已用 {used} / {total}（{pct}%）", {
        used: formatSize(used),
        total: formatSize(total),
        pct: formatPct(pct),
      })}
    >
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
          usageTier(pct).bar,
        )}
        style={{ width: `${pct}%` }}
      />
      {USAGE_TICKS.map((p) => (
        <span
          key={p}
          data-vol-tick=""
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-px bg-white/40 dark:bg-black/40"
          style={{ left: p === 100 ? "calc(100% - 1px)" : `${p}%` }}
        />
      ))}
    </span>
  );
}

function isActive(current: string, target: string): boolean {
  if (current === target) return true;
  // macOS 根目录 "/" 前缀匹配所有路径，特殊处理
  if (target === "/") return false;
  return current.startsWith(target + "/") || current.startsWith(target + "\\");
}

/** 服务器按分组聚合（保持原始顺序，空分组名 → "默认"） */
function groupServers(servers: SftpServerView[]): [string, SftpServerView[]][] {
  const order: string[] = [];
  const map = new Map<string, SftpServerView[]>();
  for (const sv of servers) {
    const g = sv.group || "默认";
    if (!map.has(g)) {
      map.set(g, []);
      order.push(g);
    }
    map.get(g)!.push(sv);
  }
  return order.map((g) => [g, map.get(g)!]);
}

export function Sidebar({
  quickAccess,
  volumes,
  currentPath,
  onNavigate,
  onMiddleOpen,
  customQuick,
  onRemoveQuick,
  entryAliases,
  onRenameQuick,
  tagCounts,
  tags,
  tagNames,
  onRenameTag,
  onAddTag,
  onTagsFullHint,
  activeTagId,
  onSelectTag,
  tagDropTargetId,
  sftpServers,
  onSftpOpen,
  onSftpDisconnect,
  onSftpEdit,
  onSftpRemove,
  onSftpAdd,
  onSftpExport,
  onSftpImport,
  onSftpClearTemp,
  onSftpSetGroup,
  shells,
  pluginTerminal = true,
  onOpenTerminal,
  onPropertiesDir,
  onCopyPath,
  collapsed = false,
  onToggleCollapsed,
  collapseShortcut = "",
  onCollapsedServerHint,
  remoteTempPath,
  onOpenRemoteTemp,
}: {
  quickAccess: QuickAccessItem[];
  volumes: VolumeInfo[];
  currentPath: string;
  onNavigate: (path: string) => void;
  /** 鼠标中键点击项：在新建标签页中打开该路径 */
  onMiddleOpen: (path: string) => void;
  /** 用户自定义快捷访问（右键文件 → 添加到快速访问） */
  customQuick: string[];
  onRemoveQuick: (path: string) => void;
  /** v0.31.1 条目显示别名（标签视图里为只读后端条目改的名，这里同步显示）+ 快捷访问重命名显示名 */
  entryAliases?: EntryAliases;
  onRenameQuick?: (path: string, label: string) => void;
  /** 每个标签下的文件数量 */
  tagCounts: Record<string, number>;
  /** 全量标签 = 预设 + 用户自定义（v0.28.0 起支持新增） */
  tags: TagDef[];
  tagNames: TagNames;
  onRenameTag: (tagId: string, label: string) => void;
  /** 新增自定义标签（App 侧校验上限并提醒；返回 false = 已达上限，对话框保持打开） */
  onAddTag: (def: TagDef) => boolean;
  /** 悬停「+」时已达上限：App 弹提醒 */
  onTagsFullHint: () => void;
  activeTagId: string | null;
  onSelectTag: (tagId: string) => void;
  /** 拖拽悬停中的标签 id（App 全局拖拽落点状态驱动；null/undefined = 无） */
  tagDropTargetId?: string | null;
  /** SFTP 远程服务器（v0.2） */
  sftpServers: SftpServerView[];
  onSftpOpen: (sv: SftpServerView) => void;
  onSftpDisconnect: (id: string) => void;
  onSftpEdit: (sv: SftpServerView) => void;
  onSftpRemove: (sv: SftpServerView) => void;
  /** v0.29.0 悬停分组名的「+」：新增 SFTP 服务器（弹连接对话框） */
  onSftpAdd: () => void;
  /** v0.31 分组名右键：导出/导入服务器清单、清理远程打开临时文件 */
  onSftpExport?: () => void;
  onSftpImport?: () => void;
  onSftpClearTemp?: () => void;
  /** v0.31 服务器分组整理：拖拽换组 / 分组整体重命名（ids 置为新组名；"" = 默认组） */
  onSftpSetGroup?: (ids: string[], group: string) => void;
  /** v0.25.1 侧边栏右键菜单：在此路径打开终端（可选，缺省不展示终端组） */
  shells?: ShellItem[];
  pluginTerminal?: boolean;
  onOpenTerminal?: (shellId: string, path: string) => void;
  onPropertiesDir?: (dir: string) => void;
  onCopyPath?: (path: string) => void;
  /** v0.44.0 收起为仅图标的窄栏：文字隐藏（悬停 title 识别），远程服务器只显示图标且不可操作 */
  collapsed?: boolean;
  /** 栏底收放按钮（缺省不渲染） */
  onToggleCollapsed?: () => void;
  /** toggleSidebar 当前键位显示文案（按钮/提示的 title 用，如 Ctrl+E） */
  collapseShortcut?: string;
  /** 收缩态点击远程服务器：App 弹「展开后查看」提示 */
  onCollapsedServerHint?: () => void;
  /** v0.44.0 生效的远程临时目录路径（null = 后端不可用，不渲染入口） */
  remoteTempPath?: string | null;
  /** 打开远程临时目录（App 先确保目录存在再导航） */
  onOpenRemoteTemp?: (path: string) => void;
}) {
  const copyPath = onCopyPath ?? ((p: string) => navigator.clipboard?.writeText(p).catch(() => {}));
  const t = useT();
  // 右键菜单里「在此打开终端」折叠组的展开状态（同一时刻只有一个菜单打开）
  const [expandedMenu, setExpandedMenu] = useState<string | null>(null);
  // 标签重命名（v0.6.4 右键侧边栏标签）
  const [renameTagOpen, setRenameTagOpen] = useState(false);
  const [renameTagId, setRenameTagId] = useState<string>("red");
  const [renameTagInput, setRenameTagInput] = useState("");
  // v0.28.0 重命名对话框输入框要稳拿焦点：radix 打开时的焦点管理会把焦点给色块按钮，
  // 裸 autoFocus 输了竞争——打字毫无反应（表现为「重命名失效」）。
  const renameInputRef = useRef<HTMLInputElement>(null);
  // 新增标签对话框（v0.28.0 悬停「+」）
  const [addTagOpen, setAddTagOpen] = useState(false);
  const [addTagName, setAddTagName] = useState("");
  const [addTagColor, setAddTagColor] = useState(TAG_COLOR_PALETTE[0]);
  const addTagInputRef = useRef<HTMLInputElement>(null);
  const openAddTag = () => {
    if (tags.length >= MAX_TAGS) {
      onTagsFullHint();
      return;
    }
    // 默认取一个未被占用的色
    const used = new Set(tags.map((tag) => tag.color));
    setAddTagColor(TAG_COLOR_PALETTE.find((c) => !used.has(c)) ?? TAG_COLOR_PALETTE[0]);
    setAddTagName("");
    setAddTagOpen(true);
  };
  const submitAddTag = () => {
    const label = addTagName.trim();
    if (!label) return;
    const ok = onAddTag({ id: makeTagId(), label, color: addTagColor });
    if (ok) setAddTagOpen(false);
  };
  const openRenameTag = (id: string) => {
    const def = tags.find((tag) => tag.id === id) ?? tags[0];
    setRenameTagId(id);
    setRenameTagInput(tagLabel(def, tagNames));
    setRenameTagOpen(true);
  };
  const submitRenameTag = () => {
    const label = renameTagInput.trim();
    if (!label) return;
    onRenameTag(renameTagId, label);
    setRenameTagOpen(false);
  };
  // v0.31.1 快捷访问条目「重命名显示名」：只改侧栏显示的别名，不动本体（远程/只读条目也能改）
  const [renameQuickOpen, setRenameQuickOpen] = useState(false);
  const [renameQuickPath, setRenameQuickPath] = useState("");
  const [renameQuickInput, setRenameQuickInput] = useState("");
  const renameQuickInputRef = useRef<HTMLInputElement>(null);
  const openRenameQuick = (path: string) => {
    setRenameQuickPath(path);
    setRenameQuickInput(entryDisplayName(path, entryAliases ?? {}));
    setRenameQuickOpen(true);
  };
  const submitRenameQuick = () => {
    const label = renameQuickInput.trim();
    if (!label) return;
    onRenameQuick?.(renameQuickPath, label);
    setRenameQuickOpen(false);
  };
  // v0.31 服务器分组整理：分组名右键重命名（组内服务器整体换组）+ 拖拽换组悬停高亮
  const [renameGroupOpen, setRenameGroupOpen] = useState(false);
  const [renameGroupOld, setRenameGroupOld] = useState("");
  const [renameGroupInput, setRenameGroupInput] = useState("");
  const renameGroupInputRef = useRef<HTMLInputElement>(null);
  const [dragOverGroup, setDragOverGroup] = useState<string | null>(null);
  // v0.53 分组收缩：点分组头折叠/展开（键 = 分组显示名，空名组统一记「默认」），跨重启保留
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(() => loadSidebarGroupsCollapsed());
  const toggleGroupCollapsed = (group: string) => {
    setCollapsedGroups((cur) => {
      const next = cur.includes(group) ? cur.filter((g) => g !== group) : [...cur, group];
      saveSidebarGroupsCollapsed(next);
      return next;
    });
  };
  /** v0.34 Windows 原生拖放接管（tauri.windows.conf.json dragDropEnabled:true）后 wry 接管
   *  WebView2 的 OLE 拖放，HTML5 dragover/drop 不再进页面 —— 服务器拖拽换组（v0.31，全应用
   *  最后一条纯 HTML5 内部拖拽链）在 Windows 自 v0.34.0 起静默失效：dragstart 能触发，
   *  分组头永远收不到 dragover/drop，松手落进 Tauri 原生 drop 且 paths 为空被 no-op。
   *  修复照抄 SplitView 窗格头方案：指针事件驱动，在源行 / 命中的分组头上合成同一套
   *  DragEvent（dragstart → dragover/dragleave → drop → dragend），既有 HTML5 处理器零改动；
   *  仅在指针链可用（真实 Windows 应用 / e2e 旗标）时启用，macOS / 浏览器照走真 HTML5 拖拽。 */
  const serverPtr = useRef<{
    el: HTMLButtonElement;
    pointerId: number;
    x: number;
    y: number;
    active: boolean;
    dt: DataTransfer;
    hover: string | null;
    cleanup: () => void;
  } | null>(null);
  /** 合成 dragstart 派发期间置位：行 onDragStart 据此放行（真 HTML5 拖拽才拦） */
  const synthRef = useRef(false);
  /** 起拖后置位：吞掉指针捕获把松手落点收回源行导致的 click，防拖完误触「连接」 */
  const suppressClickRef = useRef(false);
  const dragEv = (type: string, dt: DataTransfer, x?: number, y?: number) =>
    new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y });
  /** 收尾一次指针链会话（drop / 取消共用）：清会话、摘监听、还原源行透明度与光标；
   *  传 pointerId 时顺带释放指针捕获 */
  const clearServerPtr = (releasePointerId?: number) => {
    const s = serverPtr.current;
    if (!s) return;
    serverPtr.current = null;
    s.cleanup();
    s.el.style.opacity = "";
    document.body.classList.remove("rdir-server-dnd-active");
    if (releasePointerId !== undefined) {
      try {
        s.el.releasePointerCapture(releasePointerId);
      } catch {
        /* 指针可能已释放 */
      }
    }
    return s;
  };
  /** Esc / 失焦取消：不派发 drop，起拖过才补 dragend（行 onDragEnd 清组头高亮） */
  const cancelServerPtr = () => {
    const s = clearServerPtr();
    if (s?.active) s.el.dispatchEvent(dragEv("dragend", s.dt));
  };
  const serverPtrHandlers = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!canPointerDnd() || e.button !== 0) return;
      // 此时不捕获指针：捕获会把 click 目标改成源行，普通点击（连接）失效；
      // 超过拖动阈值真正开始拖拽时再捕获（对齐 SplitView 窗格头）
      serverPtr.current = {
        el: e.currentTarget,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        active: false,
        dt: new DataTransfer(),
        hover: null,
        cleanup: () => {},
      };
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      const s = serverPtr.current;
      if (!s || s.el !== e.currentTarget) return;
      if (!s.active) {
        if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return;
        s.active = true;
        s.pointerId = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* 指针可能已离开 */
        }
        // 起拖视觉：源行半透明（对齐窗格交换的 opacity-60）+ 全局 grabbing 光标；
        // 顺带补上窗格交换范本缺的两档保险：Esc 可取消、失焦不残留
        s.el.style.opacity = "0.6";
        document.body.classList.add("rdir-server-dnd-active");
        const esc = (ev: KeyboardEvent) => {
          if (ev.key === "Escape") cancelServerPtr();
        };
        window.addEventListener("keydown", esc);
        window.addEventListener("blur", cancelServerPtr);
        s.cleanup = () => {
          window.removeEventListener("keydown", esc);
          window.removeEventListener("blur", cancelServerPtr);
        };
        synthRef.current = true;
        try {
          s.el.dispatchEvent(dragEv("dragstart", s.dt));
        } finally {
          synthRef.current = false;
        }
      }
      // 落点命中分组头（视口 CSS 像素空间，elementFromPoint 不受滚动容器影响）；
      // 组头变化时补发 dragleave / dragover，让既有 React 处理器接管悬停高亮
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-server-group]");
      const g = hit?.getAttribute("data-server-group") ?? null;
      if (g !== s.hover) {
        if (s.hover) {
          document
            .querySelector(`[data-server-group="${CSS.escape(s.hover)}"]`)
            ?.dispatchEvent(dragEv("dragleave", s.dt, e.clientX, e.clientY));
        }
        hit?.dispatchEvent(dragEv("dragover", s.dt, e.clientX, e.clientY));
        s.hover = g;
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      const s = serverPtr.current;
      if (!s || s.el !== e.currentTarget) return;
      clearServerPtr(e.pointerId);
      if (!s.active) return;
      // 指针捕获把松手落点收回源行，紧随的 click 会误触「连接」——吞掉（下一宏任务复位）
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-server-group]");
      hit?.dispatchEvent(dragEv("drop", s.dt, e.clientX, e.clientY));
      s.el.dispatchEvent(dragEv("dragend", s.dt));
    },
    onPointerCancel: () => {
      // 对齐 SplitView：不派发 drop，只派发 dragend 收尾
      cancelServerPtr();
    },
  };
  const openRenameGroup = (group: string) => {
    setRenameGroupOld(group);
    // 预填显示名（数据哨兵「默认」→ 显示层翻译），提交时按显示名对齐回数据值
    setRenameGroupInput(group === "默认" ? t("默认") : group);
    setRenameGroupOpen(true);
  };
  const submitRenameGroup = () => {
    const name = renameGroupInput.trim();
    if (!name) return;
    // 分组按显示名对齐（空组名显示为「默认」）；改回「默认」= 解除分组（存空串）
    const value = name === t("默认") ? "" : name;
    const ids = sftpServers
      .filter((s) => (s.group || "默认") === renameGroupOld)
      .map((s) => s.id);
    setRenameGroupOpen(false);
    if (ids.length === 0) return;
    onSftpSetGroup?.(ids, value);
  };
  // 对话框每次打开稳拿焦点（radix 焦点竞争后重试一次兜底）
  useEffect(() => {
    if (!renameTagOpen) return;
    const timer = window.setTimeout(() => renameInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [renameTagOpen]);
  useEffect(() => {
    if (!addTagOpen) return;
    const timer = window.setTimeout(() => addTagInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [addTagOpen]);
  useEffect(() => {
    if (!renameGroupOpen) return;
    const timer = window.setTimeout(() => renameGroupInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [renameGroupOpen]);
  const groupedServers = groupServers(sftpServers);

  // 侧边栏路径项共用的右键菜单段：终端折叠组（词汇表与文件列表空白菜单一致）
  const termGroup = (path: string) =>
    pluginTerminal && shells && shells.length > 0 && onOpenTerminal ? (
      <>
        <MenuGroup
          id="terminal"
          label={t("在此打开终端")}
          icon={<TerminalSquare className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "terminal"}
          onToggle={(id) => setExpandedMenu(expandedMenu === id ? null : id)}
        >
          {shells.map((sh) => (
            <ContextMenuItem
              key={sh.id}
              disabled={!sh.detected}
              onClick={() => onOpenTerminal(sh.id, path)}
            >
              <span className="flex-1">{sh.name}</span>
              {!sh.detected && (
                <span className="text-[10px] text-muted-foreground">{t("未安装")}</span>
              )}
            </ContextMenuItem>
          ))}
        </MenuGroup>
        <ContextMenuSeparator />
      </>
    ) : null;

  // 路径项通用菜单：打开 / 新标签页打开 / 复制路径 / 终端 / 属性（自定义项多一个移除）
  const dirMenuItems = (path: string, remove?: () => void) => (
    <>
      <ContextMenuItem onClick={() => onNavigate(path)}>
        <FolderOpen className="mr-2 h-4 w-4" /> {t("打开")}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onMiddleOpen(path)}>
        <SquarePlus className="mr-2 h-4 w-4" /> {t("在新标签页打开")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => copyPath(path)}>
        <Copy className="mr-2 h-4 w-4" /> {t("复制路径")}
      </ContextMenuItem>
      {!hasScheme(path) && termGroup(path)}
      {onPropertiesDir && !hasScheme(path) && (
        <ContextMenuItem onClick={() => onPropertiesDir(path)}>
          <Info className="mr-2 h-4 w-4" /> {t("属性")}
        </ContextMenuItem>
      )}
      {remove && (
        <>
          <ContextMenuSeparator />
          {onRenameQuick && (
            <ContextMenuItem onClick={() => openRenameQuick(path)}>
              <Pencil className="mr-2 h-4 w-4" /> {t("重命名显示名…")}
            </ContextMenuItem>
          )}
          <ContextMenuItem variant="destructive" onClick={remove}>
            <X className="mr-2 h-4 w-4" /> {t("从快速访问移除")}
          </ContextMenuItem>
        </>
      )}
    </>
  );
  return (
    <>
    <Dialog open={renameQuickOpen} onOpenChange={setRenameQuickOpen}>
      <DialogContent
        className="max-w-sm"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          renameQuickInputRef.current?.focus();
          renameQuickInputRef.current?.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("重命名显示名")}</DialogTitle>
          <DialogDescription className="break-all">
            {t("只改侧栏显示的名字，不改文件/目录本体；改回原名即清除别名。")}
            <br />
            {renameQuickPath}
          </DialogDescription>
        </DialogHeader>
        <Input
          ref={renameQuickInputRef}
          value={renameQuickInput}
          onChange={(e) => setRenameQuickInput(e.target.value)}
          placeholder={t("显示名")}
          data-testid="rename-quick-input"
          onKeyDown={(e) => {
            // IME 组合中的回车是确认候选词，不作为提交（四处改名/新增输入框同）
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") submitRenameQuick();
            if (e.key === "Escape") setRenameQuickOpen(false);
          }}
        />
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setRenameQuickOpen(false)}>
            {t("取消")}
          </Button>
          <Button size="sm" onClick={submitRenameQuick} disabled={!renameQuickInput.trim()}>
            {t("保存")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={renameTagOpen} onOpenChange={setRenameTagOpen}>
      <DialogContent
        className="max-w-sm"
        onOpenAutoFocus={(e) => {
          // 焦点必须落在输入框：交给本回调而非裸 autoFocus（radix 会把焦点给色块按钮）
          e.preventDefault();
          renameInputRef.current?.focus();
          renameInputRef.current?.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("重命名标签")}</DialogTitle>
          <DialogDescription>{t("自定义标签显示名称（不影响已标记的文件）")}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-1.5">
          {tags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              onClick={() => {
                setRenameTagId(tag.id);
                setRenameTagInput(tagLabel(tag, tagNames));
              }}
              className={cn(
                "h-5 w-5 rounded-full transition-transform",
                renameTagId === tag.id && "scale-125 ring-2 ring-ring ring-offset-2",
              )}
              style={{ background: tag.color }}
              title={tagLabel(tag, tagNames)}
            />
          ))}
        </div>
        <Input
          ref={renameInputRef}
          value={renameTagInput}
          onChange={(e) => setRenameTagInput(e.target.value)}
          placeholder={t("标签名称")}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") submitRenameTag();
            if (e.key === "Escape") setRenameTagOpen(false);
          }}
        />
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setRenameTagOpen(false)}>
            {t("取消")}
          </Button>
          <Button size="sm" onClick={submitRenameTag} disabled={!renameTagInput.trim()}>
            {t("保存")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {/* v0.31 重命名服务器分组：组内服务器整体换到新组名 */}
    <Dialog open={renameGroupOpen} onOpenChange={setRenameGroupOpen}>
      <DialogContent
        className="max-w-sm"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          renameGroupInputRef.current?.focus();
          renameGroupInputRef.current?.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("重命名分组")}</DialogTitle>
          <DialogDescription>
            {t("将「{name}」组内的 {n} 台服务器整体移到新分组", {
              name: renameGroupOld === "默认" ? t("默认") : renameGroupOld,
              n: sftpServers.filter((s) => (s.group || "默认") === renameGroupOld).length,
            })}
          </DialogDescription>
        </DialogHeader>
        <Input
          ref={renameGroupInputRef}
          value={renameGroupInput}
          onChange={(e) => setRenameGroupInput(e.target.value)}
          placeholder={t("新分组名")}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") submitRenameGroup();
            if (e.key === "Escape") setRenameGroupOpen(false);
          }}
        />
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setRenameGroupOpen(false)}>
            {t("取消")}
          </Button>
          <Button size="sm" onClick={submitRenameGroup} disabled={!renameGroupInput.trim()}>
            {t("保存")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={addTagOpen} onOpenChange={setAddTagOpen}>
      <DialogContent
        className="max-w-sm"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          addTagInputRef.current?.focus();
          addTagInputRef.current?.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("新增标签")}</DialogTitle>
          <DialogDescription>
            {t("最多 {n} 个标签（含预设），自定义标签可标记任意文件", { n: MAX_TAGS })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-1.5">
          {TAG_COLOR_PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setAddTagColor(c)}
              className={cn(
                "h-5 w-5 rounded-full transition-transform",
                addTagColor === c && "scale-125 ring-2 ring-ring ring-offset-2",
              )}
              style={{ background: c }}
              title={c}
            />
          ))}
        </div>
        <Input
          ref={addTagInputRef}
          value={addTagName}
          onChange={(e) => setAddTagName(e.target.value)}
          placeholder={t("标签名称")}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") submitAddTag();
            if (e.key === "Escape") setAddTagOpen(false);
          }}
        />
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setAddTagOpen(false)}>
            {t("取消")}
          </Button>
          <Button size="sm" onClick={submitAddTag} disabled={!addTagName.trim()}>
            {t("新增")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {/* v0.44.0 根改为 flex 列：上为可滚动内容，下为固定的收放按钮（不随列表滚走）；
        收起 = w-12 仅图标（不完全隐藏），宽度过渡 200ms 与预览拉门一致 */}
    <div
      data-sidebar=""
      data-collapsed={collapsed ? "" : undefined}
      className={cn(
        "flex shrink-0 flex-col border-r bg-sidebar select-none transition-[width] duration-200 ease-out",
        collapsed ? "w-12" : "w-44",
      )}
    >
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-4 p-2">
        {/* 快速访问（内置 + 用户自定义） */}
        <div>
          <div
            className={cn(
              "flex items-center gap-1.5 pb-1 text-[11px] font-semibold text-muted-foreground",
              collapsed ? "justify-center" : "px-2",
            )}
            title={collapsed ? t("快速访问") : undefined}
          >
            <FolderHeart className="h-3.5 w-3.5" />
            {!collapsed && t("快速访问")}
          </div>
          {quickAccess.map((item) => {
            const Icon = QUICK_ICONS[item.key] ?? Folder;
            const preset = QUICK_LABELS[item.key];
            const label = preset ? t(preset) : item.path;
            return (
              <ContextMenu key={item.key} onOpenChange={(o) => !o && setExpandedMenu(null)}>
                <ContextMenuTrigger asChild>
                  <button
                    onClick={() => onNavigate(item.path)}
                    onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onMiddleOpen(item.path))}
                    title={collapsed ? `${label}\n${item.path}` : item.path}
                    className={cn(
                      "flex w-full items-center gap-2 rounded py-1.5 text-left text-xs",
                      collapsed ? "justify-center" : "px-2",
                      isActive(currentPath, item.path)
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground hover:bg-muted",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    {!collapsed && <span className="min-w-0 truncate">{label}</span>}
                  </button>
                </ContextMenuTrigger>
                <ContextMenuContent className="min-w-44" collisionPadding={10}>
                  {dirMenuItems(item.path)}
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
          {/* 用户自定义快捷访问（在快捷访问下方） */}
          {customQuick.length > 0 && (
            <div className="mt-1 border-t pt-1">
              {customQuick.map((p) => {
                const name = entryDisplayName(p, entryAliases ?? {});
                return (
                  <div
                    key={p}
                    className="group relative"
                  >
                    <ContextMenu onOpenChange={(o) => !o && setExpandedMenu(null)}>
                      <ContextMenuTrigger asChild>
                        <button
                          onClick={() => onNavigate(p)}
                          onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onMiddleOpen(p))}
                          title={collapsed ? `${name}\n${p}` : p}
                          className={cn(
                            "flex w-full items-center gap-2 rounded py-1.5 text-left text-xs",
                            collapsed ? "justify-center" : "pr-6 pl-2",
                            isActive(currentPath, p)
                              ? "bg-accent text-accent-foreground"
                              : "text-foreground hover:bg-muted",
                          )}
                        >
                          <Star className="h-4 w-4 shrink-0 text-folder" />
                          {!collapsed && <span className="min-w-0 truncate">{name}</span>}
                        </button>
                      </ContextMenuTrigger>
                      <ContextMenuContent className="min-w-44" collisionPadding={10}>
                        {dirMenuItems(p, () => onRemoveQuick(p))}
                      </ContextMenuContent>
                    </ContextMenu>
                    {/* 收缩态无空间放悬停移除钮：改走右键菜单「从快捷访问移除」 */}
                    {!collapsed && (
                      <button
                        onClick={() => onRemoveQuick(p)}
                        title={t("从快捷访问移除")}
                        className="absolute top-1/2 right-1 hidden -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {/* v0.44.0 远程临时目录固定入口：不占用户自定义快捷访问名额，路径随设置变化；
              打开远程文件 / SFTP 中转的临时文件都在这里，可随时查看与手动清理 */}
          {remoteTempPath && onOpenRemoteTemp && (
            <div className="mt-1 border-t pt-1">
              <button
                onClick={() => onOpenRemoteTemp(remoteTempPath)}
                onAuxClick={(e) =>
                  e.button === 1 && (e.preventDefault(), onMiddleOpen(remoteTempPath))
                }
                title={collapsed ? `${t("远程临时目录")}\n${remoteTempPath}` : remoteTempPath}
                className={cn(
                  "flex w-full items-center gap-2 rounded py-1.5 text-left text-xs",
                  collapsed ? "justify-center" : "px-2",
                  isActive(currentPath, remoteTempPath)
                    ? "bg-accent text-accent-foreground"
                    : "text-foreground hover:bg-muted",
                )}
              >
                <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                {!collapsed && <span className="min-w-0 truncate">{t("远程临时目录")}</span>}
              </button>
            </div>
          )}
        </div>

        {/* 标签（Finder 风格，位于快捷访问下方、磁盘上方；悬停分组名显示「+」新增） */}
        <div>
          <div
            data-sidebar-tags-header=""
            className={cn(
              "group flex items-center gap-1.5 pb-1 text-[11px] font-semibold text-muted-foreground",
              collapsed ? "justify-center" : "px-2",
            )}
            title={collapsed ? t("标签") : undefined}
          >
            <Tag className="h-3.5 w-3.5" />
            {!collapsed && t("标签")}
            {!collapsed && (
              <button
                onClick={openAddTag}
                title={tags.length >= MAX_TAGS ? t("最多 {n} 个标签", { n: MAX_TAGS }) : t("新增标签")}
                className="ml-auto hidden rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {tags.map((tag) => {
            const count = tagCounts[tag.id] ?? 0;
            const active = activeTagId === tag.id;
            return (
              <ContextMenu key={tag.id}>
                <ContextMenuTrigger asChild>
                  <button
                    onClick={() => onSelectTag(tag.id)}
                    onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onMiddleOpen(`tags://${tag.id}`))}
                    data-tag-drop-id={tag.id}
                    data-tag-drop-active={tagDropTargetId === tag.id ? "" : undefined}
                    style={{ "--tag-drop-color": tag.color } as React.CSSProperties}
                    title={
                      t("查看「{name}」标签的文件", { name: tagLabel(tag, tagNames) }) +
                      (count > 0 ? t("（{n} 项）", { n: count }) : "")
                    }
                    className={cn(
                      "flex w-full items-center gap-2 rounded py-1.5 text-left text-xs",
                      collapsed ? "justify-center" : "px-2",
                      active
                        ? "bg-accent text-accent-foreground"
                        : count === 0
                          ? "text-muted-foreground/70 hover:bg-muted"
                          : "text-foreground hover:bg-muted",
                      tagDropTargetId === tag.id &&
                        "bg-[color-mix(in_srgb,var(--tag-drop-color)_16%,transparent)] ring-2 ring-inset ring-[var(--tag-drop-color)]",
                    )}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ background: tag.color }}
                    />
                    {/* 收缩态只留色点（各标签颜色不同，仍可区分）；名称与数量见 title */}
                    {!collapsed && (
                      <span className="min-w-0 flex-1 truncate">{tagLabel(tag, tagNames)}</span>
                    )}
                    {!collapsed && count > 0 && (
                      <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                        {count}
                      </span>
                    )}
                  </button>
                </ContextMenuTrigger>
                <ContextMenuContent className="min-w-44" collisionPadding={10}>
                  <ContextMenuItem onClick={() => onMiddleOpen(`tags://${tag.id}`)}>
                    <SquarePlus className="mr-2 h-4 w-4" /> {t("在新标签页打开")}
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem onClick={() => openRenameTag(tag.id)}>
                    <Pencil className="mr-2 h-4 w-4" /> {t("重命名…")}
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </div>

        <div>
          <div
            className={cn(
              "flex items-center gap-1.5 pb-1 text-[11px] font-semibold text-muted-foreground",
              collapsed ? "justify-center" : "px-2",
            )}
            title={collapsed ? t("磁盘 / 卷") : undefined}
          >
            <HardDrive className="h-3.5 w-3.5" />
            {!collapsed && t("磁盘 / 卷")}
          </div>
          {volumes.map((vol) => {
            const volPct =
              vol.total_bytes != null && vol.total_bytes > 0
                ? usagePct(vol.used_bytes ?? 0, vol.total_bytes)
                : null;
            return (
            <ContextMenu key={vol.path} onOpenChange={(o) => !o && setExpandedMenu(null)}>
              <ContextMenuTrigger asChild>
                <button
                  onClick={() => onNavigate(vol.path)}
                  onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onMiddleOpen(vol.path))}
                  title={collapsed ? `${vol.name}\n${vol.path}` : vol.path}
                  className={cn(
                    "flex w-full items-center gap-2 rounded py-1.5 text-left text-xs",
                    collapsed ? "justify-center" : "px-2",
                    isActive(currentPath, vol.path)
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground hover:bg-muted",
                  )}
                >
                    <HardDrive className="h-4 w-4 shrink-0 text-muted-foreground" />
                    {!collapsed && (
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-1.5">
                          <span className="min-w-0 truncate">{vol.name}</span>
                          {volPct != null && (
                            <span
                              className={cn(
                                "ml-auto shrink-0 text-[10px] tabular-nums",
                                usageTier(volPct).text,
                              )}
                            >
                              {formatPct(volPct)}%
                            </span>
                          )}
                        </span>
                        {vol.total_bytes != null && vol.total_bytes > 0 && (
                          <VolumeUsageBar used={vol.used_bytes ?? 0} total={vol.total_bytes} />
                        )}
                      </span>
                    )}
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent className="min-w-44" collisionPadding={10}>
                {dirMenuItems(vol.path)}
              </ContextMenuContent>
            </ContextMenu>
            );
          })}
          {volumes.length === 0 && !collapsed && (
            <div className="px-2 py-1 text-xs text-muted-foreground">{t("未检测到磁盘")}</div>
          )}
        </div>

        {/* SFTP 远程服务器（v0.2，内置插件；支持分组；v0.29.0 悬停分组名显示「+」新增；
            v0.31 分组名右键 → 导出/导入清单、清理远程打开临时文件） */}
        <div>
          <ContextMenu onOpenChange={(o) => !o && setExpandedMenu(null)}>
            <ContextMenuTrigger asChild>
              <div
                data-sidebar-servers-header=""
                className={cn(
                  "group flex cursor-default items-center gap-1.5 pb-1 text-[11px] font-semibold text-muted-foreground",
                  collapsed ? "justify-center" : "px-2",
                )}
                title={collapsed ? t("远程服务器") : undefined}
              >
                <MonitorSmartphone className="h-3.5 w-3.5" />
                {!collapsed && t("远程服务器")}
                {!collapsed && (
                  <button
                    onClick={onSftpAdd}
                    title={t("添加 SFTP 服务器")}
                    className="ml-auto hidden rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </ContextMenuTrigger>
            {(onSftpExport || onSftpImport || onSftpClearTemp) && (
              <ContextMenuContent className="min-w-44" collisionPadding={10}>
                <ContextMenuItem onClick={onSftpAdd}>
                  <Plus className="mr-2 h-4 w-4" /> {t("添加 SFTP 服务器…")}
                </ContextMenuItem>
                {onSftpExport && (
                  <ContextMenuItem onClick={onSftpExport}>
                    <Download className="mr-2 h-4 w-4" /> {t("导出服务器列表…")}
                  </ContextMenuItem>
                )}
                {onSftpImport && (
                  <ContextMenuItem onClick={onSftpImport}>
                    <Upload className="mr-2 h-4 w-4" /> {t("导入服务器列表…")}
                  </ContextMenuItem>
                )}
                {onSftpClearTemp && (
                  <>
                    <ContextMenuSeparator />
                    <ContextMenuItem onClick={onSftpClearTemp}>
                      <Trash2 className="mr-2 h-4 w-4" /> {t("清理远程临时文件")}
                    </ContextMenuItem>
                  </>
                )}
              </ContextMenuContent>
            )}
          </ContextMenu>
          {!collapsed && sftpServers.length === 0 && (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              {t("地址栏输入 sftp:// 连接，或点上方 +")}
            </div>
          )}
          {/* v0.44.0 收缩态：名称看不到、图标同款无区分度、分组也无从体现——只显示
              服务器图标（叠加连接状态点），不可操作：无右键/拖拽换组/中键新标签/断开钮；
              点击只弹「展开后查看」提示。用 aria-disabled 而非 disabled：后者吞掉点击，
              提示出不来 */}
          {collapsed &&
            groupedServers.flatMap(([, servers]) => servers).map((sv) => (
              <button
                key={sv.id}
                type="button"
                data-sidebar-server-collapsed=""
                aria-disabled="true"
                onClick={() => onCollapsedServerHint?.()}
                title={t("展开侧边栏后查看远程服务器（{key}）", { key: collapseShortcut })}
                className={cn(
                  "relative flex w-full cursor-not-allowed items-center justify-center rounded py-1.5 text-muted-foreground",
                  isActive(currentPath, `sftp://${sv.user}@${sv.host}:${sv.port}/`) &&
                    "bg-accent text-accent-foreground",
                )}
              >
                <Server className="h-4 w-4" />
                <span
                  className={cn(
                    "absolute right-[5px] bottom-[3px] h-1.5 w-1.5 rounded-full ring-2 ring-sidebar",
                    sv.connected ? "bg-ok" : "bg-muted-foreground/40",
                  )}
                />
              </button>
            ))}
          {!collapsed && groupedServers.map(([group, servers]) => (
            <div key={group} className="mb-0.5">
              <ContextMenu onOpenChange={(o) => !o && setExpandedMenu(null)}>
                <ContextMenuTrigger asChild>
                  <div
                    data-server-group={group || "默认"}
                    onClick={() => toggleGroupCollapsed(group || "默认")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleGroupCollapsed(group || "默认");
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-expanded={!collapsedGroups.includes(group || "默认")}
                    onDragOver={(e) => {
                      // 只接服务器行拖拽（独立标记类型），文件拖拽路过不响应
                      if (!onSftpSetGroup || !e.dataTransfer.types.includes(SERVER_DND_TYPE))
                        return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverGroup !== group) setDragOverGroup(group);
                    }}
                    onDragLeave={() =>
                      setDragOverGroup((cur) => (cur === group ? null : cur))
                    }
                    onDrop={(e) => {
                      setDragOverGroup(null);
                      if (!onSftpSetGroup) return;
                      const id = e.dataTransfer.getData(SERVER_DND_TYPE);
                      if (!id) return;
                      e.preventDefault();
                      e.stopPropagation(); // 不落入 window 级文件投放
                      // 分组 key 是显示名（空组名显示「默认」），落库还原为空串
                      onSftpSetGroup([id], group === "默认" ? "" : group);
                    }}
                    className={cn(
                      "flex cursor-pointer items-center gap-1 rounded px-2 pt-0.5 pb-0.5 text-[10px] font-medium text-muted-foreground/80 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40",
                      dragOverGroup === group &&
                        "bg-primary/10 text-foreground ring-1 ring-primary/40",
                    )}
                    title={t("点击折叠/展开分组；右键重命名分组，把服务器拖到分组名上可换组")}
                  >
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        "h-3 w-3 shrink-0 transition-transform [transition-duration:var(--rdir-anim-dur)] [transition-timing-function:var(--rdir-anim-ease, ease)]",
                        collapsedGroups.includes(group || "默认") ? "" : "rotate-90",
                      )}
                    />
                    <span className="min-w-0 truncate">{group === "默认" ? t("默认") : group}</span>
                    <span className="tabular-nums text-[9px] text-muted-foreground/60">
                      {servers.length}
                    </span>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent className="min-w-44" collisionPadding={10}>
                  <ContextMenuItem onClick={() => openRenameGroup(group)}>
                    <Pencil className="mr-2 h-4 w-4" /> {t("重命名分组…")}
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
              {/* v0.53 分组收缩：折叠 = 卸载（MenuGroup 同惯例，素模式零 diff）；雅模式行级入场见 index.css data-server-group-body */}
              {!collapsedGroups.includes(group || "默认") &&
                servers.map((sv) => (
                <div key={sv.id} className="group relative" data-server-group-body>
                  <ContextMenu onOpenChange={(o) => !o && setExpandedMenu(null)}>
                    <ContextMenuTrigger asChild>
                      <button
                        onClick={() => {
                          // 指针链拖拽收尾的 click（捕获使松手落点回到源行）不当作「连接」
                          if (suppressClickRef.current) return;
                          onSftpOpen(sv);
                        }}
                        onAuxClick={(e) =>
                          e.button === 1 &&
                          (e.preventDefault(), onMiddleOpen(`sftp://${sv.user}@${sv.host}:${sv.port}/`))
                        }
                        draggable={!!onSftpSetGroup}
                        onDragStart={(e) => {
                          if (!onSftpSetGroup) return;
                          // Windows 原生模式：阻止真 HTML5 拖拽（投放事件到不了页面），交给下方指针链；
                          // 指针链合成的 dragstart 走到这里时 synthRef 已置位，照常写入标记数据
                          if (canPointerDnd() && !synthRef.current) {
                            e.preventDefault();
                            return;
                          }
                          e.dataTransfer.setData(SERVER_DND_TYPE, sv.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setDragOverGroup(null)}
                        {...serverPtrHandlers}
                        title={`${sv.user}@${sv.host}:${sv.port}${sv.connected ? t("（已连接）") : ""} · ${t("右键操作")}${onSftpSetGroup ? " · " + t("拖到分组名可换组") : ""}`}
                        className={cn(
                          "flex w-full items-center gap-2 rounded py-1.5 pr-6 pl-2 text-left text-xs",
                          isActive(currentPath, `sftp://${sv.user}@${sv.host}:${sv.port}/`)
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-muted",
                        )}
                      >
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            sv.connected ? "bg-ok" : "bg-muted-foreground/40",
                          )}
                        />
                        <span className="min-w-0 truncate">{sv.name}</span>
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-44" collisionPadding={10}>
                      {!sv.connected && (
                        <ContextMenuItem onClick={() => onSftpOpen(sv)}>
                          <Plug className="mr-2 h-4 w-4" /> {t("连接")}
                        </ContextMenuItem>
                      )}
                      {sv.connected && (
                        <ContextMenuItem onClick={() => onSftpDisconnect(sv.id)}>
                          <Unplug className="mr-2 h-4 w-4" /> {t("断开连接")}
                        </ContextMenuItem>
                      )}
                      <ContextMenuItem onClick={() => onSftpEdit(sv)}>
                        <Pencil className="mr-2 h-4 w-4" /> {t("编辑…")}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem variant="destructive" onClick={() => onSftpRemove(sv)}>
                        <Trash2 className="mr-2 h-4 w-4" /> {t("删除服务器配置")}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                  {sv.connected && (
                    <button
                      onClick={() => onSftpDisconnect(sv.id)}
                      title={t("断开连接")}
                      className="absolute top-1/2 right-1 hidden -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground group-hover:block"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </ScrollArea>
      {onToggleCollapsed && (
        <div className="shrink-0 border-t p-1.5">
          <button
            type="button"
            data-testid="sidebar-collapse-toggle"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            title={
              collapsed
                ? t("展开侧边栏（{key}）", { key: collapseShortcut })
                : t("收起侧边栏（{key}）", { key: collapseShortcut })
            }
            className={cn(
              "flex w-full items-center rounded py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              collapsed ? "justify-center" : "justify-end px-1.5",
            )}
          >
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        </div>
      )}
    </div>
    </>
  );
}
