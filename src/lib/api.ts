import { invoke } from "./ipc";
import { loadRemoteTempDir } from "./persist";
import type {
  FileEntry,
  FileLockStatus,
  FindEntry,
  IndexConfigFile,
  IndexHit,
  IndexStatusView,
  MasterKeyStatus,
  QuickAccessItem,
  SearchMatch,
  SessionLayout,
  SftpServerConfig,
  SftpServerView,
  TabFavorite,
  VolumeInfo,
} from "./types";

// ==================== 本地 FS 变更登记（fs watcher 静默窗口） ====================

/**
 * 应用自身刚落盘过的目录 → 完成时刻。后端 fs watcher 每 2 秒轮询目录签名，
 * 无法区分应用内外改动——应用自己的新建/改名/删除/粘贴已经各自刷新过窗格，
 * watcher 再推送一轮只会让「正在加载…」横条白闪一次。fs://changed 处理方
 * 据此跳过静默窗口内的目录（窗口 > 轮询间隔 2s；窗口内真实的外部改动会被
 * 吞掉一次，下次外部改动仍会刷新，代价可接受）。
 */
const selfMutatedDirs = new Map<string, number>();
const SELF_MUTED_MS = 4500;

/** api 内部用：落盘成功后登记受影响目录（本地路径；远程后端不在监视范围） */
export function noteSelfMutatedDirs(dirs: (string | null | undefined)[]) {
  const now = Date.now();
  for (const d of dirs) {
    if (!d) continue;
    selfMutatedDirs.set(d, now);
  }
  if (selfMutatedDirs.size > 512) {
    for (const [k, t] of selfMutatedDirs) {
      if (now - t >= SELF_MUTED_MS) selfMutatedDirs.delete(k);
    }
  }
}

/** 该目录是否处于应用自变更静默窗口内（App 的 fs://changed 处理方调用） */
export function isSelfMutatedDir(dir: string): boolean {
  const t = selfMutatedDirs.get(dir);
  return t !== undefined && Date.now() - t < SELF_MUTED_MS;
}

/** 取父目录（Unix / Windows 反斜杠 / UNC 通吃；根级返回 null——签名不在父级变化） */
function parentOfPath(path: string): string | null {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (idx <= 0) return null;
  return path.slice(0, idx);
}

export const listDir = (path: string) =>
  invoke<FileEntry[]>("list_dir", { path });

export const completePath = (input: string, cwd: string) =>
  invoke<string[]>("complete_path", { input, cwd });

/** 解析地址栏输入为绝对路径：展开 "~"（主目录）与相对路径（v0.18） */
export const resolvePath = (input: string, cwd: string) =>
  invoke<string>("resolve_path", { input, cwd });

/** 地址栏命令补全：PATH 可执行前缀匹配（v0.22.0，插件停用时返回空） */
export const completeCommands = (prefix: string) =>
  invoke<import("./types").CommandSuggest[]>("complete_commands", { prefix });

/** 地址栏命令执行：在 cwd 新开终端窗口执行命令串（v0.22.0） */
export const runCommand = (input: string, cwd: string) =>
  invoke<void>("run_command", { input, cwd });

export const getVolumes = () => invoke<VolumeInfo[]>("get_volumes");

export const getQuickAccess = () =>
  invoke<QuickAccessItem[]>("get_quick_access");

export const getHomeDir = () => invoke<string>("get_home_dir");

export const parentDir = (path: string) => invoke<string>("parent_dir", { path });

/** 条目类型探测：返回 "dir" / "file" / "symlink" */
export const statPath = (path: string) => invoke<string>("stat_path", { path });

/** 批量条目类型探测：返回等长 kind 列表（"dir"/"file"/"symlink"/"missing"） */
export const statPaths = (paths: string[]) =>
  invoke<string[]>("stat_paths", { paths });

// ---- Git 集成插件（状态栏分支芯片 + 目录右键查看/切换分支） ----

/** 目录 git 状态简报（非仓库返回 null，UI 据此隐藏入口） */
export interface GitBrief {
  /** 仓库工作树根目录（worktree/子模块下也给出正确根） */
  repo_root: string;
  /** 当前分支名；游离 HEAD 时为 "HEAD" */
  branch: string;
  /** 上游分支（origin/main）；无上游为 null */
  upstream: string | null;
  ahead: number;
  behind: number;
  /** 未提交/未跟踪改动条数 */
  dirty: number;
}

export const gitStatusBrief = (dir: string) =>
  invoke<GitBrief | null>("git_status_brief", { dir });

/** 本地分支（不含远程跟踪分支；current = HEAD 所在分支） */
export interface GitBranchItem {
  name: string;
  current: boolean;
}

export const gitBranchList = (dir: string) =>
  invoke<GitBranchItem[]>("git_branch_list", { dir });

export const gitCheckoutBranch = (dir: string, branch: string) =>
  invoke<void>("git_checkout_branch", { dir, branch });

// ---- v0.54 Git 功能补全（日志 / 差异 / 状态 / 提交 / 同步） ----

/** 单条提交（log 分页数据源） */
export interface GitCommit {
  hash: string;
  short: string;
  author: string;
  /** 作者日期 ISO-8601 含时区 */
  date_iso: string;
  subject: string;
  /** 该提交是否为当前 HEAD */
  is_head: boolean;
  /** 父提交 hash（空格分隔）；根提交为空串（diff 侧据此用空树对象） */
  parents: string;
}

/** 提交历史分页；file 模式仅列触及该文件的提交（--follow 跨重命名） */
export const gitLog = (dir: string, file?: string, skip = 0, limit = 200) =>
  invoke<GitCommit[]>("git_log", { dir, file: file ?? null, skip, limit });

/** 单条变更（提交详情 / 与任意提交对比） */
export interface GitChange {
  /** A/M/D/R/C/T/U 单字母 */
  status: string;
  /** 当前路径（rename 新路径） */
  path: string;
  /** rename/copy 原路径 */
  old_path: string | null;
}

/** 变更列表：againstWorktree=true 该提交⇄工作区；false 该提交⇄父提交 */
export const gitCommitChanges = (dir: string, commit: string, againstWorktree: boolean) =>
  invoke<GitChange[]>("git_commit_changes", { dir, commit, againstWorktree });

/** unified diff 文本（to 缺省=对工作区；file 缺省=整仓） */
export const gitFileDiff = (dir: string, from: string, to?: string, file?: string) =>
  invoke<string>("git_file_diff", { dir, from, to: to ?? null, file: file ?? null });

/** 工作区状态单条（提交面板数据源） */
export interface GitStatusEntry {
  /** index 侧状态（X 位，'?'=未跟踪） */
  index_status: string;
  /** 工作树侧状态（Y 位） */
  worktree_status: string;
  path: string;
  /** rename/copy 原路径 */
  old_path: string | null;
}

/** 工作区完整状态；已暂存 X≠空格/'?'，未暂存 Y≠空格，未跟踪 X=='?'。
 *  path 恒相对仓库根（porcelain 契约）——暂存/恢复/diff 由后端锚到仓库根解析，
 *  提交面板从仓库子目录打开时也可直接回传 */
export const gitStatusFull = (dir: string) =>
  invoke<GitStatusEntry[]>("git_status_full", { dir });

/** 目录级工作区状态（详情列表角标数据源）：路径相对所浏览目录——
 *  直接子项无 `/`，嵌套改动带 `子目录/` 前缀（前端聚合到目录行） */
export const gitStatusDir = (dir: string) =>
  invoke<GitStatusEntry[]>("git_status_dir", { dir });

/** 仓库级拉取；成功返回摘要文本 */
/** 拉取上游（v0.54 流式：id 配对 git-output 事件流，命令返回完整输出文本） */
export const gitPull = (dir: string, id?: string) =>
  invoke<string>("git_pull", { dir, id: id ?? "" });

/** 推送到上游；成功返回摘要文本（流式同 pull）。setUpstream=true 走 `push -u <远端> <分支>`
 *  （v0.66 Git 视图：新分支首推建立上游关联） */
export const gitPush = (dir: string, id?: string, setUpstream?: boolean) =>
  invoke<string>("git_push", { dir, id: id ?? "", setUpstream: setUpstream ?? null });

/** 文件级拉取远端最新版（fetch + checkout 上游，覆盖该文件本地修改） */
export const gitFileFetchRestore = (dir: string, file: string) =>
  invoke<void>("git_file_fetch_restore", { dir, file });

/** 强制恢复 HEAD（工作区+index 还原，覆盖未提交修改） */
export const gitRestoreHead = (dir: string, paths: string[]) =>
  invoke<void>("git_restore_head", { dir, paths });

/** 暂存 / 取消暂存 */
export const gitStage = (dir: string, paths: string[], unstage: boolean) =>
  invoke<void>("git_stage", { dir, paths, unstage });

/** 提交结果（新提交 short hash） */
export interface GitCommitResult {
  short: string;
}

/** 提交已暂存内容 */
export const gitCommit = (dir: string, message: string) =>
  invoke<GitCommitResult>("git_commit", { dir, message });

// ---- v0.66 Git 视图（git:// 虚拟窗格）：仓库概览 / 行数 / 未跟踪 diff / fetch / 新建分支 ----

/** 本地分支详情（侧栏分支列表 + 头部切换菜单；在 GitBranchItem 之上补上游与领先落后） */
export interface GitBranchInfo {
  name: string;
  current: boolean;
  /** 上游分支短名（origin/main）；未设置上游为 null */
  upstream: string | null;
  ahead: number;
  behind: number;
  /** 上游已不存在（远端分支被删） */
  gone: boolean;
  /** 分支顶端提交短 hash / 主题 */
  last_hash: string;
  last_subject: string;
}

export interface GitTagInfo {
  name: string;
  /** 指向提交的短 hash（附注标签取剥壳后的提交） */
  short: string;
}

/** 仓库概览（Git 视图一次拉全；非仓库返回 null） */
export interface GitRepoInfo {
  repo_root: string;
  /** 当前分支名；游离 HEAD 时为 "HEAD" */
  branch: string;
  upstream: string | null;
  /** 上游指向的提交短 hash（历史视图打「origin/x」标签） */
  upstream_short: string | null;
  ahead: number;
  behind: number;
  dirty: number;
  /** 远端名与 URL（上游所在远端，无上游回落 origin） */
  remote_name: string | null;
  remote_url: string | null;
  /** 最近一次 fetch 的 Unix 毫秒；从未 fetch 为 null */
  last_fetch_ms: number | null;
  branches: GitBranchInfo[];
  tags: GitTagInfo[];
  /** 待推送提交（上游..HEAD，新→旧） */
  pending: GitCommit[];
}

export const gitRepoInfo = (dir: string) =>
  invoke<GitRepoInfo | null>("git_repo_info", { dir });

/** 单文件增删行数（二进制为 null） */
export interface GitNumStat {
  path: string;
  additions: number | null;
  deletions: number | null;
}

/** 单文件增删行数：opts 缺省 = 工作区（含已暂存）⇄ HEAD；commit = 该提交 ⇄ 父提交
 *  （againstWorktree = ⇄ 工作区）。未跟踪文件不在 diff 里（无行数）。 */
export const gitNumstat = (dir: string, opts?: { commit?: string; againstWorktree?: boolean }) =>
  invoke<GitNumStat[]>("git_numstat", {
    dir,
    commit: opts?.commit ?? null,
    againstWorktree: opts?.againstWorktree ?? null,
  });

/** 未跟踪文件的新增内容 diff（整文件新增；文件非未跟踪返回 null） */
export const gitUntrackedDiff = (dir: string, file: string) =>
  invoke<string | null>("git_untracked_diff", { dir, file });

/** git fetch（只获取不合并；流式同 pull/push：id 配对 git-output 事件流） */
export const gitFetch = (dir: string, id?: string) =>
  invoke<string>("git_fetch", { dir, id: id ?? "" });

/** 新建分支并切换（未提交改动留在工作区） */
export const gitCreateBranch = (dir: string, name: string) =>
  invoke<void>("git_create_branch", { dir, name });


/** 复制条目到目标目录；返回实际创建路径列表（冲突自动改名，供撤销记录） */
export const copyEntries = async (paths: string[], dest: string) => {
  const created = await invoke<string[]>("copy_entries", { paths, dest });
  noteSelfMutatedDirs([dest]);
  return created;
};

/** 移动条目到目标目录；返回 (源, 目标) 路径对（供撤销反向移动） */
export const moveEntries = async (paths: string[], dest: string) => {
  const pairs = await invoke<[string, string][]>("move_entries", { paths, dest });
  noteSelfMutatedDirs([dest, ...paths.map(parentOfPath)]);
  return pairs;
};

/** 扫描复制/移动前需用户裁决的同名冲突（同名目录可合并，不返回冲突） */
export const scanConflicts = (paths: string[], dest: string) =>
  invoke<import("./types").TransferConflict[]>("scan_conflicts", { paths, dest });

/** 扫描粘贴到远程目录前的同名冲突（源可为本地路径或 sftp URL；语义同本地 scanConflicts） */
export const sftpScanConflicts = (paths: string[], dest: string) =>
  invoke<import("./types").TransferConflict[]>("sftp_scan_conflicts", { paths, dest });

/** 扫描「远程 → 本地」粘贴前的同名冲突（源 sftp URL，目标本地目录；语义同本地 scanConflicts） */
export const sftpScanDownloadConflicts = (paths: string[], dest: string) =>
  invoke<import("./types").TransferConflict[]>("sftp_scan_download_conflicts", { paths, dest });

/** v0.28.0 目录复制语义：顶层同名目录重复检测 + `name (2)` 建议名 */
export interface DirDuplicate {
  src: string;
  suggest: string;
}
export const scanDirDuplicates = (paths: string[], dest: string) =>
  invoke<DirDuplicate[]>("scan_dir_duplicates", { paths, dest });

/** 按冲突裁决表复制，返回实际创建路径（供撤销记录） */
export const copyEntriesPlan = async (
  paths: string[],
  dest: string,
  resolutions: import("./types").ResolutionPlan,
) => {
  const created = await invoke<string[]>("copy_entries_plan", { paths, dest, resolutions });
  noteSelfMutatedDirs([dest]);
  return created;
};

/** 按冲突裁决表移动，返回 (源, 目标) 路径对（供撤销反向移动） */
export const moveEntriesPlan = async (
  paths: string[],
  dest: string,
  resolutions: import("./types").ResolutionPlan,
) => {
  const pairs = await invoke<[string, string][]>("move_entries_plan", { paths, dest, resolutions });
  noteSelfMutatedDirs([dest, ...paths.map(parentOfPath)]);
  return pairs;
};

/** 系统剪贴板中的文件列表（跨应用粘贴）；cut=true 表示剪切/移动语义，
 *  null = 该平台系统剪贴板不表达剪切语义（macOS Finder 无文件剪切） */
export interface ClipboardFiles {
  paths: string[];
  cut: boolean | null;
}

/** 把文件列表写入系统剪贴板（跨应用复制/剪切，best-effort；cut=true 资源管理器按移动处理） */
export const clipboardWriteFiles = (paths: string[], cut = false) =>
  invoke<void>("clipboard_write_files", { paths, cut });

/** 从系统剪贴板读取文件列表（跨应用粘贴，无文件时 paths 为空） */
export const clipboardReadFiles = () =>
  invoke<ClipboardFiles>("clipboard_read_files");

/** 清空系统剪贴板：消费外部剪切（移动粘贴完成）后调用，避免残留失效的剪切项 */
export const clipboardClearFiles = () =>
  invoke<void>("clipboard_clear_files");

/**
 * 发起原生 OLE 拖拽（Windows：CF_HDROP 文件引用），阻塞到松手，
 * 返回最终投放效果（0 = 无目标/取消，1 = copy，2 = move，4 = shortcut）。
 * 空列表为 no-op（前端启动时的能力探测）。
 * opts.cancelOnRightButton：拖动中按下右键取消——OLE 拖拽期间页面收不到键鼠事件，
 * 「右键取消」只能由原生侧 DropSource 实现；仅搜索结果拖拽传 true（窗格拖拽行为不变）。
 */
export const dragOutFiles = (paths: string[], opts?: { cancelOnRightButton?: boolean }) =>
  invoke<number>("drag_out_files", {
    paths,
    cancelOnRightButton: opts?.cancelOnRightButton === true,
  });

/**
 * 修饰键实时状态（v0.34）：Windows 启用 Tauri 原生拖放后事件不带按键状态，
 * 应用内拖出「按住 Alt = 移动」在投放时查询。非 Windows 恒为未按下。
 */
export interface ModifierState {
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
}

export const queryModifiers = () => invoke<ModifierState>("query_modifiers");

export const renameEntry = async (path: string, newName: string) => {
  const renamed = await invoke<string>("rename_entry", { path, newName });
  noteSelfMutatedDirs([parentOfPath(path)]);
  return renamed;
};

export const deleteEntries = async (paths: string[]) => {
  await invoke<void>("delete_entries", { paths });
  noteSelfMutatedDirs(paths.map(parentOfPath));
};

/** 永久删除（绕过回收站，不可恢复） */
export const permanentDeleteEntries = async (paths: string[]) => {
  await invoke<void>("permanent_delete_entries", { paths });
  noteSelfMutatedDirs(paths.map(parentOfPath));
};

/** 从回收站还原（撤销删除），返回还原的路径 */
export const restoreFromTrash = async (paths: string[]) => {
  const restored = await invoke<string[]>("restore_from_trash", { paths });
  noteSelfMutatedDirs(restored.map(parentOfPath));
  return restored;
};

/** 取消进行中的本地复制/移动（id 来自 transfer-progress 事件载荷） */
export const cancelTransfer = (id: string) => invoke<void>("cancel_transfer", { id });

/** 文件占用探测（feat/file-lock）：逐路径返回占用状态与占用进程清单 */
export const probeFileLock = (paths: string[]) =>
  invoke<FileLockStatus[]>("probe_file_lock", { paths });

/** 结束占用进程（SIGTERM / TerminateProcess）。危险操作，调用方需二次确认 */
export const killProcess = (pid: number) => invoke<void>("kill_process", { pid });

/** 全量替换目录内容监视集合（本地窗格当前目录；变化经 fs://changed 事件回推） */
export const fsWatchSet = (dirs: string[]) => invoke<void>("fs_watch_set", { dirs });

export const createDir = async (parent: string, name: string) => {
  const created = await invoke<string>("create_dir", { parent, name });
  noteSelfMutatedDirs([parent]);
  return created;
};

export const createFile = async (parent: string, name: string) => {
  const created = await invoke<string>("create_file", { parent, name });
  noteSelfMutatedDirs([parent]);
  return created;
};

/** 快捷方式创建结果：实际生成的快捷方式路径（v0.46） */
export interface ShortcutOutcome {
  created: string[];
}

/** v0.46 创建快捷方式（Windows .lnk / unix 符号链接）；toDesktop 落桌面否则同级 */
export const createShortcuts = async (paths: string[], toDesktop: boolean, linkSuffix: string) => {
  const outcome = await invoke<ShortcutOutcome>("create_shortcuts", { paths, toDesktop, linkSuffix });
  noteSelfMutatedDirs(outcome.created.map(parentOfPath));
  return outcome;
};

/** v0.46 系统集成（Explorer/Finder 右键）状态：仅 Windows 有运行时注册能力 */
export interface ShellIntegrationStatusView {
  supported: boolean;
  directory: boolean;
  background: boolean;
  files: boolean;
}

export const shellIntegrationStatus = () => invoke<ShellIntegrationStatusView>("shell_integration_status");

/** 注册 Explorer 右键「用 R-Dir 打开」（HKCU 免管理员；label 随前端语言） */
export const shellIntegrationRegister = (label: string) =>
  invoke<void>("shell_integration_register", { label });

/** 注销 Explorer 右键集成 */
export const shellIntegrationUnregister = () => invoke<void>("shell_integration_unregister");

/** v0.60 默认文件管理器 / Win+E 接管状态（仅 Windows 有真值） */
export interface ShellModeStatusView {
  supported: boolean;
  defaultManager: boolean;
  winE: boolean;
  autostart: boolean;
  staleExe: string | null;
  conflict: boolean;
  hotkeyRegistered: boolean;
}

export const shellModeStatus = () => invoke<ShellModeStatusView>("shell_mode_status");

/** v0.60 托盘菜单文案（随界面语言切换；Rust 侧重建议程菜单） */
export const shellModeSetTrayLabels = (openLabel: string, quitLabel: string) =>
  invoke<void>("shell_mode_set_tray_labels", { openLabel, quitLabel });

/** 设为默认文件管理器（HKCU Directory/Drive open 动词，免管理员） */
export const defaultManagerEnable = () => invoke<void>("default_manager_enable");

/** 取消默认文件管理器（按备份逐值还原） */
export const defaultManagerDisable = () => invoke<void>("default_manager_disable");

/** 接管 Win+E（写 DisabledHotkeys + 登录自启，并尝试注册 Super+E） */
export const winEEnable = () => invoke<void>("win_e_enable");

/** 取消 Win+E（注销热键、还原注册表、移除托盘） */
export const winEDisable = () => invoke<void>("win_e_disable");

/** 重启资源管理器后重试注册 Win+E */
export const winERetry = () => invoke<void>("win_e_retry");

/** 重启资源管理器（关闭所有已打开的资源管理器窗口） */
export const restartExplorer = () => invoke<void>("restart_explorer");

/** 压缩选中条目到 target_dir（zip / tar / tgz，仅打包）；返回生成文件路径 */
export const compressItems = async (
  paths: string[],
  targetDir: string,
  format: "zip" | "tar" | "tgz",
) => {
  const out = await invoke<string>("compress_items", { paths, targetDir, format });
  noteSelfMutatedDirs([targetDir]);
  return out;
};

/** 解压结果：落点 + 统计（v0.32） */
export interface ExtractOutcome {
  dest: string;
  files: number;
  skipped: number;
  bytes: number;
}

/**
 * 解压压缩包（v0.32）：zip / tar 系 / gz / bz2 内置解码，rar / 7z / tar.xz 走系统 tar。
 * mode：smart = 单顶层条目且不冲突 → targetDir 本身，否则 targetDir/<归档名>/；
 *       folder = 无条件 targetDir/<归档名>/。
 * 密码信号：「需要密码」（未提供）/「密码错误」（提供但不对），前端弹密码框重试。
 */
export const extractArchive = async (
  path: string,
  targetDir: string,
  mode: "smart" | "folder",
  password?: string,
  overwrite?: boolean,
  /** v0.54 单文件/多选解压：规范化条目名列表（仅 zip；缺省全部） */
  only?: string[],
) => {
  const outcome = await invoke<ExtractOutcome>("extract_archive", {
    path,
    targetDir,
    mode,
    password: password ?? null,
    overwrite: overwrite ?? false,
    only: only ?? null,
  });
  noteSelfMutatedDirs([targetDir]);
  return outcome;
};

// ==================== 压缩包查看插件（v0.54；zip 不落地浏览） ====================

/** zip 条目行（目录行由后端聚合子树字节/文件数；index 供读单条目/解压选中定位） */
export interface ZipEntry {
  name: string;
  isDir: boolean;
  /** 文件 = 自身解压后大小；目录 = 子树合计 */
  size: number;
  /** 目录 = 子树文件数（文件恒 0） */
  files: number;
  modified: number | null;
  index: number;
  encrypted: boolean;
}

export interface ZipListing {
  /** "zip" | "tar"（tar 家族只读浏览：删/加条目仅 zip 支持） */
  kind: string;
  entries: ZipEntry[];
  totalFiles: number;
  totalBytes: number;
  encrypted: boolean;
}

export interface ZipFileContent {
  base64: string;
  size: number;
  truncated: boolean;
}

/** 列压缩包内目录（dir="" = 根；dir="a/b"；AES 加密包需密码 → NEED_PASSWORD 契约） */
export const zipList = (path: string, dir: string, password?: string) =>
  invoke<ZipListing>("zip_list", { path, dir, password: password ?? null });

/** 读单条目 ≤10MB（base64；超限 ARCHIVE_FILE_TOO_BIG） */
export const zipReadFile = (path: string, index: number, password?: string) =>
  invoke<ZipFileContent>("zip_read_file", { path, index, password: password ?? null });

/** 删除压缩包内条目（目录含后代；非 UTF-8 名包 → ARCHIVE_EDIT_UNSUPPORTED） */
export const zipDeleteEntries = (path: string, names: string[], password?: string) =>
  invoke<{ removed: number }>("zip_delete_entries", {
    path,
    names,
    password: password ?? null,
  });

/** 添加本地文件到压缩包内目录：撞名返回 conflicts 交前端确认后带 overwrite 重发 */
export const zipAddFiles = (
  path: string,
  destDir: string,
  paths: string[],
  overwrite?: boolean,
  password?: string,
) =>
  invoke<{ added: number; conflicts: string[] }>("zip_add_files", {
    path,
    destDir,
    paths,
    overwrite: overwrite ?? false,
    password: password ?? null,
  });

/**
 * 内容搜索（默认字面量关键词；includeHidden 含 `.` 开头项，useRegex 按正则解析；
 * maxDepth 限递归层数，null 不限；excludeGlobs 为 vscode 风格排除模式，目录命中整棵剪枝）
 */
export const searchContent = (
  query: string,
  dir: string,
  recursive: boolean,
  caseSensitive: boolean,
  includeHidden: boolean,
  useRegex: boolean,
  maxDepth: number | null = null,
  excludeGlobs: string[] = [],
) =>
  invoke<SearchMatch[]>("search_content", {
    query,
    dir,
    recursive,
    caseSensitive,
    includeHidden,
    useRegex,
    maxDepth,
    excludeGlobs,
  });

/** v0.46 启动路径拉取（冷启动 argv / macOS odoc；仅桌面端有值，拉取即清空） */
export const launchPathsTake = () =>
  invoke<{ path: string; isDir: boolean }[]>("launch_paths_take");

/** fd 快速文件检索（glob=true 通配符否则正则；显式大小写开关；递归；
 * isDir/exts 类型过滤（搜索面板「类型」下拉）：目录性要求 + 扩展名白名单（小写无点），
 * null = 不约束；后端在 500 条截断前生效） */
export const findFiles = (
  pattern: string,
  dir: string,
  showHidden: boolean,
  maxDepth: number | null,
  glob: boolean,
  caseSensitive: boolean,
  isDir: boolean | null = null,
  exts: string[] | null = null,
  minSize: number | null = null,
  maxSize: number | null = null,
  afterMs: number | null = null,
  beforeMs: number | null = null,
) =>
  invoke<FindEntry[]>("find_files", {
    pattern,
    dir,
    showHidden,
    maxDepth,
    glob,
    caseSensitive,
    isDir,
    exts,
    minSize,
    maxSize,
    afterMs,
    beforeMs,
  });

// ==================== 全盘索引（v0.45，默认关闭） ====================

/** 索引状态轮询（顺带在后端同步插件开关） */
export const indexStatus = () => invoke<IndexStatusView>("index_status");

/** 全盘索引检索（子串/通配/正则按文件名整段匹配；showHidden=false 过滤 `.` 开头项；
 * isDir/exts 类型过滤（搜索面板「类型」下拉）：目录性要求 + 扩展名白名单（小写无点），
 * null = 不约束；后端在 500 条截断前生效） */
export const indexSearch = (
  query: string,
  caseSensitive: boolean,
  glob: boolean,
  regex: boolean,
  isDir: boolean | null = null,
  exts: string[] | null = null,
  showHidden = false,
  minSize: number | null = null,
  maxSize: number | null = null,
  afterMs: number | null = null,
  beforeMs: number | null = null,
) =>
  invoke<IndexHit[]>("index_search", {
    query,
    caseSensitive,
    glob,
    regex,
    isDir,
    exts,
    showHidden,
    minSize,
    maxSize,
    afterMs,
    beforeMs,
  });

/** 手动全量重建（后台线程 ≤2s 内响应，构建期间旧索引继续可查） */
export const indexRebuild = () => invoke<void>("index_rebuild");

/** 索引配置读取（roots + 排除清单 + 扫描选项） */
export const indexGetConfig = () => invoke<IndexConfigFile>("index_get_config");

/** 索引配置写入（落盘后指纹/选项变化自动生效：重建 / 重建监视器 / 间隔即时切换） */
export const indexSetConfig = (
  roots: string[],
  exclusions: string[],
  nameExclusions: string[],
  indexHidden: boolean,
  fileMode: IndexConfigFile["fileMode"],
  excludeExts: string[],
  includeExts: string[],
  rescanIntervalSecs: number,
  watchEnabled: boolean,
) =>
  invoke<void>("index_set_config", {
    roots,
    exclusions,
    nameExclusions,
    indexHidden,
    fileMode,
    excludeExts,
    includeExts,
    rescanIntervalSecs,
    watchEnabled,
  });

// ==================== SFTP 远程服务器 ====================

export const sftpListServers = () =>
  invoke<SftpServerView[]>("sftp_list_servers");

export const sftpMasterKeyStatus = () =>
  invoke<MasterKeyStatus>("sftp_master_key_status");

export const sftpSetMasterKey = (key: string) =>
  invoke<void>("sftp_set_master_key", { key });

export const sftpResetMasterKey = () =>
  invoke<void>("sftp_reset_master_key");

export const sftpSaveServer = (server: SftpServerConfig) =>
  invoke<SftpServerView[]>("sftp_save_server", { server });

export const sftpRemoveServer = (id: string) =>
  invoke<SftpServerView[]>("sftp_remove_server", { id });

/** 批量设置服务器分组（侧边栏拖拽换组 / 分组整体重命名共用）；返回最新清单 */
export const sftpSetServerGroup = (ids: string[], group: string) =>
  invoke<SftpServerView[]>("sftp_set_server_group", { ids, group });

/** 连接 SFTP 服务器。requestId 非空时该次建连可经 sftpCancelConnect 掐断
 *  （连接框「取消」）；缺省不可取消（侧栏重连/会话恢复等无取消入口的调用方）。
 *  后端另有建连整体时限兜底，任何调用方都不会永远挂着 */
export const sftpConnect = (server: SftpServerConfig, opts?: { requestId?: string }) =>
  invoke<SftpServerView>("sftp_connect", { server, requestId: opts?.requestId ?? null });

/** 掐断进行中的 SFTP 建连（requestId = 发起 sftpConnect 时传的同值）；该次连接
 *  已结束则为空操作。关框即刻生效，不必等它返回 */
export const sftpCancelConnect = (requestId: string) =>
  invoke<void>("sftp_cancel_connect", { requestId });

export const sftpDisconnect = (id: string) =>
  invoke<void>("sftp_disconnect", { id });

/** 下载远程文件到打开临时目录，返回本地路径（供 opener 打开）。
 *  目录取设置 → 远程临时的配置（空 = 后端默认），调用方无需关心 */
export const sftpDownload = (path: string) =>
  invoke<string>("sftp_download", { path, localDir: loadRemoteTempDir() || null });

/** 下载远程文件到指定本地目录（粘贴/拖拽 远程→本地），返回本地路径；
 *  overwrite=true 直接覆盖同名（冲突裁决「覆盖」或拖拽经覆盖确认后）；
 *  name 为冲突裁决「改名」后的顶层落点名（缺省按远程原名，overwrite=false 时
 *  同名自动加 " (n)" 后缀——粘贴流程已先弹窗裁决，不再走静默改名） */
export const sftpDownloadTo = (
  localDir: string,
  path: string,
  overwrite = false,
  name?: string,
) => invoke<string>("sftp_download_to", { localDir, path, overwrite, name: name ?? null });

/** 上传本地文件到远程目录（拖拽/复制）。taskId 为前端预登记的任务 id
 *  （并发上传时用于任务面板行与进度的精确配对；缺省由后端自动生成） */
export const sftpUpload = (local: string, dest: string, name: string, taskId?: string) =>
  invoke<string>("sftp_upload", { local, dest, name, taskId: taskId ?? null });

/** v0.44.0 SFTP↔SFTP 中转（同服务器跨目录或跨服务器）：后端先下载到远程临时目录的
 *  sftp/<源host>/relay-*（名称保真），再上传到 destDir/name，暂存用完即删；
 *  进度/取消与上传下载同构（一个 sftp: 取消 id 覆盖两段），返回目标远程 URL */
export const sftpRelay = (src: string, destDir: string, name: string) =>
  invoke<string>("sftp_relay", { src, destDir, name, localDir: loadRemoteTempDir() || null });

export const sftpMkdir = (dir: string, name: string) =>
  invoke<string>("sftp_mkdir", { dir, name });

export const sftpCreateFile = (dir: string, name: string) =>
  invoke<string>("sftp_create_file", { dir, name });

export const sftpDelete = (paths: string[]) =>
  invoke<void>("sftp_delete", { paths });

export const sftpRename = (path: string, newName: string) =>
  invoke<string>("sftp_rename", { path, newName });

/** 同服务器剪切粘贴：服务器端一次 rename（posix-rename 覆盖语义），不走中转 */
export const sftpMove = (src: string, destDir: string, name: string) =>
  invoke<string>("sftp_move_entry", { src, destDir, name });

// ---- v0.39 NFS 插件命令（事件/取消与 SFTP 同构；连接在导航时自动建立，无服务器管理） ----

/** 下载 NFS 文件到打开临时目录，返回本地路径（供 opener 打开） */
export const nfsDownload = (path: string) =>
  invoke<string>("nfs_download", { path, localDir: loadRemoteTempDir() || null });

/** 下载 NFS 路径到指定本地目录（粘贴/拖拽 远程→本地，递归），返回本地路径 */
export const nfsDownloadTo = (localDir: string, path: string, overwrite = false) =>
  invoke<string>("nfs_download_to", { localDir, path, overwrite });

/** 上传本地文件到 NFS 远程目录（拖拽/复制） */
export const nfsUpload = (local: string, dest: string, name: string) =>
  invoke<string>("nfs_upload", { local, dest, name });

export const nfsMkdir = (dir: string, name: string) =>
  invoke<string>("nfs_mkdir", { dir, name });

export const nfsCreateFile = (dir: string, name: string) =>
  invoke<string>("nfs_create_file", { dir, name });

export const nfsDelete = (paths: string[]) =>
  invoke<void>("nfs_delete", { paths });

export const nfsRename = (path: string, newName: string) =>
  invoke<string>("nfs_rename", { path, newName });

// ---- v0.31 远程打开临时目录管理 + 服务器清单导出/导入（v0.37 起后端无关、目录可配置） ----

/** 远程文件「打开」临时目录占用信息（路径/文件数/字节，可整体清理） */
export interface RemoteTempInfo {
  path: string;
  files: number;
  bytes: number;
}

/** 查询远程打开临时目录占用（未配置时为后端默认目录） */
export const remoteTempInfo = () =>
  invoke<RemoteTempInfo>("remote_temp_info", { localDir: loadRemoteTempDir() || null });

/** 清空远程打开临时目录，返回释放的字节数 */
export const remoteTempClear = () =>
  invoke<number>("remote_temp_clear", { localDir: loadRemoteTempDir() || null });

/** 导出结果：exported 台数；encrypted = 文件含密文密码（导入时需输入这把主密码） */
export interface SftpExportSummary {
  exported: number;
  encrypted: boolean;
}

/** 导出服务器清单到目标文件。存在明文保存的密码且未解锁主密钥 → 抛 NEED_MASTER_KEY
 *  （前端弹主密码框后带 masterKey 重试；后端用它就地加密并落盘） */
export const sftpExportServers = (target: string, exportedAt: string, masterKey?: string) =>
  invoke<SftpExportSummary>("sftp_export_servers", {
    target,
    exportedAt,
    masterKey: masterKey ?? null,
  });

/** 导入结果：imported 新增台数；skipped 本机已有同 id 跳过台数 */
export interface SftpImportSummary {
  imported: number;
  skipped: number;
}

/** 导入服务器清单；文件含加密密码而未给主密码 → 抛 NEED_MASTER_KEY（弹框重试） */
export const sftpImportServers = (filePath: string, masterKey?: string) =>
  invoke<SftpImportSummary>("sftp_import_servers", {
    filePath,
    masterKey: masterKey ?? null,
  });

// ---- 会话保存 / 恢复（v0.3.0） ----
export const sessionSave = (layout: SessionLayout) =>
  invoke<void>("session_save", { layout });

export const sessionLoad = () =>
  invoke<SessionLayout | null>("session_load");

/** 清除已保存会话（v0.34「不保存并退出」用；文件不存在时静默成功） */
export const sessionClear = () =>
  invoke<void>("session_clear");

// ---- 标签收藏夹（favorites.json，独立于退出时的整体会话保存） ----
export const favoritesLoad = async (): Promise<TabFavorite[] | null> => {
  const file = await invoke<{ version: number; items: TabFavorite[] } | null>(
    "favorites_load",
  );
  return file ? file.items : null;
};

export const favoritesSave = (items: TabFavorite[]) =>
  invoke<void>("favorites_save", { items });

/** v0.23 退出确认后放行下一次应用退出（否则 Rust 侧 prevent_exit 会拦住 exit(0)） */
export const allowExit = () => invoke<void>("allow_exit");

// ---- 目录大小统计（v0.16 右键「属性」） ----
export const computeSize = (id: string, paths: string[]) =>
  invoke<import("./types").SizeStat>("compute_size", { id, paths });

export const cancelSize = (id: string) =>
  invoke<void>("cancel_size", { id });

// ---- 目录差异比对（v0.17 / v0.18 进度与取消） ----
export const diffDirs = (
  id: string,
  left: string,
  right: string,
  level: number,
  caseSensitive: boolean,
  mtimeToleranceMs: number,
) =>
  invoke<import("./types").DiffOutcome>("diff_dirs", {
    id,
    left,
    right,
    level,
    caseSensitive,
    mtimeToleranceMs,
  });

/** 取消进行中的差异比对 */
export const cancelDiff = (id: string) => invoke<void>("cancel_diff", { id });

// ---- v0.19 文本比较 ----

/**
 * 任意两侧（本地/SFTP/HTTP）的行级文本比较；encoding 为 WhatWG 标签（gbk/big5/…，缺省 UTF-8），两侧同时应用。
 * ignorePatterns（v0.46）：忽略正则列表，匹配片段比较时掩码（展示保留原文），日志时间戳等噪声行据此按 eq 对齐。
 */
export const diffTextFiles = (
  left: string,
  right: string,
  encoding?: string,
  ignorePatterns?: string[],
) =>
  invoke<import("./types").TextDiffOutcome>("diff_text_files", {
    left,
    right,
    encoding: encoding && encoding !== "utf-8" ? encoding : null,
    ignorePatterns: ignorePatterns && ignorePatterns.length > 0 ? ignorePatterns : null,
  });

/** 读取文本文件内容（.patch/.diff 解析用；支持 SFTP/HTTP 路径） */
export const readTextFile = (path: string) =>
  invoke<import("./types").TextFileContent>("read_text_file", { path });

/**
 * v0.34 保存文本比较一侧的编辑：整份行数组写回原文件。
 * 本地直写；SFTP 写临时文件后原名覆盖回传；HTTP 远端只读（后端拒绝）。
 * eol 为该侧原行尾格式（lf/crlf/mixed/none）；encoding 为当前比较编码（WhatWG 标签）。
 */
export const writeTextSide = (path: string, lines: string[], eol: string, encoding?: string) =>
  invoke<void>("write_text_file", {
    path,
    lines,
    eol,
    encoding: encoding && encoding !== "utf-8" ? encoding : null,
  });

/** 读取单个路径的元信息（「属性」统计当前目录用） */
export const statEntry = (path: string) =>
  invoke<FileEntry>("stat_entry", { path });

/** 本地文件指纹（v0.37 覆盖确认弹窗）：与输入等长返回；目录/不可读条目 size/md5 为 null */
export interface FileFingerprint {
  path: string;
  size: number | null;
  /** 十六进制小写；目录 / 不可读时为 null */
  md5: string | null;
}
export const fileFingerprints = (paths: string[]) =>
  invoke<FileFingerprint[]>("file_fingerprints", { paths });

// ---- 窗口分享（v0.7） ----
export const shareCreate = (
  dir: string,
  allowParent: boolean,
  maxConns: number,
  expiresHours: number | null
) =>
  invoke<import("./types").ShareCreateResult>("share_create", {
    dir,
    allowParent,
    maxConns,
    expiresHours,
  });

export const shareList = () =>
  invoke<import("./types").ShareSessionView[]>("share_list");

export const shareStop = (id: string) =>
  invoke<void>("share_stop", { id });

export const shareStopByDir = (dir: string) =>
  invoke<number>("share_stop_by_dir", { dir });

// ---- v0.27 图标自由摆放位置（应用数据目录集中存储，按目录路径索引） ----

/** 槽位坐标（列, 行），分辨率无关；目录 → 条目名 → 槽位 */
export type IconPositionMap = Record<string, Record<string, [number, number]>>;

export const iconPositionsLoad = () =>
  invoke<IconPositionMap>("icon_positions_load");

export const iconPositionsSave = (positions: IconPositionMap) =>
  invoke<void>("icon_positions_save", { positions });

// ---- v0.27 缩略图（画廊模式；本地图片文件，PNG base64 data URL 返回） ----

export const thumbGet = (path: string, size: number) =>
  invoke<string | null>("thumb_get", { path, size });

// ---- v0.28 预览原图（预览栏；原字节 data URL，GIF 保动画；不支持/过大返回 null） ----

export const previewData = (path: string) =>
  invoke<string | null>("preview_data", { path });

// ---- v0.42 未知类型内容探测（text-probe 路由 + 浏览模式懒收录共用；仅本地路径） ----

export const probeLocalFile = (path: string) =>
  invoke<import("./types").ProbeResult>("probe_local_file", { path });

// ---- v0.55 表格预览（xlsx/xlsm/xlsb/xls/ods 只读解析；不支持/非本地返回 null） ----

export const sheetInfo = (path: string) =>
  invoke<import("./types").SheetInfo | null>("sheet_info", { path });

export const sheetRead = (
  path: string,
  sheet: string,
  rowStart: number,
  rowEnd: number,
  maxCols: number,
) =>
  invoke<import("./types").SheetData | null>("sheet_read", {
    path,
    sheet,
    rowStart,
    rowEnd,
    maxCols,
  });

/** v0.63 全量搜索：scope=current 搜指定工作表 / all 搜全部工作表（含隐藏表）。
 *  budgetBytes=0 表示不限；超限时返回 budgetExceeded 且不解析。 */
export const sheetSearch = (
  path: string,
  sheet: string | null,
  scope: import("./types").SheetSearchScope,
  query: string,
  maxHits: number,
  budgetBytes: number,
) =>
  invoke<import("./types").SheetSearchResult | null>("sheet_search", {
    path,
    sheet,
    scope,
    query,
    maxHits,
    budgetBytes,
  });

// ---- v0.57 XML 树形预览（xml_preview::xml_outline；仅本地，非本地返回 null） ----

export const xmlOutline = (path: string) =>
  invoke<import("./types").XmlOutline | null>("xml_outline", { path });

// ---- v0.55 系统原生文件图标（按扩展名/exe 按文件；不支持平台/无关联返回 null） ----

export const nativeIconGet = (ext: string, path: string | null, size: number) =>
  invoke<string | null>("native_icon_get", { ext, path, size });
