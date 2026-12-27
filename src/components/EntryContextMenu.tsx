/**
 * 条目级右键菜单内容（v0.27.0 从 FileList 行菜单抽出，FileList 与 IconGrid 共用）。
 *
 * 只含「单个条目」的菜单项；空白处菜单（新建/粘贴/全选/整理图标等）由各视图自带。
 * 展开态（MenuGroup 折叠组）由使用方持有 expandedMenu 状态传入，同一窗格内互斥展开。
 */
import {
  Activity,
  ArchiveRestore,
  ArrowLeftRight,
  Check,
  CheckSquare,
  Clipboard,
  Copy,
  Download,
  FileArchive,
  FileDiff,
  FilePlus2,
  FolderInput,
  FolderPlus,
  GitBranch,
  GitCompare,
  GitCommitHorizontal,
  Crosshair,
  ExternalLink,
  History,
  Info,
  ListTree,
  MonitorDown,
  Pencil,
  Plus,
  Replace,
  RefreshCw,
  Scissors,
  Share2,
  ShieldCheck,
  SquareCode,
  Star,
  TerminalSquare,
  Trash2,
  Tag as TagIcon,
  Undo2,
  Redo2,
  Link2,
  Upload,
} from "lucide-react";
import type { FileEntry } from "@/lib/types";
import type { FileTags, MenuConfig, TagNames } from "@/lib/persist";
import { TAG_DEFS, tagLabel, type TagDef } from "@/lib/persist";
import type { OpenerItem, ShellItem, GitToolItem, QuickToolItem } from "@/lib/openerApi";
import { isSftpPath, isHttpPath, isNfsPath } from "@/lib/sftp-path";
import { openersForEntry } from "@/lib/openers";
import { browsableArchiveOf, canOpenAsText, isArchiveExt } from "@/lib/filekind";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import { MenuGroup } from "@/components/MenuGroup";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/LanguageProvider";
import { gitBranchList, gitStatusBrief, type GitBranchItem } from "@/lib/api";
import type { RenameState } from "@/components/FileList";

// ───────────────── v0.29.0 常用工具条 ─────────────────

/** 色板：按应用名哈希取底色（同名恒定同色；阶段一字母色块，真图标提取留待后续版本） */
const QT_TILE_COLORS = [
  "#2563eb", "#0d9488", "#b45309", "#7c3aed",
  "#dc2626", "#0369a1", "#4d7c0f", "#be185d",
];

export function quickTileColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return QT_TILE_COLORS[h % QT_TILE_COLORS.length];
}

/** 图标缩写：两个词取词首字母（Visual Studio Code → VS），单词取前两个字母 */
export function quickInitials(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const letters = name.replace(/[^A-Za-z0-9]/g, "");
  if (letters.length >= 2) return letters.slice(0, 2).toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

/**
 * 常用工具条（右键菜单第一行，横排小图标，Word 粘贴选项式交互）。
 * 点击 = 用该工具打开当前条目（目录=作为工作区，文件=打开文件）；
 * 尾部虚线「＋」跳转设置 → 常用工具。每个图标包一层 ContextMenuItem
 * 以获得 radix 的点击自动关菜单与键盘导航。
 * FileList 内联菜单与 IconGrid 共享组件共用本条。
 */
export function QuickToolsStrip({
  path,
  tools,
  onOpen,
  onConfigure,
}: {
  path: string;
  tools: QuickToolItem[];
  onOpen: (id: string, path: string) => void;
  onConfigure: () => void;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-1 border-b px-1.5 py-1.5">
      {tools.map((tool) => (
        <ContextMenuItem
          key={tool.id}
          disabled={!tool.detected}
          onSelect={() => onOpen(tool.id, path)}
          title={tool.detected ? t("用 {name} 打开", { name: tool.name }) : t("{name}（未找到可执行文件）", { name: tool.name })}
          className="h-auto w-auto min-w-0 gap-0 rounded-md p-0.5 focus:bg-transparent data-[highlighted]:bg-accent"
        >
          <span
            className={cn(
              "flex h-5 w-5 items-center justify-center rounded text-[9px] font-bold tracking-tight text-white",
              !tool.detected && "opacity-40",
            )}
            style={{ background: quickTileColor(tool.name) }}
          >
            {quickInitials(tool.name)}
          </span>
        </ContextMenuItem>
      ))}
      <ContextMenuItem
        onSelect={onConfigure}
        title={t("配置常用工具…")}
        className="h-auto w-auto min-w-0 gap-0 rounded-md p-0.5"
      >
        <span className="flex h-5 w-5 items-center justify-center rounded border border-dashed text-muted-foreground">
          <Plus className="h-3 w-3" />
        </span>
      </ContextMenuItem>
    </div>
  );
}

/** 常用条可见性：仅本地路径（工具只能开本地），受「打开方式」插件开关控制 */
export function quickStripVisible(pluginOpener: boolean, path: string): boolean {
  return pluginOpener && !isSftpPath(path) && !isNfsPath(path) && !isHttpPath(path);
}

/** v0.63 可「以管理员身份运行」的扩展名（与后端 elevate::admin_runnable_ext 同口径） */
const ADMIN_RUN_EXTS = new Set(["exe", "bat", "cmd", "com", "msi"]);

/** v0.63 右键项显隐：R-Dir 已提权 + 本地常规文件 + 可执行类型（目录/远程不出现） */
export function adminRunVisible(
  elevated: boolean,
  entry: { is_dir: boolean; extension: string; path: string },
): boolean {
  return (
    elevated &&
    !entry.is_dir &&
    !isSftpPath(entry.path) &&
    !isNfsPath(entry.path) &&
    !isHttpPath(entry.path) &&
    ADMIN_RUN_EXTS.has(entry.extension.toLowerCase())
  );
}

/**
 * v0.55 常用工具条对某条目可见的工具：xlsx/docx/zip 等二进制或 Office 文件
 * 过滤掉 VSCode 磁贴（编辑器打开只会乱码）；其余工具（图片查看器等）不受影响。
 * 判定与条目菜单固定行共用 canOpenAsText，保证两处显隐一致。
 */
export function quickToolsForEntry(
  tools: QuickToolItem[],
  entry: { is_dir: boolean; extension: string; is_symlink?: boolean },
): QuickToolItem[] {
  return canOpenAsText(entry) ? tools : tools.filter((qt) => qt.id !== "vscode");
}

/** 本地路径判定（git 探测/分支切换仅对本地目录有意义；sftp/nfs/http 不做） */
function isLocalPath(path: string): boolean {
  return !isSftpPath(path) && !isNfsPath(path) && !isHttpPath(path);
}

/** 条目所在目录（文件级 git 动作的作用域 = 父目录）。纯字符串切割：
 *  仅用于本地绝对路径（git 菜单已被 isLocalPath 门控），不走 IPC。 */
function parentDirOf(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i > 0 ? path.slice(0, i) : path;
}

/** v0.54 Git 菜单动作统一回调（App 侧实现确认/执行/刷新/提示；危险操作确认都在 App）
 *  v0.66：paneId = 来源窗格（条目菜单带；Git 视图开在该窗格里）；commit 的 file =
 *  右键的文件（文件级入口：打开 Git 视图并聚焦该文件的更改）。 */
export type GitAction =
  | { kind: "checkout"; dir: string; branch: string }
  | { kind: "log"; dir: string; file?: string; paneId?: number }
  | { kind: "compareCommitRepo"; dir: string }
  | { kind: "compareCommitFile"; dir: string; file: string }
  | { kind: "pullRepo"; dir: string }
  | { kind: "pushRepo"; dir: string }
  | { kind: "pullFile"; dir: string; file: string }
  | { kind: "restoreHead"; dir: string; paths: string[] }
  | { kind: "commit"; dir: string; file?: string; paneId?: number };

/** 「Git 分支」组的分支列表体：MenuGroup 展开才挂载 → 挂载即拉取（懒加载）。
 *  当前分支置灰打勾；点击其余分支交给 onPick（App 侧确认脏工作树 → checkout）。 */
function GitBranchItems({ dir, onPick }: { dir: string; onPick: (dir: string, branch: string) => void }) {
  const t = useT();
  const [branches, setBranches] = useState<GitBranchItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setBranches(null);
    setFailed(false);
    gitBranchList(dir)
      .then((b) => {
        if (alive) setBranches(b);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [dir]);
  if (failed) return <ContextMenuItem disabled>{t("读取分支失败")}</ContextMenuItem>;
  if (!branches) return <ContextMenuItem disabled>{t("读取中…")}</ContextMenuItem>;
  if (branches.length === 0) return <ContextMenuItem disabled>{t("没有本地分支")}</ContextMenuItem>;
  return (
    <>
      {branches.map((b) => (
        <ContextMenuItem
          key={b.name}
          disabled={b.current}
          onClick={() => onPick(dir, b.name)}
        >
          {b.current ? (
            <Check className="mr-2 h-4 w-4 text-primary" />
          ) : (
            // 占位对齐：与当前分支的勾图标同宽，名称列纵向对齐
            <span className="mr-2 inline-block h-4 w-4" />
          )}
          <span className="flex-1 truncate" title={b.name}>
            {b.name}
          </span>
        </ContextMenuItem>
      ))}
    </>
  );
}

/** 「Git」折叠组（v0.54 由「Git 分支」扩容）：菜单挂载即探测仓库（右键一次 git
 *  status，秒级内）。探测期间与非仓库都渲染 null——整组不出现（非仓库右键无 Git
 *  入口，仓库右键组短暂延迟出现）。
 *  仓库级（filePath 缺省）：日志 / 与提交比较 / 拉取 / 推送 / 提交 + 分支列表（展开才拉取，
 *  折叠组收起即卸载——checkout 后再次打开自然是新状态）；
 *  文件级（filePath 传入）：拉取远端最新版 / 恢复 HEAD 版本 / 文件日志 / 与提交比较 +
 *  提交（v0.66：打开 Git 视图的更改页并聚焦该文件——此前提交只能在空白处右键）。 */
function GitGroup({
  dir,
  filePath,
  paneId,
  expanded,
  onToggle,
  onAction,
}: {
  dir: string;
  /** 文件级模式：传该文件路径；缺省 = 仓库级（分支列表等） */
  filePath?: string;
  /** 来源窗格（Git 视图开在该窗格里；缺省 = 活动窗格） */
  paneId?: number;
  expanded: boolean;
  onToggle: (id: string) => void;
  onAction: (a: GitAction) => void;
}) {
  const t = useT();
  // null = 探测中；false = 非 git 仓库（两者都不渲染组）
  const [isRepo, setIsRepo] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    setIsRepo(null);
    gitStatusBrief(dir)
      .then((b) => {
        if (alive) setIsRepo(!!b);
      })
      .catch(() => {
        if (alive) setIsRepo(false);
      });
    return () => {
      alive = false;
    };
  }, [dir]);
  if (isRepo !== true) return null;
  const fileMode = filePath !== undefined;
  return (
    <MenuGroup
      id="gitOps"
      label={t("Git")}
      icon={<GitBranch className="mr-2 h-4 w-4" />}
      expanded={expanded}
      onToggle={onToggle}
    >
      {fileMode ? (
        <>
          <ContextMenuItem onClick={() => onAction({ kind: "pullFile", dir, file: filePath! })}>
            <Download className="mr-2 h-4 w-4" /> {t("拉取最新版")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onAction({ kind: "restoreHead", dir, paths: [filePath!] })}>
            <Undo2 className="mr-2 h-4 w-4" /> {t("恢复 HEAD 版本")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onAction({ kind: "log", dir, file: filePath })}>
            <History className="mr-2 h-4 w-4" /> {t("文件 Git 日志")}
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => onAction({ kind: "compareCommitFile", dir, file: filePath! })}
          >
            <GitCompare className="mr-2 h-4 w-4" /> {t("与提交比较此文件…")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            data-git-commit-entry=""
            onClick={() => onAction({ kind: "commit", dir, file: filePath, paneId })}
          >
            <GitCommitHorizontal className="mr-2 h-4 w-4" /> {t("Git 提交…")}
          </ContextMenuItem>
        </>
      ) : (
        <>
          <ContextMenuItem onClick={() => onAction({ kind: "log", dir, paneId })}>
            <History className="mr-2 h-4 w-4" /> {t("Git 日志")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onAction({ kind: "compareCommitRepo", dir })}>
            <GitCompare className="mr-2 h-4 w-4" /> {t("与提交比较…")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onAction({ kind: "pullRepo", dir })}>
            <Download className="mr-2 h-4 w-4" /> {t("拉取仓库")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onAction({ kind: "pushRepo", dir })}>
            <Upload className="mr-2 h-4 w-4" /> {t("推送到远端")}
          </ContextMenuItem>
          <ContextMenuItem
            data-git-commit-entry=""
            onClick={() => onAction({ kind: "commit", dir, paneId })}
          >
            <GitCommitHorizontal className="mr-2 h-4 w-4" /> {t("Git 提交…")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <GitBranchItems
            dir={dir}
            onPick={(d, b) => onAction({ kind: "checkout", dir: d, branch: b })}
          />
        </>
      )}
    </MenuGroup>
  );
}

export interface EntryMenuProps {
  entry: FileEntry;
  /** 携带的操作目标（已选中 = 全部选中项，否则 = 单条目） */
  targets: string[];
  entries: FileEntry[];
  paneId: number;
  /** v0.27 菜单动作扩展点：视图可追加自定义项（如大图标的「整理图标」） */
  headerExtras?: React.ReactNode;
  footerExtras?: React.ReactNode;
  // 数据
  pluginOpener: boolean;
  pluginTerminal: boolean;
  openers: OpenerItem[];
  shells: ShellItem[];
  /** v0.29.0 右键「用 VSCode 打开」（文件/目录均可；未探测到置灰） */
  vscodeDetected: boolean;
  onOpenVscode: (path: string) => void;
  /** v0.29.0 右键「Git 打开」折叠组（仅目录） */
  gitTools: GitToolItem[];
  onOpenGitTool: (toolId: string, path: string) => void;
  /** Git 集成插件开关（停用 = 不出「Git」组；探测/确认/执行由 App 侧处理） */
  pluginGit: boolean;
  /** Git 动作统一回调（分支切换/日志/与提交比较/拉取/推送/恢复 HEAD/提交面板；
   *  危险操作的确认都在 App 侧） */
  onGitAction: (a: GitAction) => void;
  /** v0.29.0 常用工具条（菜单第一行横排图标；目录=工作区、文件=打开文件） */
  quickTools: QuickToolItem[];
  onOpenQuickTool: (id: string, path: string) => void;
  /** 常用条尾部的「＋」：打开设置 → 常用工具 */
  onConfigureQuickTools: () => void;
  fileTags: FileTags;
  /** 全量标签 = 预设 + 自定义（v0.28.0；缺省回落预设） */
  tags?: TagDef[];
  tagNames: TagNames;
  customQuick: string[];
  /** v0.46 右键菜单显隐配置（设置 → 右键菜单；缺省 undefined = 全显） */
  menuCfg?: MenuConfig;
  compareBase?: { path: string; name: string } | null;
  renaming: RenameState | null;
  canUndo: boolean;
  canRedo: boolean;
  // 动作
  expandedMenu: string | null;
  onToggleGroup: (id: string) => void;
  onOpen: (entry: FileEntry) => void;
  onOpenWith: (toolId: string, path: string) => void;
  /** v0.63 R-Dir 是否以管理员身份运行（右键「以管理员身份运行」显隐） */
  elevated: boolean;
  onRunAsAdmin: (path: string) => void;
  onAddCustomOpener: (path?: string, ext?: string) => Promise<void>;
  onOpenTerminal: (shellId: string, path: string) => void;
  onShareDir: (dir: string) => void;
  onCompress: (paths: string[], format: "zip" | "tar" | "tgz") => void;
  /** v0.32 解压压缩包：here=智能落点 / folder=归档名文件夹 / choose=自选目录 */
  onExtract: (paths: string[], mode: "here" | "folder" | "choose") => void;
  /** v0.54 压缩包查看：zip「查看内容」（应用内窗口化浏览；插件停用时缺省不显示） */
  onBrowseArchive?: (entry: FileEntry) => void;
  /** v0.46 快捷链接组：创建快捷方式（toDesktop=false 同级） / 发送到桌面 */
  onCreateShortcuts: (paths: string[], toDesktop: boolean) => void;
  onCopy: (paths: string[]) => void;
  onCut: (paths: string[]) => void;
  /** 目录行「粘贴」到该目录（树形列表传入；其余视图缺省不显示此行内粘贴项） */
  canPasteDir?: boolean;
  onPasteToDir?: (dir: string) => void;
  onRename: (entry: FileEntry) => void;
  /** v0.52 批量改名（多选 ≥2 时显示；entries = targets 解析后的完整条目） */
  onBatchRename?: (paneId: number, entries: FileEntry[]) => void;
  onDelete: (paths: string[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  onCopyPath: (path: string) => void;
  onSetCompareBase?: (entry: FileEntry, paneId: number) => void;
  onCompareWithBase?: (entry: FileEntry) => void;
  onComparePick?: (entry: FileEntry) => void;
  onCompareSelected?: (paths: [string, string]) => void;
  onViewPatch?: (path: string) => void;
  onToggleTag: (path: string, tagId: string) => void;
  onToggleQuick: (path: string) => void;
  onRefresh: () => void;
  onProperties: (entries: FileEntry[]) => void;
  /** feat/file-lock 右键「查看占用」（仅本地条目显示；App 弹 LockInfoDialog） */
  onCheckLock?: (paths: string[]) => void;
  /** v0.42 行菜单同样提供新建（作用于当前目录）：长列表铺满视口后右键空白困难 */
  onNewFolder: () => void;
  onNewFile: () => void;
}

export function EntryContextMenuContent({
  entry,
  targets,
  entries,
  paneId,
  headerExtras,
  footerExtras,
  pluginOpener,
  pluginTerminal,
  openers,
  shells,
  vscodeDetected,
  onOpenVscode,
  gitTools,
  onOpenGitTool,
  pluginGit,
  onGitAction,
  quickTools,
  onOpenQuickTool,
  onConfigureQuickTools,
  fileTags,
  tags: tagsProp,
  tagNames,
  customQuick,
  menuCfg,
  compareBase,
  renaming,
  canUndo,
  canRedo,
  expandedMenu,
  onToggleGroup,
  onOpen,
  onOpenWith,
  elevated,
  onRunAsAdmin,
  onAddCustomOpener,
  onOpenTerminal,
  onShareDir,
  onCompress,
  onExtract,
  onBrowseArchive,
  onCreateShortcuts,
  onCopy,
  onCut,
  canPasteDir,
  onPasteToDir,
  onRename,
  onBatchRename,
  onDelete,
  onUndo,
  onRedo,
  onCopyPath,
  onSetCompareBase,
  onCompareWithBase,
  onComparePick,
  onCompareSelected,
  onViewPatch,
  onToggleTag,
  onToggleQuick,
  onRefresh,
  onProperties,
  onCheckLock,
  onNewFolder,
  onNewFile,
}: EntryMenuProps) {
  // VSCode 已进常用条 → 固定行去重隐藏（稳定 slug id "vscode"）
  const vscodeInQuick = quickTools.some((t) => t.id === "vscode");
  const t = useT();
  // 「新建 / 重命名」点击后行内输入框即将挂载并自行持焦，而 radix 关菜单的
  // 「回焦触发元素」晚 1-2 帧才执行——正好把输入框刚拿到的焦点抢走（安定窗口
  // 保住会话，但 120ms 重试夺回时全选恢复，可见地弹闪一下）。点击这些项时置位，
  // 本菜单关闭时据此跳过回焦（消费即复位，不影响其他项的正常回焦）。
  const suppressRefocusRef = useRef(false);
  const markSuppressRefocus = () => {
    suppressRefocusRef.current = true;
  };
  // v0.46 右键菜单显隐（设置 → 右键菜单）：未配置的 id 一律显示；「快捷链接」默认隐藏
  const show = (id: string) => menuCfg?.[id] ?? true;
  // 快捷链接仅本地路径（.lnk / 符号链接落在本地磁盘）
  const quickLinksOk = !isSftpPath(entry.path) && !isNfsPath(entry.path) && !isHttpPath(entry.path);
  // v0.55 编辑器快捷项（固定行 + 常用条 VSCode 磁贴）只对文本类条目出现：
  // xlsx/docx/zip/图片等二进制文件在编辑器里只会是乱码，直接隐藏避免误点
  const textEditorOk = canOpenAsText(entry);
  const visibleQuickTools = quickToolsForEntry(quickTools, entry);
  return (
    <ContextMenuContent
      className="min-w-48"
      collisionPadding={10}
      onCloseAutoFocus={(e) => {
        // 右键「重命名 / 新建」时焦点要留给行内 RenameInput；
        // 阻止 radix 关闭菜单后把焦点恢复到触发元素（会抢走输入框焦点）
        if (suppressRefocusRef.current) {
          suppressRefocusRef.current = false;
          e.preventDefault();
        } else if (renaming?.path === entry.path) {
          e.preventDefault();
        }
      }}
    >
      {quickStripVisible(pluginOpener, entry.path) && visibleQuickTools.length > 0 && (
        <QuickToolsStrip
          path={entry.path}
          tools={visibleQuickTools}
          onOpen={onOpenQuickTool}
          onConfigure={onConfigureQuickTools}
        />
      )}
      {headerExtras}
      <ContextMenuItem onClick={() => onOpen(entry)}>
        <FolderInput className="mr-2 h-4 w-4" /> {t("打开")}
      </ContextMenuItem>
      {show("runAsAdmin") && adminRunVisible(elevated, entry) && (
        <ContextMenuItem onClick={() => onRunAsAdmin(entry.path)}>
          <ShieldCheck className="mr-2 h-4 w-4" /> {t("以管理员身份运行")}
        </ContextMenuItem>
      )}
      {show("vscode") && pluginOpener && textEditorOk && !vscodeInQuick && (
        // v0.29.0 内置直启：文件=VSCode 打开该文件，目录=作为工作区打开；未安装置灰
        <ContextMenuItem
          disabled={!vscodeDetected}
          onClick={() => onOpenVscode(entry.path)}
        >
          <SquareCode className="mr-2 h-4 w-4" /> {t("用 Visual Studio Code 打开")}
          {!vscodeDetected && (
            <span className="ml-1 text-[10px] text-muted-foreground">{t("未安装")}</span>
          )}
        </ContextMenuItem>
      )}
      {show("openWith") && !entry.is_dir && pluginOpener && (
        <MenuGroup
          id="openWith"
          label={t("打开方式")}
          icon={<ExternalLink className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "openWith"}
          onToggle={onToggleGroup}
        >
          {(() => {
            const customs = openersForEntry(openers, entry.extension);
            return customs.length === 0 ? (
              <ContextMenuItem disabled>
                {t("未注册打开方式，可点击下方“选择其他应用…”添加")}
              </ContextMenuItem>
            ) : (
              customs.map((o) => (
                <ContextMenuItem key={o.id} onClick={() => onOpenWith(o.id, entry.path)}>
                  <span className="mr-2 h-3 w-3 rounded-sm border border-muted-foreground/30" />
                  <span className="flex-1">{o.name}</span>
                </ContextMenuItem>
              ))
            );
          })()}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => void onAddCustomOpener(entry.path, entry.extension)}>
            <Plus className="mr-2 h-4 w-4" /> {t("选择其他应用…")}
          </ContextMenuItem>
        </MenuGroup>
      )}
      {show("terminal") && entry.is_dir && pluginTerminal && (
        <MenuGroup
          id="terminal"
          label={t("在此处打开终端")}
          icon={<TerminalSquare className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "terminal"}
          onToggle={onToggleGroup}
        >
          {shells.map((sh) => (
            <ContextMenuItem
              key={sh.id}
              disabled={!sh.detected}
              onClick={() => onOpenTerminal(sh.id, entry.path)}
            >
              <span className="flex-1">{sh.name}</span>
              {!sh.detected && <span className="text-[10px] text-muted-foreground">{t("未安装")}</span>}
            </ContextMenuItem>
          ))}
        </MenuGroup>
      )}
      {show("git") && entry.is_dir && pluginTerminal && (
        // v0.29.0「Git 打开」：Git Bash / Git GUI / 常见 GUI 客户端（探测到才可点）
        <MenuGroup
          id="git"
          label={t("Git 打开")}
          icon={<GitBranch className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "git"}
          onToggle={onToggleGroup}
        >
          {gitTools.length === 0 ? (
            <ContextMenuItem disabled>{t("未检测到 Git 工具")}</ContextMenuItem>
          ) : (
            gitTools.map((g) => (
              <ContextMenuItem
                key={g.id}
                disabled={!g.detected}
                onClick={() => onOpenGitTool(g.id, entry.path)}
              >
                <span className="flex-1">{g.name}</span>
                {!g.detected && (
                  <span className="text-[10px] text-muted-foreground">{t("未安装")}</span>
                )}
              </ContextMenuItem>
            ))
          )}
        </MenuGroup>
      )}
      {show("gitOps") && pluginGit && isLocalPath(entry.path) && (
        // Git 集成（内置插件 "git"）：目录 = 仓库级动作+分支列表；文件 = 文件级动作
        // （作用于父目录仓库）。非仓库整组不渲染（探测在组挂载时进行）
        <GitGroup
          dir={entry.is_dir ? entry.path : parentDirOf(entry.path)}
          filePath={entry.is_dir ? undefined : entry.path}
          paneId={paneId}
          expanded={expandedMenu === "gitOps"}
          onToggle={onToggleGroup}
          onAction={onGitAction}
        />
      )}
      {show("share") && entry.is_dir && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => onShareDir(entry.path)}>
            <Share2 className="mr-2 h-4 w-4" /> {t("分享此目录…")}
          </ContextMenuItem>
        </>
      )}
      <ContextMenuSeparator />
      {/* v0.42 行菜单同样提供新建（作用于当前目录）：长列表铺满视口后右键不到空白 */}
      <ContextMenuItem onClick={() => { markSuppressRefocus(); onNewFolder(); }}>
        <FolderPlus className="mr-2 h-4 w-4" /> {t("新建文件夹")}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => { markSuppressRefocus(); onNewFile(); }}>
        <FilePlus2 className="mr-2 h-4 w-4" /> {t("新建文本文件")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {show("compress") && (
        <MenuGroup
          id="compress"
          label={t("压缩为")}
          icon={<FileArchive className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "compress"}
          onToggle={onToggleGroup}
        >
          <ContextMenuItem onClick={() => onCompress(targets, "zip")}>
            <FileArchive className="mr-2 h-4 w-4" /> zip
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onCompress(targets, "tar")}>
            <FileArchive className="mr-2 h-4 w-4" /> {t("tar（仅打包）")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onCompress(targets, "tgz")}>
            <FileArchive className="mr-2 h-4 w-4" /> {t("tgz（tar + gzip）")}
          </ContextMenuItem>
        </MenuGroup>
      )}
      {onBrowseArchive && !entry.is_dir && browsableArchiveOf(entry.name) && show("extract") && (
        // v0.54 压缩包查看：zip 应用内窗口化浏览（双击同语义；tar 系 / rar / 7z 不显示）
        <ContextMenuItem onClick={() => onBrowseArchive(entry)}>
          <FileArchive className="mr-2 h-4 w-4" /> {t("查看内容")}
        </ContextMenuItem>
      )}
      {!entry.is_dir && isArchiveExt(entry.extension) && show("extract") && (
        // v0.32 解压折叠组（仅压缩包文件）：智能落点 / 归档名文件夹 / 自选目录
        <MenuGroup
          id="extract"
          label={t("解压")}
          icon={<ArchiveRestore className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "extract"}
          onToggle={onToggleGroup}
        >
          <ContextMenuItem onClick={() => onExtract(targets, "here")}>{t("解压到此处")}</ContextMenuItem>
          <ContextMenuItem onClick={() => onExtract(targets, "folder")}>
            {t("解压到 {name}/", { name: entry.name.replace(/\.[^.]+$/, "") })}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onExtract(targets, "choose")}>{t("解压到…")}</ContextMenuItem>
        </MenuGroup>
      )}
      {show("quickLinks") && quickLinksOk && (
        // v0.46 快捷链接组（默认隐藏，设置 → 右键菜单开启）：创建快捷方式（同级）/ 发送到桌面
        <MenuGroup
          id="quickLinks"
          label={t("快捷链接")}
          icon={<Link2 className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "quickLinks"}
          onToggle={onToggleGroup}
        >
          <ContextMenuItem onClick={() => onCreateShortcuts(targets, false)}>
            <Link2 className="mr-2 h-4 w-4" /> {t("创建快捷方式")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onCreateShortcuts(targets, true)}>
            <MonitorDown className="mr-2 h-4 w-4" /> {t("发送到桌面")}
          </ContextMenuItem>
        </MenuGroup>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => onCopy(targets)}>
        <Copy className="mr-2 h-4 w-4" /> {t("复制")}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onCut(targets)}>
        <Scissors className="mr-2 h-4 w-4" /> {t("剪切")}
      </ContextMenuItem>
      {entry.is_dir && onPasteToDir && (
        <ContextMenuItem onClick={() => onPasteToDir(entry.path)} disabled={!canPasteDir}>
          <Clipboard className="mr-2 h-4 w-4" /> {t("粘贴")}
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => { markSuppressRefocus(); onRename(entry); }}>
        <Pencil className="mr-2 h-4 w-4" /> {t("重命名")}
      </ContextMenuItem>
      {targets.length >= 2 && show("batchRename") && onBatchRename && (
        <ContextMenuItem
          onClick={() =>
            onBatchRename(
              paneId,
              targets
                .map((p) => entries.find((x) => x.path === p))
                .filter((e): e is FileEntry => !!e),
            )
          }
        >
          <Replace className="mr-2 h-4 w-4" /> {t("批量改名…")}
        </ContextMenuItem>
      )}
      <ContextMenuItem
        onClick={() => onDelete(targets)}
        className="text-destructive focus:text-destructive"
      >
        <Trash2 className="mr-2 h-4 w-4" /> {t("删除（回收站）")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onUndo} disabled={!canUndo}>
        <Undo2 className="mr-2 h-4 w-4" /> {t("撤销")}
      </ContextMenuItem>
      <ContextMenuItem onClick={onRedo} disabled={!canRedo}>
        <Redo2 className="mr-2 h-4 w-4" /> {t("重做")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => onCopyPath(entry.path)}>
        <Clipboard className="mr-2 h-4 w-4" /> {t("复制路径")}
      </ContextMenuItem>
      {!entry.is_dir && (onSetCompareBase || onCompareWithBase || onComparePick) && show("compare") && (
        <MenuGroup
          id="compare"
          label={t("比较")}
          icon={<GitCompare className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "compare"}
          onToggle={onToggleGroup}
        >
          {targets.length === 2 &&
            targets.every((p) => {
              const t = entries.find((x) => x.path === p);
              return !!t && !t.is_dir;
            }) && (
              <ContextMenuItem onClick={() => onCompareSelected?.(targets as [string, string])}>
                <GitCompare className="mr-2 h-4 w-4" /> {t("比较所选两个文件")}
              </ContextMenuItem>
            )}
          <ContextMenuItem onClick={() => onSetCompareBase?.(entry, paneId)}>
            <Crosshair className="mr-2 h-4 w-4" />
            {compareBase?.path === entry.path ? t("取消比较基准") : t("设为比较基准")}
          </ContextMenuItem>
          <ContextMenuItem disabled={!compareBase} onClick={() => onCompareWithBase?.(entry)}>
            <GitCompare className="mr-2 h-4 w-4" /> {t("与基准比较")}
            {!compareBase && (
              <span className="ml-1 text-[10px] text-muted-foreground">{t("（先设基准）")}</span>
            )}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onComparePick?.(entry)}>
            <ListTree className="mr-2 h-4 w-4" /> {t("与另一文件比较…")}
          </ContextMenuItem>
          {(entry.extension === "patch" || entry.extension === "diff") && (
            <ContextMenuItem onClick={() => onViewPatch?.(entry.path)}>
              <FileDiff className="mr-2 h-4 w-4" /> {t("查看 Diff")}
            </ContextMenuItem>
          )}
        </MenuGroup>
      )}
      <ContextMenuSeparator />
      {show("tags") && (
        <MenuGroup
          id="tags"
          label={t("标签")}
          icon={<TagIcon className="mr-2 h-4 w-4" />}
          expanded={expandedMenu === "tags"}
          onToggle={onToggleGroup}
        >
          {(tagsProp ?? TAG_DEFS).map((tag) => {
            const checked = (fileTags[entry.path] ?? []).includes(tag.id);
            return (
              <ContextMenuItem key={tag.id} onSelect={() => onToggleTag(entry.path, tag.id)}>
                <span className="mr-2 h-3 w-3 rounded-full" style={{ background: tag.color }} />
                {tagLabel(tag, tagNames)}
                {checked && <Check className="ml-auto h-3.5 w-3.5" />}
              </ContextMenuItem>
            );
          })}
        </MenuGroup>
      )}
      {show("quickAccess") && (
        <ContextMenuItem onClick={() => onToggleQuick(entry.path)}>
          <Star className="mr-2 h-4 w-4" />
          {customQuick.includes(entry.path) ? t("从快捷访问移除") : t("添加到快捷访问")}
        </ContextMenuItem>
      )}
      {footerExtras}
      <ContextMenuItem onClick={onRefresh}>
        <RefreshCw className="mr-2 h-4 w-4" /> {t("刷新")}
      </ContextMenuItem>
      {onCheckLock && !isSftpPath(entry.path) && !isNfsPath(entry.path) && !isHttpPath(entry.path) && (
        // feat/file-lock 占用探测是本地语义（远程/虚拟路径不适用）
        <ContextMenuItem onClick={() => onCheckLock(targets)}>
          <Activity className="mr-2 h-4 w-4" /> {t("查看占用")}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        onClick={() =>
          onProperties(
            targets
              .map((p) => entries.find((x) => x.path === p))
              .filter((e): e is FileEntry => !!e),
          )
        }
      >
        <Info className="mr-2 h-4 w-4" /> {t("属性")}
      </ContextMenuItem>
    </ContextMenuContent>
  );
}

// ───────────────── v0.34.1 空白处右键菜单（从 FileList / IconGrid 空白菜单收敛） ─────────────────

/**
 * 空白处右键菜单共享内容：两个视图约 70% 相同的部分（常用工具条、终端组、新建、
 * 粘贴、撤销/重做、全选/反向选择、差异/同步比对、刷新、属性）。
 * 视图差异以插槽注入，保持渲染结果与抽取前逐字节一致：
 * - FileList：终端组图标 TerminalSquare、组后带分隔线、「分享此目录」（selectionExtras）
 * - IconGrid：终端组空图标且 shells 为空时隐藏、排序/图标大小/自动排列/整理图标（gridExtras）
 */
export function BlankContextMenuContent({
  currentDir,
  pluginOpener,
  pluginTerminal,
  showTerminal,
  terminalIcon,
  terminalSeparator,
  quickTools,
  onOpenQuickTool,
  onConfigureQuickTools,
  shells,
  gitBash,
  onOpenTerminal,
  onOpenGitTool,
  pluginGit,
  onGitAction,
  expandedMenu,
  onToggleGroup,
  onNewFolder,
  onNewFile,
  canPaste,
  onPaste,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSelectAll,
  onInvertSelection,
  onDiff,
  onSyncDiff,
  onRefresh,
  onPropertiesDir,
  gridExtras,
  selectionExtras,
}: {
  currentDir: string;
  pluginOpener: boolean;
  pluginTerminal: boolean;
  /** 终端组可见性：FileList = pluginTerminal；IconGrid = pluginTerminal && shells.length > 0 */
  showTerminal: boolean;
  /** 折叠组头图标（两视图不同：TerminalSquare / 占位 span） */
  terminalIcon: React.ReactNode;
  /** FileList 终端组后有分隔线，IconGrid 没有 */
  terminalSeparator: boolean;
  quickTools: QuickToolItem[];
  onOpenQuickTool: (id: string, path: string) => void;
  onConfigureQuickTools: () => void;
  shells: ShellItem[];
  /** Git Bash 特判：既是终端也是 Git 工具，收进终端组（两视图同） */
  gitBash?: GitToolItem;
  onOpenTerminal: (shellId: string, path: string) => void;
  onOpenGitTool: (toolId: string, path: string) => void;
  /** Git 集成插件开关（空白处菜单的「Git」组作用于当前目录） */
  pluginGit: boolean;
  onGitAction: (a: GitAction) => void;
  expandedMenu: string | null;
  onToggleGroup: (id: string) => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  canPaste: boolean;
  onPaste: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  onDiff: () => void;
  onSyncDiff: () => void;
  onRefresh: () => void;
  onPropertiesDir: (dir: string) => void;
  /** 「重做」分隔线之后、「全选」之前：IconGrid 的排序/图标大小/自动排列/整理图标 */
  gridExtras?: React.ReactNode;
  /** 「反向选择」分隔线之后、「差异比对」之前：FileList 的「分享此目录」 */
  selectionExtras?: React.ReactNode;
}) {
  const t = useT();
  return (
    <>
      {/* 常用工具条（与条目右键菜单第一行同款）：空白处 = 当前目录，一步用常用工具打开 */}
      {quickStripVisible(pluginOpener, currentDir) && (
        <QuickToolsStrip
          path={currentDir}
          tools={quickTools}
          onOpen={onOpenQuickTool}
          onConfigure={onConfigureQuickTools}
        />
      )}
      {pluginTerminal && showTerminal && (
        <>
          <MenuGroup
            id="terminalEmpty"
            label={t("在此处打开终端")}
            icon={terminalIcon}
            expanded={expandedMenu === "terminalEmpty"}
            onToggle={onToggleGroup}
          >
            {shells.map((sh) => (
              <ContextMenuItem
                key={sh.id}
                disabled={!sh.detected}
                onClick={() => onOpenTerminal(sh.id, currentDir)}
              >
                <span className="flex-1">{sh.name}</span>
                {!sh.detected && (
                  <span className="text-[10px] text-muted-foreground">{t("未安装")}</span>
                )}
              </ContextMenuItem>
            ))}
            {/* Git Bash 本质是终端：空白处即当前目录内，同样可开（与目录右键「Git 打开」同源探测） */}
            {gitBash && (
              <ContextMenuItem
                disabled={!gitBash.detected}
                onClick={() => onOpenGitTool(gitBash.id, currentDir)}
              >
                <GitBranch className="mr-2 h-4 w-4" />
                <span className="flex-1">{gitBash.name}</span>
                {!gitBash.detected && (
                  <span className="text-[10px] text-muted-foreground">{t("未安装")}</span>
                )}
              </ContextMenuItem>
            )}
          </MenuGroup>
          {terminalSeparator && <ContextMenuSeparator />}
        </>
      )}
      {pluginGit && isLocalPath(currentDir) && (
        // Git 集成：仓库级动作+分支列表，作用于当前目录（空白处即当前目录内）；
        // 非仓库整组不渲染（探测在组挂载时进行）
        <GitGroup
          dir={currentDir}
          expanded={expandedMenu === "gitOps"}
          onToggle={onToggleGroup}
          onAction={onGitAction}
        />
      )}
      <ContextMenuItem onClick={onNewFolder}>
        <FolderPlus className="mr-2 h-4 w-4" /> {t("新建文件夹")}
      </ContextMenuItem>
      <ContextMenuItem onClick={onNewFile}>
        <FilePlus2 className="mr-2 h-4 w-4" /> {t("新建文本文件")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onPaste} disabled={!canPaste}>
        <Clipboard className="mr-2 h-4 w-4" /> {t("粘贴")}
      </ContextMenuItem>
      {/* 撤销 / 重做作用于全局操作栈（粘贴/移动/重命名/新建/删除） */}
      <ContextMenuItem onClick={onUndo} disabled={!canUndo}>
        <Undo2 className="mr-2 h-4 w-4" /> {t("撤销")}
      </ContextMenuItem>
      <ContextMenuItem onClick={onRedo} disabled={!canRedo}>
        <Redo2 className="mr-2 h-4 w-4" /> {t("重做")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {gridExtras}
      <ContextMenuItem onClick={onSelectAll}>
        <CheckSquare className="mr-2 h-4 w-4" /> {t("全选")}
      </ContextMenuItem>
      <ContextMenuItem onClick={onInvertSelection}>
        <CheckSquare className="mr-2 h-4 w-4" /> {t("反向选择")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {selectionExtras}
      {/* v0.18 与另一窗格差异比对（需活动标签正好两个本地窗格） */}
      <ContextMenuItem onClick={onDiff}>
        <ArrowLeftRight className="mr-2 h-4 w-4" /> {t("与另一窗格差异比对…")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {/* v0.18 同步比对（左右窗格）：开启/断开底部实时比对面板 */}
      <ContextMenuItem onClick={onSyncDiff}>
        <Link2 className="mr-2 h-4 w-4" /> {t("同步比对（左右窗格）")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onRefresh}>
        <RefreshCw className="mr-2 h-4 w-4" /> {t("刷新")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {/* 空白处右键：统计「当前目录」属性（与地址栏显示的选中路径无关） */}
      <ContextMenuItem onClick={() => onPropertiesDir(currentDir)}>
        <Info className="mr-2 h-4 w-4" /> {t("属性（当前目录）")}
      </ContextMenuItem>
    </>
  );
}
