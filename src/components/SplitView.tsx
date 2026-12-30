import { Fragment, memo, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronRight,
  Copy,
  Info,
  LayoutGrid,
  List,
  ListTree,
  Loader2,
  SquarePlus,
  TerminalSquare,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { hasScheme } from "@/lib/cmdline";
import { canNativeDragOut } from "@/lib/native-drag";
import type { PaneDropZone } from "@/lib/pane-dock";
import { splitPathSegments } from "@/lib/path-segments";
import type { IconSize, PaneNode, PaneState, SplitDir, ViewMode } from "@/lib/types";
import type { IconPositionMap } from "@/lib/api";
import type { GitAction } from "@/components/EntryContextMenu";
import type { EntryAliases, FileTags, MenuConfig, TagDef, TagScheme } from "@/lib/persist";
import { FileList, type RenameState } from "@/components/FileList";
import { FileTreeList } from "@/components/FileTreeList";
import { useT } from "@/lib/LanguageProvider";
import { IconGrid } from "@/components/IconGrid";
import { PropertiesBar } from "@/components/PropertiesBar";
import { SftpConnectPromptView } from "@/components/SftpConnectPrompt";
import { TagView } from "@/components/TagView";
import { GitView } from "@/components/git/GitView";
import type { GitViewHost } from "@/hooks/useGitRepo";
import { sameRepoPath } from "@/lib/git-path";
import { MenuGroup } from "@/components/MenuGroup";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { TagNames } from "@/lib/persist";
import type { FileEntry, SortKey } from "@/lib/types";
import type { DiffMarkMap, LinkSide } from "@/lib/sync-link";
import type { OpenerItem, ShellItem, GitToolItem, QuickToolItem } from "@/lib/openerApi";

/** v0.30 窗格位置交换（拖窗格头到另一窗格）的 HTML5 DnD 标记类型。
 *  与文件拖拽的 application/x-rdir-dnd 区分：App 的 window 级监听据此分流。 */
export const PANE_SWAP_DND_TYPE = "application/x-rdir-pane-swap";

/** 一次窗格拖拽会话：source=拖动中的窗格（null=未在拖），target=悬停目标，
 *  zone=v0.73 目标窗格内的落点分区（四边=停靠半边，center=交换） */
export interface PaneSwapDrag {
  source: number | null;
  target: number | null;
  zone: PaneDropZone | null;
}

export interface PaneHandlers {
  onSort: (paneId: number, key: SortKey) => void;
  onSelect: (paneId: number, entry: FileEntry, additive: boolean) => void;
  onSelectRange: (paneId: number, paths: string[]) => void;
  onClearSelection: (paneId: number) => void;
  onOpen: (paneId: number, entry: FileEntry) => void;
  /** v0.67 画廊图片：在应用内大图查看器打开（仅本地图片；其他文件仍走系统打开） */
  onPreviewImage?: (paneId: number, entry: FileEntry) => void;
  /** 用系统关联程序打开文件（搜索结果 / 标签视图双击） */
  onOpenFile: (path: string) => void;
  /** 在激活窗格中定位条目：目录进入，文件跳转所在目录并选中 */
  onRevealPath: (path: string, isDir: boolean) => void;
  /** 鼠标中键点击目录：在新建标签页中打开该目录 */
  onMiddleOpen: (paneId: number, path: string) => void;
  /** v0.4 打开方式：用指定工具打开路径 */
  /** v0.4 打开方式 / 终端数据 */
  openers: OpenerItem[];
  /** v0.5 插件启用状态 */
  pluginOpener: boolean;
  pluginTerminal: boolean;
  shells: ShellItem[];
  /** v0.4 在此处打开终端 */
  onOpenWith: (toolId: string, path: string) => void;
  onOpenTerminal: (shellId: string, path: string) => void;
  /** v0.63 R-Dir 是否以管理员身份运行（右键「以管理员身份运行」显隐） */
  elevated: boolean;
  onRunAsAdmin: (path: string) => void;
  /** v0.29.0 右键「用 VSCode 打开」（文件/目录） */
  vscodeDetected: boolean;
  onOpenVscode: (path: string) => void;
  /** v0.29.0 右键「Git 打开」折叠组（目录） */
  gitTools: GitToolItem[];
  onOpenGitTool: (toolId: string, path: string) => void;
  /** Git 集成插件开关（「Git」组显隐） */
  pluginGit: boolean;
  /** Git 动作统一回调（分支/日志/比较/拉取/推送/恢复 HEAD/提交；确认与执行在 App） */
  onGitAction: (a: GitAction) => void;
  /** v0.29.0 常用工具条（右键菜单第一行横排图标） */
  quickTools: QuickToolItem[];
  onOpenQuickTool: (id: string, path: string) => void;
  onConfigureQuickTools: () => void;
  /** v0.4 添加自定义打开方式（文件选择器 + 命名） */
  onAddCustomOpener: (path?: string, ext?: string) => Promise<void>;
  onCopy: (paneId: number, paths: string[]) => void;
  onCut: (paneId: number, paths: string[]) => void;
  onDelete: (paneId: number, paths: string[]) => void;
  onRename: (paneId: number, entry: FileEntry) => void;
  /** v0.52 批量改名（多选 ≥2 右键入口） */
  onBatchRename: (paneId: number, entries: FileEntry[]) => void;
  onRenameCommit: (path: string, name: string) => void;
  onRenameCancel: () => void;
  /** v0.31 标签视图条目重命名（改名 + 迁移标签/快捷访问路径） */
  onTagRename: (path: string, name: string) => void;
  /** v0.31.1 条目显示别名（只读后端条目在标签视图里的"改名"结果） */
  entryAliases?: EntryAliases;
  onCopyPath: (path: string) => void;
  onRefresh: (paneId: number) => void;
  /** 跨窗格拖拽：从 sourcePaneId 拖入目标窗格 */
  onDropPaths: (
    sourcePaneId: number,
    paths: string[],
    op: "copy" | "move",
    targetPaneId: number,
  ) => void;
  /** 拖拽悬停目标变化 */
  onDragOverChange: (target: { targetPaneId: number; op: "copy" | "move" } | null) => void;
  /** 拖到左侧标签：只追加标签，不复制/移动文件 */
  onDropTag: (tagId: string, paths: string[]) => void;
  /** 拖拽悬停左侧标签高亮（null = 清除） */
  onTagHover: (tagId: string | null) => void;
  onActivate: (paneId: number) => void;
  onRatioChange: (splitId: number, ratio: number) => void;
  /** 空白右键菜单（作用于指定窗格） */
  onNewFolder: (paneId: number) => void;
  onNewFile: (paneId: number) => void;
  /** v0.7：分享此目录（右键） */
  onShareDir: (dir: string) => void;
  onPaste: (paneId: number, destDir?: string) => void;
  /** 撤销 / 重做（右键菜单入口，全局操作栈） */
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onSelectAll: (paneId: number) => void;
  onInvertSelection: (paneId: number) => void;
  /** 标签与快捷访问 */
  onToggleTag: (path: string, tagId: string) => void;
  onToggleQuick: (path: string) => void;
  /** v0.8 窗口缩放（Ctrl+滚轮） */
  onZoomChange: (paneId: number, zoom: number) => void;
  /** v0.8 鼠标侧键：后退 / 前进 */
  onBack: () => void;
  onForward: () => void;
  /** v0.8 压缩为 zip / tar / tgz（仅打包） */
  onCompress: (paneId: number, paths: string[], format: "zip" | "tar" | "tgz") => void;
  /** v0.32 解压压缩包：here=智能落点 / folder=归档名文件夹 / choose=自选目录 */
  onExtract: (paneId: number, paths: string[], mode: "here" | "folder" | "choose") => void;
  /** v0.46 快捷链接组：创建快捷方式（toDesktop=false 同级） / 发送到桌面 */
  onCreateShortcuts: (paths: string[], toDesktop: boolean) => void;
  /** v0.46 右键菜单显隐配置（设置 → 右键菜单；通用窗口模式文件右键） */
  menuCfg: MenuConfig;
  /** v0.16 右键「属性」 */
  onProperties: (entries: FileEntry[]) => void;
  /** feat/file-lock 右键「查看占用」（App 弹 LockInfoDialog） */
  onCheckLock?: (paths: string[]) => void;
  /** v0.54 压缩包查看：右键/双击 zip → 浏览窗口或预览栏内嵌（插件停用时缺省） */
  onBrowseArchive?: (paneId: number, entry: FileEntry) => void;
  /** v0.17 空白处右键「属性（当前目录）」 */
  onPropertiesDir: (dir: string) => void;
  /** v0.18 空白处右键「与另一窗格差异比对…」 */
  onDiff: () => void;
  /** v0.18 空白处右键「同步比对（左右窗格）」：开启/断开链接 */
  onSyncDiff: () => void;
  /** v0.25 窗格头面包屑：在指定窗格内导航（并激活该窗格） */
  onNavigatePane: (paneId: number, path: string) => void;
  /** v0.25 窗格头关闭钮：关闭指定窗格 */
  onClosePane: (paneId: number) => void;
  /** 会话恢复的 SFTP 窗格：中央提示点「连接 / 重新连接」 */
  onSftpConnect: (paneId: number) => void;
  /** 会话恢复的 SFTP 窗格：中央提示点「取消并关闭」→ 关闭该窗格/标签 */
  onSftpDismiss: (paneId: number) => void;
  /** v0.27 视图模式切换（每窗格独立，随会话保存） */
  onViewModeChange: (paneId: number, mode: ViewMode) => void;
  /** v0.27 大图标/画廊图标档位 */
  onIconSizeChange: (paneId: number, size: IconSize) => void;
  /** v0.27 大图标自由摆放：设置当前目录条目槽位 */
  onSetIconPosition: (dir: string, name: string, slot: [number, number]) => void;
  /** v0.27 整理图标：清空当前目录摆放记录 */
  onClearIconPositions: (dir: string) => void;
  /** v0.27 图标位置表（全部目录） */
  iconPositions: IconPositionMap;
  /** v0.27.1 自动排列目录集合（开启后忽略自由摆放） */
  autoArrangeDirs: string[];
  /** v0.27.1 切换目录的自动排列 */
  onToggleAutoArrange: (dir: string) => void;
  /** v0.27 拖到文件夹图标上：移入/复制该目录 */
  onDropIntoDir: (sourcePaneId: number, paths: string[], op: "copy" | "move", destDir: string) => void;
  /** v0.19 文本比较基准（跨窗格全局状态） */
  onSetCompareBase: (entry: FileEntry, paneId: number) => void;
  onCompareWithBase: (entry: FileEntry) => void;
  onComparePick: (entry: FileEntry) => void;
  onCompareSelected: (paths: [string, string]) => void;
  onViewPatch: (path: string) => void;
  /** v0.66 Git 视图（git:// 窗格）：宿主能力（刷新窗格 / 确认切换 / 网络任务 / 错误留底） */
  gitViewHost: GitViewHost;
  /** 退出 Git 视图回到文件列表（头部返回按钮） */
  onGitViewExit: (paneId: number) => void;
  /** 子视图切换回写窗格状态（随会话保存） */
  onGitViewChange: (paneId: number, view: "changes" | "history") => void;
  /** 新建分支对话框开合（App 据此暂停全局快捷键） */
  onGitBranchDialog: (open: boolean) => void;
}

/** v0.25 窗格头：每窗格独立的路径面包屑（对齐升级原型 pane-head）。
 * 点击段在该窗格内导航并激活；非活动窗格整条弱化；多窗格时右侧有关闭钮。
 * 标签虚拟视图不渲染（TagView 自带带退出按钮的横幅）。
 * v0.25.1 右键菜单：空白处=窗格级操作（复制路径/终端/属性/关闭窗格），
 * 分段上=该层级操作（新标签页打开/复制此层级路径）。
 * v0.30 窗格头可拖拽：拖到另一窗格交换两者布局位置（App 的 window 监听
 * 按 PANE_SWAP_DND_TYPE 分流），拖动中源窗格头半透明、目标窗格描边+徽标。 */
function PaneHead({
  path,
  isActive,
  multiPane,
  viewMode,
  swapActive,
  swapOver,
  onViewModeChange,
  onNavigate,
  onClose,
  handlers: h,
  paneId,
}: {
  path: string;
  isActive: boolean;
  multiPane: boolean;
  viewMode: ViewMode;
  /** 本窗格正被拖动（源） */
  swapActive: boolean;
  /** 拖动悬停在本窗格上（目标） */
  swapOver: boolean;
  onViewModeChange: (mode: ViewMode) => void;
  onNavigate: (path: string) => void;
  onClose: () => void;
  handlers: PaneHandlers;
  paneId: number;
}) {
  const t = useT();
  const segs = splitPathSegments(path);
  // 右键落在哪个分段上（null=空白处）；菜单关闭时复位
  const [segmentTarget, setSegmentTarget] = useState<string | null>(null);
  const [termOpen, setTermOpen] = useState(false);
  const seg = splitPathSegments(segmentTarget ?? path).at(-1);
  /** v0.34 Windows 原生拖放接管（dragDropEnabled）后 HTML5 dragover/drop 不再触发：
   *  窗格头交换改由指针事件驱动，并合成同一套 DragEvent 链交给 App 的 window 监听
   *  （dragstart → dragover → drop → dragend，与 e2e 用例同构），分流/高亮/交换逻辑零改动。
   *  仅在原生拖出可用（真实 Windows 应用）时启用；macOS / 浏览器照旧走真 HTML5 拖拽。 */
  const swapPtr = useRef<{ x: number; y: number; active: boolean; dt: DataTransfer } | null>(null);
  /** 合成 dragstart 派发期间置位：onDragStart 据此放行（真 HTML5 拖拽才拦） */
  const synthRef = useRef(false);
  const dragEv = (type: string, dt: DataTransfer, x?: number, y?: number) =>
    new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y });
  /** v0.44.0 面包屑溢出时贴右显示：分屏窄窗格里优先保留当前目录名（尾段），
   *  路径变化或窗格宽度变化时把容器滚到末尾（overflow-hidden 仍可程序滚动） */
  const crumbsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = crumbsRef.current;
    if (!el) return;
    const toEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    toEnd();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [path]);
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) {
          setSegmentTarget(null);
          setTermOpen(false);
        }
      }}
    >
      <ContextMenuTrigger asChild>
        <div
          data-pane-head={paneId}
          draggable
          onDragStart={(e) => {
            // 视图切换/关闭钮的按压意图是点击，不发起窗格拖拽
            if ((e.target as HTMLElement).closest("[data-view-switch],[data-panehead-close]")) {
              e.preventDefault();
              return;
            }
            // Windows 原生模式：阻止真 HTML5 拖拽（投放事件到不了页面），交给下方指针链；
            // 指针链合成的 dragstart 走到这里时 synthRef 已置位，照常写入标记数据
            if (canNativeDragOut() && !synthRef.current) {
              e.preventDefault();
              return;
            }
            e.dataTransfer.setData(PANE_SWAP_DND_TYPE, String(paneId));
            e.dataTransfer.setData("text/plain", path);
            e.dataTransfer.effectAllowed = "move";
          }}
          onPointerDown={(e) => {
            if (!canNativeDragOut() || e.button !== 0) return;
            if ((e.target as HTMLElement).closest("[data-view-switch],[data-panehead-close]")) return;
            // 此时不捕获指针：捕获会把 click 目标改成窗格头，面包屑分段点击失效；
            // 超过拖动阈值真正开始拖拽时再捕获
            swapPtr.current = { x: e.clientX, y: e.clientY, active: false, dt: new DataTransfer() };
          }}
          onPointerMove={(e) => {
            const s = swapPtr.current;
            if (!s) return;
            if (!s.active) {
              if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return;
              s.active = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              synthRef.current = true;
              try {
                e.currentTarget.dispatchEvent(dragEv("dragstart", s.dt));
              } finally {
                synthRef.current = false;
              }
            }
            window.dispatchEvent(dragEv("dragover", s.dt, e.clientX, e.clientY));
          }}
          onPointerUp={(e) => {
            const s = swapPtr.current;
            swapPtr.current = null;
            if (!s?.active) return;
            e.currentTarget.releasePointerCapture(e.pointerId);
            window.dispatchEvent(dragEv("drop", s.dt, e.clientX, e.clientY));
            e.currentTarget.dispatchEvent(dragEv("dragend", s.dt, e.clientX, e.clientY));
          }}
          onPointerCancel={(e) => {
            const s = swapPtr.current;
            swapPtr.current = null;
            if (!s?.active) return;
            e.currentTarget.releasePointerCapture(e.pointerId);
            e.currentTarget.dispatchEvent(dragEv("dragend", s.dt));
          }}
          className={cn(
            "relative flex h-7 shrink-0 items-center gap-0.5 border-b bg-sidebar px-1.5 text-xs select-none",
            // v0.61 多窗格时活动窗格 = 路径栏底部 2px 强调色下划线（向右渐隐）。
            // 取代列表四边的 1px inset ring：围合描边像输入框，双窗格里还会只剩左+下两条边。
            // 单窗格没有歧义，不画线（与 closable/multiPane 同一来源）。
            "after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-linear-to-r after:from-primary after:to-primary/30 after:opacity-0 after:content-[''] after:[transition:opacity_var(--rdir-anim-dur)_linear]",
            isActive ? "text-foreground" : "text-muted-foreground",
            isActive && multiPane && "after:opacity-100",
            swapActive && "opacity-60",
            swapOver && "bg-primary/10",
          )}
          onContextMenu={(e) => {
            // 右键落在分段上记录该层路径，其余（padding/空白/按钮）清空。
            // 挂在根节点：padding 区的右键不经过面包屑容器，挂里面会残留上次状态
            setSegmentTarget(
              (e.target as HTMLElement).closest("[data-panehead-seg]")?.getAttribute("data-panehead-seg") ?? null,
            );
          }}
        >
          <div ref={crumbsRef} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
            {segs.map((s, i) => (
              <Fragment key={`${s.target}:${i}`}>
                {i > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" />}
                <button
                  type="button"
                  data-panehead-seg={s.target}
                  title={s.target}
                  onClick={() => onNavigate(s.target)}
                  className={cn(
                    "shrink-0 cursor-default rounded px-1 py-0.5 text-[11px] leading-none transition-colors hover:bg-muted",
                    i === 0
                      ? "font-medium text-primary hover:text-primary"
                      : "hover:text-foreground",
                  )}
                >
                  {/* v0.44.0 block：非 flex 按钮内的行内 span 上 max-width 不生效，长段从不截断 */}
                  <span className="block max-w-40 truncate">{s.label}</span>
                </button>
              </Fragment>
            ))}
          </div>
          {/* v0.27 视图切换（详情/大图标/树形，访达式段钮）；v0.67 画廊并入大图标（图片自动出缩略图） */}
          <div
            className="mr-1 flex shrink-0 items-center gap-0.5 rounded-md border border-transparent p-0.5"
            role="group"
            aria-label={t("视图模式")}
            data-view-switch=""
          >
            {(
              [
                ["details", <List key="l" className="h-3.5 w-3.5" />, t("详情列表")],
                ["icons", <LayoutGrid key="g" className="h-3.5 w-3.5" />, t("大图标")],
                ["tree", <ListTree key="t" className="h-3.5 w-3.5" />, t("树形列表")],
              ] as [ViewMode, React.ReactNode, string][]
            ).map(([mode, icon, label]) => (
              <button
                key={mode}
                type="button"
                title={t("{label}（Alt+{n}）", {
                  label,
                  n: mode === "details" ? 1 : mode === "icons" ? 2 : 3,
                })}
                aria-pressed={viewMode === mode}
                data-view-mode={mode}
                onClick={(e) => {
                  e.stopPropagation();
                  onViewModeChange(mode);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                className={cn(
                  "rounded p-0.5 transition-colors",
                  viewMode === mode
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {icon}
              </button>
            ))}
          </div>
          {multiPane && (
            <button
              type="button"
              title={t("关闭窗格")}
              data-panehead-close=""
              onClick={onClose}
              className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-48" collisionPadding={10}>
        {segmentTarget && seg && (
          <>
            <ContextMenuItem onClick={() => h.onMiddleOpen(paneId, segmentTarget)}>
              <SquarePlus className="mr-2 h-4 w-4" /> {t("在新标签页打开「{label}」", { label: seg.label })}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => h.onCopyPath(segmentTarget)}>
              <Copy className="mr-2 h-4 w-4" /> {t("复制此层级路径")}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem onClick={() => h.onCopyPath(path)}>
          <Copy className="mr-2 h-4 w-4" /> {t("复制窗格路径")}
        </ContextMenuItem>
        {h.pluginTerminal && h.shells.length > 0 && (
          <>
            <MenuGroup
              id="terminal"
              label={t("在此窗格打开终端")}
              icon={<TerminalSquare className="mr-2 h-4 w-4" />}
              expanded={termOpen}
              onToggle={() => setTermOpen((v) => !v)}
            >
              {h.shells.map((sh) => (
                <ContextMenuItem
                  key={sh.id}
                  disabled={!sh.detected}
                  onClick={() => h.onOpenTerminal(sh.id, path)}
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
        )}
        {!hasScheme(path) && (
          <ContextMenuItem onClick={() => h.onPropertiesDir(path)}>
            <Info className="mr-2 h-4 w-4" /> {t("属性（当前目录）")}
          </ContextMenuItem>
        )}
        {multiPane && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={onClose}>
              <X className="mr-2 h-4 w-4" /> {t("关闭窗格")}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

// memo：App 层的 handlers 已 useMemo 稳定，传输进度等无关状态更新不再重渲染窗格
// （否则每次 App 渲染都会重建 FileList 的全部内联回调与每行右键菜单子树）。
const PaneView = memo(function PaneView({
  pane,
  showHidden,
  showExtensions,
  showProperties,
  renaming,
  isActive,
  dragOver,
  dragDir,
  canPaste,
  cutPaths,
  fileTags,
  tagScheme,
  tags,
  tagNames,
  onRenameTag,
  customQuick,
  onOpenTagFile,
  onExitTag,
  highlight,
  diffMarks,
  linkBadge,
  compareBase,
  paneSwap,
  handlers,
}: {
  pane: PaneState;
  showHidden: boolean;
  /** v0.14 显示文件扩展名 */
  showExtensions: boolean;
  /** 多窗格时给活动窗格加立体感描边（单窗格不需要） */
  highlight: boolean;
  showProperties: boolean;
  renaming: RenameState | null;
  isActive: boolean;
  dragOver: { targetPaneId: number; op: "copy" | "move" } | null;
  /** 原生拖拽悬停在本窗格某个目录条目上（窗格 id + 目录路径），驱动投放高亮 */
  dragDir: { paneId: number; path: string } | null;
  canPaste: boolean;
  /** v0.52 剪切置灰：剪贴板 op=cut 的路径集合（空 = 无剪切；copy 覆盖即解除） */
  cutPaths?: Set<string>;
  fileTags: FileTags;
  /** v0.52 标签方案：详情列表的标签标记样式（仅详情列表生效） */
  tagScheme: TagScheme;
  /** 全量标签 = 预设 + 自定义（v0.28.0） */
  tags: TagDef[];
  tagNames: TagNames;
  onRenameTag: (tagId: string, label: string) => void;
  customQuick: string[];
  onOpenTagFile: (path: string) => void;
  onExitTag: (paneId: number) => void;
  /** v0.18 同步比对标注入（窗格不在比对层时为 undefined） */
  diffMarks?: DiffMarkMap;
  linkBadge?: LinkSide;
  /** v0.19 文本比较基准（跨窗格全局状态） */
  compareBase?: { path: string; name: string } | null;
  /** v0.30 窗格交换拖拽会话（非 null 时必有 source 正被拖动） */
  paneSwap: PaneSwapDrag | null;
  handlers: PaneHandlers;
}) {
  const t = useT();
  const h = handlers;
  const showingTag = pane.tagId ?? null;
  // Git 视图只在「绑定目录仍是当前目录」时渲染：绕过 patchPane 的导航改了 path 即自动失效
  const gitPane =
    pane.gitView && sameRepoPath(pane.gitView.path, pane.path) ? pane.gitView : null;
  const swapActive = paneSwap?.source === pane.id;
  const swapTargeted =
    paneSwap !== null && paneSwap.target === pane.id && paneSwap.source !== pane.id;
  const dropZone = swapTargeted && paneSwap ? paneSwap.zone : null;
  // v0.73：中心区域保留整窗格描边+「交换到此处」徽标；四边显示白色半透明半窗格虚拟框
  const swapOver = dropZone === "center";
  const dockEdge =
    dropZone === "left" || dropZone === "right" || dropZone === "top" || dropZone === "bottom"
      ? dropZone
      : null;
  return (
    <div
      // 独立属性而非复用 data-pane-id：后者在 FileList/IconGrid 根上挂有侧键等
      // 行为且被 e2e 按 .first() 定位，外层再挂同名属性会改变既有定位语义
      data-pane-swap-root={pane.id}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 flex-col bg-background transition-shadow",
        // 活动态只由 PaneHead 下划线表达，整窗格不再加投影/位移（A 方案）
        swapOver && "shadow-[inset_0_0_0_2px_color-mix(in_oklch,var(--primary)_75%,transparent)]",
      )}
    >
      {swapOver && (
        <div className="pointer-events-none absolute inset-x-0 top-7 z-20 flex justify-center">
          <div className="flex items-center gap-1 rounded-md border bg-popover px-2 py-0.5 text-xs font-medium text-primary shadow-elevate">
            <ArrowLeftRight className="h-3 w-3" /> {t("交换到此处")}
          </div>
        </div>
      )}
      {dockEdge && (
        <div
          data-pane-dock-preview={dockEdge}
          aria-hidden="true"
          className={cn(
            // 白色半透明虚拟框：预示松手后源窗格将占据目标窗格的这半边
            "pointer-events-none absolute z-20 rounded-lg border-2 border-white/80 bg-white/20 shadow-[0_0_0_1px_rgba(0,0,0,0.18),0_6px_18px_rgba(0,0,0,0.16)]",
            dockEdge === "left" && "inset-y-1 left-1 w-[calc(50%-6px)]",
            dockEdge === "right" && "inset-y-1 right-1 w-[calc(50%-6px)]",
            dockEdge === "top" && "inset-x-1 top-1 h-[calc(50%-6px)]",
            dockEdge === "bottom" && "inset-x-1 bottom-1 h-[calc(50%-6px)]",
          )}
        />
      )}
      {pane.loading && !gitPane && !pane.sftpPrompt && (
        <div className="absolute inset-x-0 top-0 z-10 flex h-6 items-center justify-center gap-2 bg-background/80 text-xs text-muted-foreground backdrop-blur-sm">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("正在加载…")}
        </div>
      )}
      {gitPane ? (
        // v0.66 Git 虚拟视图：窗格 path 仍是真实仓库目录，视图自己拉 git 状态；
        // 窗格头 / 列表不渲染（头部由 GitView 自带：分支、同步、返回）
        <GitView
          root={pane.path}
          initialView={gitPane.view}
          focus={gitPane.focus}
          focusKey={gitPane.focusAt}
          refreshKey={pane.refreshKey}
          host={h.gitViewHost}
          onExit={() => h.onGitViewExit(pane.id)}
          onViewChange={(view) => h.onGitViewChange(pane.id, view)}
          onBranchDialogChange={h.onGitBranchDialog}
        />
      ) : showingTag ? (
        <TagView
          tagId={showingTag}
          fileTags={fileTags}
          tags={tags}
          tagNames={tagNames}
          currentPath={pane.path}
          showExtensions={showExtensions}
          onOpen={onOpenTagFile}
          onOpenFile={h.onOpenFile}
          onReveal={h.onRevealPath}
          onToggleTag={h.onToggleTag}
          onCopyPath={h.onCopyPath}
          onToggleQuick={h.onToggleQuick}
          onRename={h.onTagRename}
          aliases={h.entryAliases}
          customQuick={customQuick}
          onExit={() => onExitTag(pane.id)}
        />
      ) : (
        <>
          <PaneHead
            path={pane.path}
            isActive={isActive}
            multiPane={highlight}
            viewMode={pane.viewMode}
            swapActive={swapActive}
            swapOver={swapOver}
            onViewModeChange={(mode) => h.onViewModeChange(pane.id, mode)}
            onNavigate={(p) => h.onNavigatePane(pane.id, p)}
            onClose={() => h.onClosePane(pane.id)}
            handlers={h}
            paneId={pane.id}
          />
          {pane.sftpPrompt ? (
            <SftpConnectPromptView
              prompt={pane.sftpPrompt}
              path={pane.path}
              loading={pane.loading}
              onConnect={() => h.onSftpConnect(pane.id)}
              onDismiss={() => h.onSftpDismiss(pane.id)}
            />
          ) : pane.viewMode === "details" ? (
          <FileList
        paneId={pane.id}
        entries={pane.entries}
        sortKey={pane.sortKey}
        sortDir={pane.sortDir}
        onSort={(key) => h.onSort(pane.id, key)}
        selection={pane.selection}
        onSelect={(e, a) => h.onSelect(pane.id, e, a)}
        onSelectRange={(paths) => h.onSelectRange(pane.id, paths)}
        onClearSelection={() => h.onClearSelection(pane.id)}
        onOpen={(e) => h.onOpen(pane.id, e)}
        onMiddleOpen={(p) => h.onMiddleOpen(pane.id, p)}
        currentDir={pane.path}
        pluginOpener={h.pluginOpener}
        pluginTerminal={h.pluginTerminal}
        openers={h.openers}
        shells={h.shells}
        vscodeDetected={h.vscodeDetected}
        gitTools={h.gitTools}
        pluginGit={h.pluginGit}
        onGitAction={h.onGitAction}
        quickTools={h.quickTools}
        onOpenWith={(toolId, p) => h.onOpenWith(toolId, p)}
        elevated={h.elevated}
        onRunAsAdmin={h.onRunAsAdmin}
        onOpenTerminal={(shellId, p) => h.onOpenTerminal(shellId, p)}
        onOpenVscode={h.onOpenVscode}
        onOpenGitTool={h.onOpenGitTool}
        onOpenQuickTool={h.onOpenQuickTool}
        onConfigureQuickTools={h.onConfigureQuickTools}
        onAddCustomOpener={h.onAddCustomOpener}
        onCopy={(p) => h.onCopy(pane.id, p)}
        onCut={(p) => h.onCut(pane.id, p)}
        onDelete={(p) => h.onDelete(pane.id, p)}
        onRename={(e) => h.onRename(pane.id, e)}
        onBatchRename={h.onBatchRename}
        onCopyPath={h.onCopyPath}
        onRefresh={() => h.onRefresh(pane.id)}
        onDropPaths={(src, paths, op, target) => h.onDropPaths(src, paths, op, target)}
        onDragOverChange={h.onDragOverChange}
        onDropTag={h.onDropTag}
        onTagHover={h.onTagHover}
        onNewFolder={() => h.onNewFolder(pane.id)}
        onNewFile={() => h.onNewFile(pane.id)}
        onShareDir={(dir) => h.onShareDir(dir)}
        onPaste={() => h.onPaste(pane.id)}
        canPaste={canPaste}
        cutPaths={cutPaths}
        onUndo={h.onUndo}
        onRedo={h.onRedo}
        canUndo={h.canUndo}
        canRedo={h.canRedo}
        onSelectAll={() => h.onSelectAll(pane.id)}
        onInvertSelection={() => h.onInvertSelection(pane.id)}
        fileTags={fileTags}
        tagScheme={tagScheme}
        tags={tags}
        tagNames={tagNames}
        onRenameTag={onRenameTag}
        customQuick={customQuick}
        onToggleTag={h.onToggleTag}
        onToggleQuick={h.onToggleQuick}
        dragTarget={dragOver?.targetPaneId === pane.id}
        dragOp={dragOver?.targetPaneId === pane.id ? dragOver.op : "copy"}
        dragDir={dragDir?.paneId === pane.id ? dragDir.path : null}
        showHidden={showHidden}
        showExtensions={showExtensions}
        renaming={renaming}
        onRenameCommit={h.onRenameCommit}
        onRenameCancel={h.onRenameCancel}
        onActivate={() => h.onActivate(pane.id)}
        zoom={pane.zoom}
        onZoomChange={(z) => h.onZoomChange(pane.id, z)}
        onBack={h.onBack}
        onForward={h.onForward}
        onCompress={(paths, fmt) => h.onCompress(pane.id, paths, fmt)}
        onExtract={(paths, mode) => h.onExtract(pane.id, paths, mode)}
        onCreateShortcuts={h.onCreateShortcuts}
        menuCfg={h.menuCfg}
        onProperties={h.onProperties}
        onCheckLock={h.onCheckLock}
        onBrowseArchive={h.onBrowseArchive ? (entry) => h.onBrowseArchive?.(pane.id, entry) : undefined}
        onPropertiesDir={h.onPropertiesDir}
        onDiff={h.onDiff}
        onSyncDiff={h.onSyncDiff}
        compareBase={compareBase}
        onSetCompareBase={h.onSetCompareBase}
        onCompareWithBase={h.onCompareWithBase}
        onComparePick={h.onComparePick}
        onCompareSelected={h.onCompareSelected}
        onViewPatch={h.onViewPatch}
        diffMarks={diffMarks}
          linkBadge={linkBadge}
        />
          ) : pane.viewMode === "tree" ? (
          <FileTreeList
        paneId={pane.id}
        entries={pane.entries}
        refreshKey={pane.refreshKey}
        tagScheme={tagScheme}
        sortKey={pane.sortKey}
        sortDir={pane.sortDir}
        selection={pane.selection}
        onSelect={(e, a) => h.onSelect(pane.id, e, a)}
        onSelectRange={(paths) => h.onSelectRange(pane.id, paths)}
        onClearSelection={() => h.onClearSelection(pane.id)}
        onOpen={(e) => h.onOpen(pane.id, e)}
        onMiddleOpen={(p) => h.onMiddleOpen(pane.id, p)}
        currentDir={pane.path}
        pluginOpener={h.pluginOpener}
        pluginTerminal={h.pluginTerminal}
        openers={h.openers}
        shells={h.shells}
        vscodeDetected={h.vscodeDetected}
        gitTools={h.gitTools}
        pluginGit={h.pluginGit}
        onGitAction={h.onGitAction}
        quickTools={h.quickTools}
        onOpenWith={(toolId, p) => h.onOpenWith(toolId, p)}
        elevated={h.elevated}
        onRunAsAdmin={h.onRunAsAdmin}
        onOpenTerminal={(shellId, p) => h.onOpenTerminal(shellId, p)}
        onOpenVscode={h.onOpenVscode}
        onOpenGitTool={h.onOpenGitTool}
        onOpenQuickTool={h.onOpenQuickTool}
        onConfigureQuickTools={h.onConfigureQuickTools}
        onAddCustomOpener={h.onAddCustomOpener}
        onCopy={(p) => h.onCopy(pane.id, p)}
        onCut={(p) => h.onCut(pane.id, p)}
        onDelete={(p) => h.onDelete(pane.id, p)}
        onRename={(e) => h.onRename(pane.id, e)}
        onBatchRename={h.onBatchRename}
        onCopyPath={h.onCopyPath}
        onRefresh={() => h.onRefresh(pane.id)}
        onDropPaths={(src, paths, op, target) => h.onDropPaths(src, paths, op, target)}
        onDragOverChange={h.onDragOverChange}
        onDropTag={h.onDropTag}
        onTagHover={h.onTagHover}
        onNewFolder={() => h.onNewFolder(pane.id)}
        onNewFile={() => h.onNewFile(pane.id)}
        onShareDir={(dir) => h.onShareDir(dir)}
        onPaste={(dir) => h.onPaste(pane.id, dir)}
        canPaste={canPaste}
        cutPaths={cutPaths}
        onUndo={h.onUndo}
        onRedo={h.onRedo}
        canUndo={h.canUndo}
        canRedo={h.canRedo}
        onSelectAll={() => h.onSelectAll(pane.id)}
        onInvertSelection={() => h.onInvertSelection(pane.id)}
        fileTags={fileTags}
        tags={tags}
        tagNames={tagNames}
        customQuick={customQuick}
        onToggleTag={h.onToggleTag}
        onToggleQuick={h.onToggleQuick}
        dragTarget={dragOver?.targetPaneId === pane.id}
        dragOp={dragOver?.targetPaneId === pane.id ? dragOver.op : "copy"}
        dragDir={dragDir?.paneId === pane.id ? dragDir.path : null}
        showHidden={showHidden}
        showExtensions={showExtensions}
        renaming={renaming}
        onRenameCommit={h.onRenameCommit}
        onRenameCancel={h.onRenameCancel}
        onActivate={() => h.onActivate(pane.id)}
        zoom={pane.zoom}
        onZoomChange={(z) => h.onZoomChange(pane.id, z)}
        onBack={h.onBack}
        onForward={h.onForward}
        onCompress={(paths, fmt) => h.onCompress(pane.id, paths, fmt)}
        onExtract={(paths, mode) => h.onExtract(pane.id, paths, mode)}
        onCreateShortcuts={h.onCreateShortcuts}
        menuCfg={h.menuCfg}
        onProperties={h.onProperties}
        onCheckLock={h.onCheckLock}
        onBrowseArchive={h.onBrowseArchive ? (entry) => h.onBrowseArchive?.(pane.id, entry) : undefined}
        onPropertiesDir={h.onPropertiesDir}
        onDiff={h.onDiff}
        onSyncDiff={h.onSyncDiff}
        compareBase={compareBase}
        onSetCompareBase={h.onSetCompareBase}
        onCompareWithBase={h.onCompareWithBase}
        onComparePick={h.onComparePick}
        onCompareSelected={h.onCompareSelected}
        onViewPatch={h.onViewPatch}
        diffMarks={diffMarks}
          linkBadge={linkBadge}
        />
          ) : (
          <IconGrid
            paneId={pane.id}
            iconSize={pane.iconSize}
            onIconSizeChange={(size) => h.onIconSizeChange(pane.id, size)}
            entries={pane.entries}
            sortKey={pane.sortKey}
            sortDir={pane.sortDir}
            onSort={(key) => h.onSort(pane.id, key)}
            selection={pane.selection}
            onSelect={(e, a) => h.onSelect(pane.id, e, a)}
            onSelectRange={(paths) => h.onSelectRange(pane.id, paths)}
            onClearSelection={() => h.onClearSelection(pane.id)}
            onOpen={(e) => h.onOpen(pane.id, e)}
            onPreviewImage={
              h.onPreviewImage ? (e) => h.onPreviewImage?.(pane.id, e) : undefined
            }
            onMiddleOpen={(p) => h.onMiddleOpen(pane.id, p)}
            onCopy={(p) => h.onCopy(pane.id, p)}
            onCut={(p) => h.onCut(pane.id, p)}
            onDelete={(p) => h.onDelete(pane.id, p)}
            onRename={(e) => h.onRename(pane.id, e)}
        onBatchRename={h.onBatchRename}
            onRenameCommit={h.onRenameCommit}
            onRenameCancel={h.onRenameCancel}
            onCopyPath={h.onCopyPath}
            onRefresh={() => h.onRefresh(pane.id)}
            onShareDir={(dir) => h.onShareDir(dir)}
            onDropPaths={(src, paths, op, target) => h.onDropPaths(src, paths, op, target)}
            onDropIntoDir={(paths, op, dir) => h.onDropIntoDir(pane.id, paths, op, dir)}
            onDragOverChange={h.onDragOverChange}
            onDropTag={h.onDropTag}
            onTagHover={h.onTagHover}
            onNewFolder={() => h.onNewFolder(pane.id)}
            onNewFile={() => h.onNewFile(pane.id)}
            onPaste={() => h.onPaste(pane.id)}
            canPaste={canPaste}
            cutPaths={cutPaths}
            onUndo={h.onUndo}
            onRedo={h.onRedo}
            canUndo={h.canUndo}
            canRedo={h.canRedo}
            onSelectAll={() => h.onSelectAll(pane.id)}
            onInvertSelection={() => h.onInvertSelection(pane.id)}
            fileTags={fileTags}
            tags={tags}
            tagNames={tagNames}
            customQuick={customQuick}
            onToggleTag={h.onToggleTag}
            onToggleQuick={h.onToggleQuick}
            currentDir={pane.path}
            pluginOpener={h.pluginOpener}
            pluginTerminal={h.pluginTerminal}
            openers={h.openers}
            shells={h.shells}
            vscodeDetected={h.vscodeDetected}
            gitTools={h.gitTools}
        pluginGit={h.pluginGit}
        onGitAction={h.onGitAction}
            quickTools={h.quickTools}
            onOpenWith={(toolId, p) => h.onOpenWith(toolId, p)}
            elevated={h.elevated}
            onRunAsAdmin={h.onRunAsAdmin}
            onOpenTerminal={(shellId, p) => h.onOpenTerminal(shellId, p)}
            onOpenVscode={h.onOpenVscode}
            onOpenGitTool={h.onOpenGitTool}
            onOpenQuickTool={h.onOpenQuickTool}
            onConfigureQuickTools={h.onConfigureQuickTools}
            onAddCustomOpener={h.onAddCustomOpener}
            dragTarget={dragOver?.targetPaneId === pane.id}
            dragOp={dragOver?.targetPaneId === pane.id ? dragOver.op : "copy"}
            dragDir={dragDir?.paneId === pane.id ? dragDir.path : null}
            showHidden={showHidden}
            showExtensions={showExtensions}
            renaming={renaming}
            onActivate={() => h.onActivate(pane.id)}
            zoom={pane.zoom}
            onBack={h.onBack}
            onForward={h.onForward}
            onSyncDiff={h.onSyncDiff}
            onCompress={(paths, fmt) => h.onCompress(pane.id, paths, fmt)}
            onExtract={(paths, mode) => h.onExtract(pane.id, paths, mode)}
            onCreateShortcuts={h.onCreateShortcuts}
            menuCfg={h.menuCfg}
            onProperties={h.onProperties}
        onCheckLock={h.onCheckLock}
        onBrowseArchive={h.onBrowseArchive ? (entry) => h.onBrowseArchive?.(pane.id, entry) : undefined}
            onPropertiesDir={h.onPropertiesDir}
            onDiff={h.onDiff}
            compareBase={compareBase}
            onSetCompareBase={h.onSetCompareBase}
            onCompareWithBase={h.onCompareWithBase}
            onComparePick={h.onComparePick}
            onCompareSelected={h.onCompareSelected}
            onViewPatch={h.onViewPatch}
            iconPositions={h.iconPositions[pane.path] ?? {}}
            onSetIconPosition={(name, slot) => h.onSetIconPosition(pane.path, name, slot)}
            onClearIconPositions={() => h.onClearIconPositions(pane.path)}
            autoArrange={h.autoArrangeDirs.includes(pane.path)}
            onToggleAutoArrange={() => h.onToggleAutoArrange(pane.path)}
            linkBadge={linkBadge}
          />
          )}
        </>
      )}
      {showProperties && !pane.sftpPrompt && <PropertiesBar entries={pane.entries} selection={pane.selection} />}
    </div>
  );
});

function SplitDivider({
  dir,
  ratio,
  splitId,
  onRatioChange,
}: {
  dir: SplitDir;
  ratio: number;
  splitId: number;
  onRatioChange: (splitId: number, ratio: number) => void;
}) {
  const t = useT();
  const [drag, setDrag] = useState<{
    startPos: number;
    size: number;
    startRatio: number;
    dir: SplitDir;
  } | null>(null);

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: MouseEvent) => {
      const pos = drag.dir === "row" ? e.clientX : e.clientY;
      const delta = pos - drag.startPos;
      onRatioChange(splitId, drag.startRatio + delta / drag.size);
    };
    const onUp = () => setDrag(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [drag, splitId, onRatioChange]);

  return (
    <div
      onMouseDown={(e) => {
        e.preventDefault();
        const parent = e.currentTarget.parentElement;
        if (!parent) return;
        const size = dir === "row" ? parent.clientWidth : parent.clientHeight;
        setDrag({
          startPos: dir === "row" ? e.clientX : e.clientY,
          size: Math.max(size, 1),
          startRatio: ratio,
          dir,
        });
      }}
      className={cn(
        "z-10 shrink-0 bg-border transition-colors hover:bg-primary/40 active:bg-primary/60",
        dir === "row"
          ? "w-1 cursor-col-resize"
          : "h-1 cursor-row-resize",
      )}
      title={t("拖拽调整分割比例")}
    />
  );
}

export function SplitView({
  node,
  panes,
  activePaneId,
  showHidden,
  showExtensions,
  showProperties,
  canPaste,
  cutPaths,
  renaming,
  dragOver,
  dragDir,
  fileTags,
  tagScheme,
  tags,
  tagNames,
  onRenameTag,
  customQuick,
  onOpenTagFile,
  onExitTag,
  highlight,
  diffMarksByPane,
  linkBadgeByPane,
  compareBase,
  paneSwap,
  handlers,
}: {
  node: PaneNode;
  panes: Record<number, PaneState>;
  activePaneId: number;
  showHidden: boolean;
  showExtensions: boolean;
  showProperties: boolean;
  canPaste: boolean;
  /** v0.52 剪切置灰：剪贴板 op=cut 的路径集合（空 = 无剪切；copy 覆盖即解除） */
  cutPaths?: Set<string>;
  renaming: RenameState | null;
  dragOver: { targetPaneId: number; op: "copy" | "move" } | null;
  /** 原生拖拽悬停的目录条目（窗格 id + 目录路径），驱动投放高亮 */
  dragDir: { paneId: number; path: string } | null;
  fileTags: FileTags;
  /** v0.52 标签方案：详情列表的标签标记样式（仅详情列表生效） */
  tagScheme: TagScheme;
  /** 全量标签 = 预设 + 自定义（v0.28.0） */
  tags: TagDef[];
  tagNames: TagNames;
  onRenameTag: (tagId: string, label: string) => void;
  customQuick: string[];
  onOpenTagFile: (path: string) => void;
  onExitTag: (paneId: number) => void;
  highlight: boolean;
  /** v0.18 同步比对：窗格 → 行内标注 / 表头链接方位标识 */
  diffMarksByPane?: Record<number, DiffMarkMap>;
  linkBadgeByPane?: Record<number, LinkSide>;
  /** v0.19 文本比较基准（跨窗格全局状态） */
  compareBase?: { path: string; name: string } | null;
  /** v0.30 窗格交换拖拽会话 */
  paneSwap: PaneSwapDrag | null;
  handlers: PaneHandlers;
}) {
  if (node.type === "pane") {
    const pane = panes[node.paneId];
    if (!pane) return null;
    return (
      <PaneView
        pane={pane}
        showHidden={showHidden}
        showExtensions={showExtensions}
        showProperties={showProperties}
        // 重命名按发起窗格隔离：renaming 本就带 paneId，但此前未过滤地下发给所有
        // PaneView——两窗格打开同一目录时，两侧行都按 path 命中，编辑框渲染两份、
        // 焦点竞争落到后挂载的窗格，表现为「在上窗格重命名，编辑框出现在下窗格」
        renaming={renaming?.paneId === pane.id ? renaming : null}
        isActive={pane.id === activePaneId}
        dragOver={dragOver}
        dragDir={dragDir}
        canPaste={canPaste}
        cutPaths={cutPaths}
        fileTags={fileTags}
        tagScheme={tagScheme}
        tags={tags}
        tagNames={tagNames}
        onRenameTag={onRenameTag}
        customQuick={customQuick}
        onOpenTagFile={onOpenTagFile}
        onExitTag={onExitTag}
        highlight={highlight}
        diffMarks={diffMarksByPane?.[node.paneId]}
        linkBadge={linkBadgeByPane?.[node.paneId]}
        compareBase={compareBase}
        paneSwap={paneSwap}
        handlers={handlers}
      />
    );
  }
  const isRow = node.dir === "row";
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1", isRow ? "flex-row" : "flex-col")}>
      <div
        className={cn("flex min-h-0 min-w-0", isRow ? "flex-1 flex-col" : "flex-1 flex-row")}
        style={{ flexGrow: node.ratio, flexBasis: 0 }}
      >
        <SplitView
          node={node.a}
          panes={panes}
          activePaneId={activePaneId}
          showHidden={showHidden}
          showExtensions={showExtensions}
          showProperties={showProperties}
          canPaste={canPaste}
          cutPaths={cutPaths}
          renaming={renaming}
          dragOver={dragOver}
          dragDir={dragDir}
          fileTags={fileTags}
          tagScheme={tagScheme}
          tags={tags}
          tagNames={tagNames}
          onRenameTag={onRenameTag}
          customQuick={customQuick}
          onOpenTagFile={onOpenTagFile}
          onExitTag={onExitTag}
          highlight={highlight}
          diffMarksByPane={diffMarksByPane}
          linkBadgeByPane={linkBadgeByPane}
          compareBase={compareBase}
          paneSwap={paneSwap}
          handlers={handlers}
        />
      </div>
      <SplitDivider
        dir={node.dir}
        ratio={node.ratio}
        splitId={node.id}
        onRatioChange={handlers.onRatioChange}
      />
      <div
        className={cn("flex min-h-0 min-w-0", isRow ? "flex-1 flex-col" : "flex-1 flex-row")}
        style={{ flexGrow: 1 - node.ratio, flexBasis: 0 }}
      >
        <SplitView
          node={node.b}
          panes={panes}
          activePaneId={activePaneId}
          showHidden={showHidden}
          showExtensions={showExtensions}
          showProperties={showProperties}
          canPaste={canPaste}
          cutPaths={cutPaths}
          renaming={renaming}
          dragOver={dragOver}
          dragDir={dragDir}
          fileTags={fileTags}
          tagScheme={tagScheme}
          tags={tags}
          tagNames={tagNames}
          onRenameTag={onRenameTag}
          customQuick={customQuick}
          onOpenTagFile={onOpenTagFile}
          onExitTag={onExitTag}
          highlight={highlight}
          diffMarksByPane={diffMarksByPane}
          linkBadgeByPane={linkBadgeByPane}
          compareBase={compareBase}
          paneSwap={paneSwap}
          handlers={handlers}
        />
      </div>
    </div>
  );
}
