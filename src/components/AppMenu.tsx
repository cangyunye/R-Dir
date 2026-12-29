import { useRef, useState } from "react";
import {
  ArrowLeftRight,
  BookOpen,
  Check,
  Clipboard,
  Command,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FileDiff,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCompare,
  Globe,
  Info,
  Keyboard,
  KeyRound,
  LayoutPanelLeft,
  LayoutPanelTop,
  Link2,
  Link2Off,
  Moon,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Pencil,
  Replace,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Search,
  Settings,
  Star,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Wrench,
  Redo2,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { ViewMode } from "@/lib/types";
import { ACTIONS, bindingOf, formatBinding } from "@/lib/keymap";
import { useT } from "@/lib/LanguageProvider";
import pkg from "../../package.json";

export interface AppMenuActions {
  // 文件
  onNewTab: () => void;
  onCloseTab: () => void;
  /** v0.34 主动保存会话布局（快捷键 saveSession） */
  onSaveSession: () => void;
  onQuit: () => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  // 编辑
  onUndo: () => void;
  canUndo: boolean;
  onRedo: () => void;
  canRedo: boolean;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  canPaste: boolean;
  onDuplicate: () => void;
  canDuplicate: boolean;
  onRename: () => void;
  canRename: boolean;
  onDelete: () => void;
  canDelete: boolean;
  onCopyPath: () => void;
  onToggleProperties: () => void;
  // 查看
  onToggleHidden: () => void;
  showHidden: boolean;
  onToggleExtensions: () => void;
  showExtensions: boolean;
  // v0.27 视图模式（当前活动窗格）
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleSearch: () => void;
  onRefresh: () => void;
  // 转到
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onHome: () => void;
  // 窗格
  onSplitRow: () => void;
  onSplitCol: () => void;
  onClosePane: () => void;
  canClosePane: boolean;
  onFocusNextPane: () => void;
  // 工具
  onOpenDiff: () => void;
  /** v0.18 同步比对（底部实时面板）：开启/断开链接 */
  onOpenSyncDiff: () => void;
  syncDiffActive: boolean;
  /** v0.19 Git Diff 粘贴导入 */
  onOpenGitDiff: () => void;
  /** v0.22.2 SFTP 主密钥（设置/解锁已保存密码） */
  onMasterKey: () => void;
  /** v0.29.0 添加 SFTP 服务器（弹出连接对话框） */
  onAddSftp: () => void;
  /** v0.31 服务器清单导出/导入（提供时才显示菜单项） */
  onExportServers?: () => void;
  onImportServers?: () => void;
  /** 标签收藏夹面板（提供时才显示菜单项，快捷键 openFavorites） */
  /** v0.52 批量改名（提供时才显示；对活动窗格的当前选中 / 目录模式打开） */
  onBatchRename?: () => void;
  onOpenFavorites?: () => void;
  // 帮助 / 右上角常驻
  onOpenSettings: () => void;
  /** v0.54 快捷键一览弹层（F1 同款；只读键位表） */
  onOpenHelp?: () => void;
  onCheckUpdate: () => void;
  onOpenRepo: () => void;
  /** 打开使用指南站点 */
  onOpenDocs: () => void;
  appName: string;
  appVersion: string;
  dark: boolean;
  onToggleTheme: () => void;
  /** 打开命令面板 */
  onOpenPalette: () => void;
  /** 键位版本号：自定义键位变化时递增，仅用于触发快捷键提示重渲染 */
  keymapVersion?: number;
  /** v0.41 预览一键开关（标题栏扳手右侧）：开 = 启用并展开预览拉门，点任意文件即预览；
   *  关 = 拉门整体隐藏。提供 onTogglePreview 才渲染按钮（单测/复用方零成本跳过） */
  previewOn?: boolean;
  onTogglePreview?: () => void;
  /** v0.44.0 左侧导航栏 展开 ⇄ 收起为图标栏（预览按钮左侧）；提供 onToggleSidebar 才渲染 */
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  /** 当前平台的 toggleSidebar 键位显示文案（如 Ctrl+E / ⌘E） */
  sidebarShortcut?: string;
  /** v0.71 顶栏 Git 按钮（设置齿轮左侧）：打开活动窗格目录的 Git 视图；Git 插件停用时不传 */
  onOpenGitView?: () => void;
  /** 当前仓库有未提交修改 → 按钮右上角显示琥珀色脏点（复用状态栏 gitBrief，不新增探测） */
  gitDirty?: boolean;
  /** 当前平台的 openGitView 键位显示文案（如 Ctrl+Shift+G） */
  gitShortcut?: string;
}

/** 菜单项右侧的快捷键提示（按当前平台显示已配置键位） */
function Shortcut({ id }: { id: string }) {
  const a = ACTIONS.find((x) => x.id === id);
  if (!a) return null;
  return (
    <span className="ml-auto pl-6 font-mono text-[10px] tabular-nums text-muted-foreground">
      {formatBinding(bindingOf(a))}
    </span>
  );
}

/** 图标槽：统一 16px 占位保证文字对齐；checked 场景由 Check 占位 */
function IconSlot({
  icon,
  checked,
}: {
  icon: React.ReactNode;
  checked?: boolean;
}) {
  if (checked !== undefined) {
    return <Check className={cn("mr-2 h-4 w-4", !checked && "opacity-0")} />;
  }
  return (
    <span className="mr-2 flex h-4 w-4 shrink-0 items-center justify-center [&_svg]:h-4 [&_svg]:w-4">
      {icon}
    </span>
  );
}

function Item({
  icon,
  label,
  shortcutId,
  disabled,
  danger,
  checked,
  onClick,
}: {
  icon: React.ReactNode;
  label: React.ReactNode;
  shortcutId?: string;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  onClick: () => void;
}) {
  return (
    <DropdownMenuItem
      disabled={disabled}
      // 包一层箭头函数：Radix 的 onClick 会把 MouseEvent 作为首参透传，
      // 直传可选参处理函数（如 onNewTab(path?)）会把事件对象误当参数（v0.23.0 修复）
      onClick={() => onClick()}
      className={danger ? "text-destructive focus:text-destructive" : undefined}
    >
      <IconSlot icon={icon} checked={checked} />
      {label}
      {shortcutId ? <Shortcut id={shortcutId} /> : null}
    </DropdownMenuItem>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <DropdownMenuLabel className="px-2 py-1 text-[10px] font-medium tracking-wide text-muted-foreground">
      {children}
    </DropdownMenuLabel>
  );
}

/**
 * 右上角常驻区：工具 ▾ / 设置 / 主题切换 / ⋮ 应用菜单。
 * v0.20 撤掉常驻菜单条后的完整功能入口：命令面板覆盖高频动作（Ctrl+K），
 * ⋮ 菜单平铺保留全部功能用于发现（原 MenuBar 七个下拉摊平为分组列表）。
 * v0.34「工具」分组（收藏夹 / 差异比对 / 同步比对 / Git Diff / SFTP 服务器与主密钥）
 * 从 ⋮ 长菜单底部提出来，独立成右上角扳手下拉钮——不用再滚到菜单最下方找。
 */
export function AppMenu(actions: AppMenuActions) {
  const [open, setOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const t = useT();
  // 主菜单「新建文件夹 / 新建文件 / 重命名」点击后置位：本菜单关闭时跳过
  // 回焦触发按钮，把焦点留给即将挂载的行内 RenameInput（见 onCloseAutoFocus）
  const suppressRefocusRef = useRef(false);
  return (
    <div className="flex items-center gap-0.5" data-keymap-version={actions.keymapVersion ?? 0}>
      <DropdownMenu open={toolsOpen} onOpenChange={setToolsOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            title={t("工具")}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Wrench className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[240px]">
          {actions.onOpenFavorites && (
            <Item icon={<Star />} label={t("收藏夹…")} shortcutId="openFavorites" onClick={actions.onOpenFavorites} />
          )}
          {actions.onBatchRename && (
            <Item icon={<Replace />} label={t("批量改名…")} onClick={actions.onBatchRename} />
          )}
          <Item icon={<GitCompare />} label={t("差异比对…")} onClick={actions.onOpenDiff} />
          <Item
            icon={actions.syncDiffActive ? <Link2Off /> : <Link2 />}
            label={actions.syncDiffActive ? t("断开同步比对") : t("同步比对")}
            onClick={actions.onOpenSyncDiff}
          />
          <Item icon={<FileDiff />} label={t("打开 Git Diff…")} onClick={actions.onOpenGitDiff} />
          <DropdownMenuSeparator />
          <Item icon={<Plus />} label={t("添加 SFTP 服务器…")} onClick={actions.onAddSftp} />
          {actions.onExportServers && (
            <Item icon={<Download />} label={t("导出服务器列表…")} onClick={actions.onExportServers} />
          )}
          {actions.onImportServers && (
            <Item icon={<Upload />} label={t("导入服务器列表…")} onClick={actions.onImportServers} />
          )}
          <Item icon={<KeyRound />} label={t("SFTP 主密钥…")} onClick={actions.onMasterKey} />
        </DropdownMenuContent>
      </DropdownMenu>
      {/* v0.44.0 左侧导航栏收放：收起为仅图标的窄栏（不完全隐藏），再点展开文字 */}
      {actions.onToggleSidebar && (
        <button
          data-testid="sidebar-app-toggle"
          onClick={actions.onToggleSidebar}
          aria-expanded={!actions.sidebarCollapsed}
          title={
            actions.sidebarCollapsed
              ? t("展开侧边栏（{key}）", { key: actions.sidebarShortcut ?? "" })
              : t("收起侧边栏（{key}）", { key: actions.sidebarShortcut ?? "" })
          }
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {actions.sidebarCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      )}
      {/* v0.41 预览一键开关：窗体级按钮（不属于任何标签/地址栏），点一下直接展开预览拉门，
          再点整体关闭；高亮 + aria-pressed 表达当前状态。文案复用既有词条 */}
      {actions.onTogglePreview && (
        <button
          data-testid="preview-app-toggle"
          onClick={actions.onTogglePreview}
          aria-pressed={!!actions.previewOn}
          title={actions.previewOn ? t("预览栏") : t("启用预览栏")}
          className={cn(
            "rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            actions.previewOn && "bg-accent text-accent-foreground",
          )}
        >
          <Eye className="h-4 w-4" />
        </button>
      )}
      {/* v0.71 Git 快速入口：从任何本地目录一键打开 Git 窗口（更改页）；仓库内有未提交
          修改时右上角亮琥珀色脏点。替代详情列表行首状态列（不再为每目录探测 git）。 */}
      {actions.onOpenGitView && (
        <button
          type="button"
          data-testid="git-app-toggle"
          data-git-dirty={actions.gitDirty ? "true" : undefined}
          onClick={actions.onOpenGitView}
          aria-label={t("打开 Git 窗口")}
          title={
            actions.gitShortcut
              ? t("打开 Git 窗口（{key}）", { key: actions.gitShortcut })
              : t("打开 Git 窗口")
          }
          className="relative rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <GitBranch className="h-4 w-4" />
          {actions.gitDirty && (
            <span
              data-git-dirty-dot=""
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500"
            />
          )}
        </button>
      )}
      <button
        onClick={actions.onOpenSettings}
        title={t("设置（快捷键录制）")}
        className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Settings className="h-4 w-4" />
      </button>
      <button
        onClick={actions.onToggleTheme}
        title={actions.dark ? t("切换到浅色主题") : t("切换到深色主题")}
        className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        {actions.dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>
      <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            title={t("应用菜单")}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-[300px]"
          // maxHeight 折算由 index.css 的 dropdown-menu-content 规则统一处理（同右键菜单）
          onCloseAutoFocus={(e) => {
            // 新建文件夹/新建文件/重命名点击后行内输入框即将持焦：跳过关菜单的
            // 「回焦触发按钮」——回焦晚 1-2 帧执行，会把输入框刚拿到的焦点抢走
            // （120ms 重试才夺回，可见地弹闪一下选区）。消费即复位。
            if (suppressRefocusRef.current) {
              suppressRefocusRef.current = false;
              e.preventDefault();
            }
          }}
        >
          <Item
            icon={<Command />}
            label={t("命令面板")}
            shortcutId="commandPalette"
            onClick={actions.onOpenPalette}
          />
          <DropdownMenuSeparator />

          <GroupLabel>{t("文件")}</GroupLabel>
          <Item icon={<Plus />} label={t("新建标签页")} shortcutId="newTab" onClick={actions.onNewTab} />
          <Item icon={<X />} label={t("关闭标签页")} shortcutId="closeTab" onClick={actions.onCloseTab} />
          <Item icon={<FolderPlus />} label={t("新建文件夹")} shortcutId="newFolder" onClick={() => { suppressRefocusRef.current = true; actions.onNewFolder(); }} />
          <Item icon={<FilePlus2 />} label={t("新建文件")} shortcutId="newFile" onClick={() => { suppressRefocusRef.current = true; actions.onNewFile(); }} />
          <DropdownMenuSeparator />
          <Item icon={<Save />} label={t("保存会话")} shortcutId="saveSession" onClick={actions.onSaveSession} />
          <Item icon={<X />} label={t("退出")} onClick={actions.onQuit} />

          <GroupLabel>{t("编辑")}</GroupLabel>
          <Item icon={<Undo2 />} label={t("撤销")} shortcutId="undo" disabled={!actions.canUndo} onClick={actions.onUndo} />
          <Item icon={<Redo2 />} label={t("重做")} shortcutId="redo" disabled={!actions.canRedo} onClick={actions.onRedo} />
          <DropdownMenuSeparator />
          <Item icon={<Copy />} label={t("复制")} shortcutId="copy" onClick={actions.onCopy} />
          <Item icon={<Scissors />} label={t("剪切")} shortcutId="cut" onClick={actions.onCut} />
          <Item icon={<Clipboard />} label={t("粘贴")} shortcutId="paste" disabled={!actions.canPaste} onClick={actions.onPaste} />
          <Item
            icon={<CopyPlus />}
            label={t("复制到当前目录")}
            shortcutId="duplicate"
            disabled={!actions.canDuplicate}
            onClick={actions.onDuplicate}
          />
          <DropdownMenuSeparator />
          <Item
            icon={<Pencil />}
            label={t("重命名")}
            shortcutId="rename"
            disabled={!actions.canRename}
            onClick={() => { suppressRefocusRef.current = true; actions.onRename(); }}
          />
          <Item
            icon={<Trash2 />}
            label={t("删除（回收站）")}
            shortcutId="delete"
            disabled={!actions.canDelete}
            danger
            onClick={actions.onDelete}
          />
          <Item icon={<Clipboard />} label={t("复制路径")} shortcutId="copyPath" onClick={actions.onCopyPath} />
          <Item icon={<Info />} label={t("属性栏")} shortcutId="properties" onClick={actions.onToggleProperties} />

          <GroupLabel>{t("查看")}</GroupLabel>
          <Item icon={null} label={t("显示隐藏文件")} shortcutId="toggleHidden" checked={actions.showHidden} onClick={actions.onToggleHidden} />
          <Item icon={null} label={t("显示文件扩展名")} checked={actions.showExtensions} onClick={actions.onToggleExtensions} />
          <Item icon={null} label={t("视图：详情列表")} shortcutId="viewDetails" checked={actions.viewMode === "details"} onClick={() => actions.onViewModeChange("details")} />
          <Item icon={null} label={t("视图：大图标")} shortcutId="viewIcons" checked={actions.viewMode === "icons"} onClick={() => actions.onViewModeChange("icons")} />
          <Item icon={null} label={t("视图：树形列表")} shortcutId="viewTree" checked={actions.viewMode === "tree"} onClick={() => actions.onViewModeChange("tree")} />
          <Item icon={<Search />} label={t("切换搜索面板")} shortcutId="focusSearch" onClick={actions.onToggleSearch} />
          <DropdownMenuSeparator />
          <Item icon={<RefreshCw />} label={t("刷新")} shortcutId="refresh" onClick={actions.onRefresh} />

          <GroupLabel>{t("转到")}</GroupLabel>
          <Item icon={<RotateCcw />} label={t("后退")} shortcutId="goBack" onClick={actions.onBack} />
          <Item icon={<RotateCw />} label={t("前进")} shortcutId="goForward" onClick={actions.onForward} />
          <Item icon={<FolderOpen />} label={t("上级目录")} shortcutId="goUp" onClick={actions.onUp} />
          <Item icon={<FolderOpen />} label={t("主目录")} shortcutId="goHome" onClick={actions.onHome} />

          <GroupLabel>{t("窗格")}</GroupLabel>
          <Item icon={<LayoutPanelLeft />} label={t("左右分屏")} shortcutId="splitRow" onClick={actions.onSplitRow} />
          <Item icon={<LayoutPanelTop />} label={t("上下分屏")} shortcutId="splitCol" onClick={actions.onSplitCol} />
          <Item
            icon={<PanelRightClose />}
            label={t("关闭当前窗格")}
            shortcutId="closePane"
            disabled={!actions.canClosePane}
            onClick={actions.onClosePane}
          />
          <Item icon={<ArrowLeftRight />} label={t("聚焦下一窗格")} shortcutId="focusNextPane" onClick={actions.onFocusNextPane} />

          {/* 「工具」分组已提出到右上角扳手下拉钮（v0.34），不再在此重复 */}

          <GroupLabel>{t("帮助")}</GroupLabel>
          <DropdownMenuLabel className="px-2 font-normal text-muted-foreground">
            {actions.appName}
          </DropdownMenuLabel>
          {actions.onOpenHelp && (
            <Item icon={<Keyboard />} label={t("快捷键一览")} shortcutId="openHelp" onClick={actions.onOpenHelp} />
          )}
          <Item icon={<Settings />} label={t("设置")} shortcutId="openSettings" onClick={actions.onOpenSettings} />
          <Item icon={<Download />} label={t("检查更新…")} onClick={actions.onCheckUpdate} />
          <Item icon={<BookOpen />} label={t("使用指南")} onClick={actions.onOpenDocs} />
          <Item icon={<Globe />} label={t("GitHub 仓库")} onClick={actions.onOpenRepo} />
          <Item icon={<Info />} label={t("版本 {ver}（Tauri 2 + React）", { ver: actions.appVersion || pkg.version })} disabled onClick={() => {}} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
