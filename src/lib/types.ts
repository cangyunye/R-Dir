/** 与 Rust 端 FileEntry 对应 */
export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink: boolean;
  size: number;
  /** Unix 毫秒时间戳 */
  modified: number | null;
  created: number | null;
  permissions: string;
  extension: string;
}

export interface VolumeInfo {
  name: string;
  path: string;
  kind: string;
  /** 已用 / 总容量（字节）：侧边栏用量条数据源；网络卷或查询失败为 null（不画条） */
  used_bytes: number | null;
  total_bytes: number | null;
}

export interface QuickAccessItem {
  key: string;
  path: string;
}

export type SortKey = "name" | "size" | "modified" | "type";
export type SortDir = "asc" | "desc";

/** 主题颜色模式：显式浅色/深色，或跟随系统（随系统深浅色实时切换） */
export type ThemeMode = "light" | "dark" | "system";

/** 窗格视图模式（v0.27.0）：详情列表 / 大图标（可自由摆放，v0.67 起图片等类型自带缩略图）；
 *  v0.52 增树形列表（tree，访达式行内展开目录树，懒加载子目录）。
 *  旧会话里的 gallery 在恢复时归并为 icons（画廊已并入大图标模式）。 */
export type ViewMode = "details" | "icons" | "tree";
/** 大图标的图标档位（px） */
export const ICON_SIZES = [48, 64, 96, 128] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** 单个窗格（pane）的独立浏览状态 */
export interface PaneState {
  id: number;
  path: string;
  title: string;
  history: string[];
  histIndex: number;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  sortKey: SortKey;
  sortDir: SortDir;
  /** v0.8 窗口级缩放（0.5–2.0，Ctrl+滚轮，随会话保存） */
  zoom: number;
  /** v0.27 视图模式（每窗格独立，随会话保存） */
  viewMode: ViewMode;
  /** v0.27 大图标档位（随会话保存） */
  iconSize: IconSize;
  /** 选中条目路径，首项为主选中 */
  selection: string[];
  /** 自增计数，用于触发刷新 */
  refreshKey: number;
  /** 虚拟标签目录（tags://<tagId>）：存在时该窗格显示标签视图而非目录列表 */
  tagId?: string;
  /** v0.66 Git 虚拟视图（git://<仓库路径>）：存在时该窗格显示 Git 视图而非目录列表。
   *  与 tagId 不同——path 仍是真实仓库目录（刷新 / 终端 / 新建等文件系统命令照常可用），
   *  git:// 只是地址栏与导航历史里的写法 */
  gitView?: GitPaneView;
  /** 会话恢复的 SFTP 窗格：不自动连接，窗格中央询问「连接/重新连接」或关闭本窗口。
   *  error 非空表示上次连接失败，按钮切为「重新连接」。 */
  sftpPrompt?: SftpConnectPrompt;
}

/** SFTP 恢复窗格的居中连接提示（瞬时状态，不写入会话） */
export interface SftpConnectPrompt {
  serverId: string;
  /** 上次连接失败原因；null/缺省 = 尚未尝试连接 */
  error?: string | null;
}

/** Git 视图窗格状态 */
export interface GitPaneView {
  /** 视图绑定的仓库目录（= 打开时的 pane.path）。渲染条件是它与 pane.path 仍指向同一
   *  目录——任何绕过 patchPane 的导航改了 pane.path，视图自动失效，不会跟着路径漂到别的目录 */
  path: string;
  /** 当前子视图（随会话保存） */
  view: "changes" | "history";
  /** 打开后聚焦的更改文件（右键文件 → Git 提交…；绝对路径或仓库根相对，用完即清） */
  focus?: string;
  /** 聚焦请求的时间戳：视图已开着时再次右键同一文件，靠它区分「新请求」与「已处理」 */
  focusAt?: number;
}

/** 分割方向：row = 左右并排，col = 上下堆叠 */
export type SplitDir = "row" | "col";

export interface SplitNode {
  type: "split";
  id: number;
  dir: SplitDir;
  /** 第一个子节点占比 0.1–0.9 */
  ratio: number;
  a: PaneNode;
  b: PaneNode;
}

export type PaneNode = { type: "pane"; paneId: number } | SplitNode;

/** 窗格拖拽停靠边：把源窗格停靠到目标窗格的左 / 右 / 上 / 下侧（中心交换区由 UI 判定） */
export type PaneDockEdge = "left" | "right" | "top" | "bottom";

/** 标签页：一棵 pane 树 + 全部 pane 状态 */
export interface TabState {
  id: number;
  /** 自动标题（随活动窗格路径变化） */
  title: string;
  /** 用户右键自定义标题；存在时优先展示，随会话保存 */
  customTitle?: string;
  root: PaneNode;
  /** 当前聚焦的 pane id */
  activePane: number;
  panes: Record<number, PaneState>;
}

/** 应用内剪贴板（复制/剪切），跨 pane、跨标签共享 */
export type ClipOp = "copy" | "cut";
export interface ClipboardState {
  op: ClipOp;
  paths: string[];
  /** 复制/剪切发起后系统剪贴板文件列表的快照指纹（lib/clipboard-source.ts）：
   *  粘贴时比对，判断期间是否有别的应用动过系统剪贴板。
   *  undefined = 快照还没拍完；null = 当时读不到系统剪贴板 */
  sysKey?: string | null;
}

/** 一条同名冲突（Rust ops::Conflict，camelCase） */
export interface TransferConflict {
  src: string;
  dest: string;
  srcKind: "file" | "dir";
  destKind: "file" | "dir";
  /** 默认改名（`name_1.ext`） */
  suggest: string;
}

/** 单条冲突裁决（Rust ops::Resolution 的 wire 格式） */
export type TransferResolution =
  | { action: "overwrite" }
  | { action: "skip" }
  | { action: "rename"; name: string };

/** dest 路径 → 裁决 */
export type ResolutionPlan = Record<string, TransferResolution>;

/** 内容搜索（ripgrep 风格）单条命中 */
export interface SearchMatch {
  path: string;
  /** 相对搜索根目录的展示路径 */
  rel_path: string;
  line_number: number;
  line: string;
}

/** fd 快速检索结果（v0.59 起带 size/mtime，结果行展示大小与修改时间） */
export interface FindEntry {
  path: string;
  /** 相对搜索根目录的展示路径 */
  rel_path: string;
  is_dir: boolean;
  /** 字节数；目录 / stat 失败为 0 */
  size: number;
  /** 修改时间（Unix 毫秒）；stat 失败为 0 */
  mtime: number;
}

/** 全盘索引命中（v0.45；size/mtime 来自索引，有真值） */
export interface IndexHit {
  path: string;
  name: string;
  is_dir: boolean;
  size: number;
  /** 修改时间（Unix 毫秒；0 = 未知） */
  mtime: number;
}

/** 全盘索引状态（phase 与 Rust Indexer 的 AtomicU8 对齐） */
export interface IndexStatusView {
  phase: "disabled" | "building" | "ready";
  entries: number;
  /** 上次扫描完成时间（Unix 毫秒；0 = 从未） */
  lastScanMs: number;
  lastDurationMs: number;
  errors: number;
  roots: string[];
  exclusions: string[];
  /** 实时监视是否已配置开启 */
  watchEnabled: boolean;
  /** 实时监视是否实际挂上（false 且 watchEnabled=true = 降级：例行扫描兜底） */
  watch: boolean;
  /** 例行重扫间隔秒（0 = 仅事件触发） */
  rescanIntervalSecs: number;
}

/** 全盘索引配置（roots + 排除清单 + 扫描选项） */
export interface IndexConfigFile {
  roots: string[];
  exclusions: string[];
  /** 名字级排除（node_modules 等，对任意层级下的同名目录生效） */
  nameExclusions: string[];
  /** 是否索引隐藏条目（dot 开头；索引期过滤，改动触发重建） */
  indexHidden: boolean;
  /** 文件类型索引模式：all / exclude / include（定向） */
  fileMode: "all" | "exclude" | "include";
  /** 排除模式的扩展名列表（fileMode=exclude 时生效） */
  excludeExts: string[];
  /** 定向模式的扩展名列表（fileMode=include 时生效） */
  includeExts: string[];
  /** 例行重扫间隔秒（默认 600；0 = 仅事件触发） */
  rescanIntervalSecs: number;
  watchEnabled: boolean;
}

// ==================== SFTP 远程服务器（v0.2 插件） ====================

/** 服务器清单条目（与 Rust servers::ServerConfigFile 对齐，camelCase） */
export interface SftpServerConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  root?: string | null;
  /** 服务器分组（空 = 默认组） */
  group?: string;
  /** "password" | "publicKey"（与后端 serde camelCase 对齐） */
  auth: "password" | "publicKey";
  // Password
  password?: string;
  savePassword?: boolean;
  // PublicKey
  keyPath?: string;
  passphrase?: string;
  savePassphrase?: boolean;
}

/** 服务器视图（连接状态等，来自后端） */
export interface SftpServerView {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  root?: string | null;
  /** 连接后默认进入的远程绝对路径（root 优先，否则 home） */
  defaultRemote: string;
  group: string;
  auth: string;
  /** 私钥路径（PublicKey 且非空才有值；非凭据字段，供编辑回填） */
  keyPath?: string | null;
  hasSecret: boolean;
  connected: boolean;
}

/** master-key 状态 */
/** 传输/复制进度事件载荷（对应后端 progress.rs） */
export interface TransferProgress {
  /** "copy" | "move" | "upload" | "download" | "compress" | "extract"（v0.32 解压） */
  phase: "copy" | "move" | "upload" | "download" | "compress" | "extract";
  label: string;
  doneFiles: number;
  totalFiles: number;
  fileDone: number;
  fileTotal: number;
  done: boolean;
  /** 可选任务标识（http 下载 = url，用于取消） */
  id?: string;
}

/** 会话保存（v0.3.0）：单个窗格快照，SFTP 只存 serverId，不含任何凭据 */
export interface SessionPane {
  id: number;
  path: string;
  kind: "local" | "sftp" | "tag" | "git";
  serverId?: string;
  tagId?: string;
  /** v0.66 Git 视图窗格：子视图（kind = "git"） */
  gitView?: "changes" | "history";
  /** v0.8 窗口缩放（旧会话缺省 1） */
  zoom?: number;
  /** v0.27 视图模式（旧会话缺省 details） */
  viewMode?: ViewMode;
  /** v0.27 图标档位（旧会话缺省 64） */
  iconSize?: number;
}

/** 会话保存：标签页快照（root 为分屏树 JSON） */
export interface SessionTab {
  id: number;
  title: string;
  /** 用户自定义标签名（可选，随会话保存） */
  customTitle?: string;
  activePane: number;
  root: unknown;
  panes: SessionPane[];
}

/** 会话布局（对应后端 SessionLayout，camelCase） */
export interface SessionLayout {
  version: number;
  savedAt: string;
  activeTab: number;
  tabs: SessionTab[];
}

/** 标签收藏项：SessionTab 快照 + 收藏元数据（独立于退出时的整体会话保存） */
export interface TabFavorite {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  tab: SessionTab;
}

/** favorites.json 顶层结构（对应后端 FavoritesFile） */
export interface FavoritesFile {
  version: number;
  items: TabFavorite[];
}

export interface MasterKeyStatus {
  /** 是否已设置过（有校验值） */
  configured: boolean;
  /** 当前内存中是否已输入（会话内无需重复） */
  active: boolean;
}

/** 目录/文件递归大小统计结果（v0.16 右键「属性」） */
export interface SizeStat {
  bytes: number;
  files: number;
  dirs: number;
}

/** 大小统计增量进度事件载荷 */
export interface SizeProgress extends SizeStat {
  id: string;
  done: boolean;
}

// ---- v0.17 目录差异比对（v0.18 增强进度/取消/类型冲突） ----
export type DiffLevel = 1 | 2 | 3;

export interface DiffSide {
  path: string;
  size: number;
  modified: number | null;
  is_dir: boolean;
}

export type DiffStatus = "left-only" | "right-only" | "same" | "different";

export interface DiffEntry {
  name: string;
  is_dir: boolean;
  left: DiffSide | null;
  right: DiffSide | null;
  status: DiffStatus;
  /** 差异原因：size | content | mtime | type */
  reason?: string;
}

/** 比对选项（与后端 DiffOptions 对齐） */
export interface DiffOptions {
  level: DiffLevel;
  /** 名称匹配是否区分大小写（Windows/macOS 不敏感） */
  caseSensitive: boolean;
  /** 三层 mtime 容差（毫秒） */
  mtimeToleranceMs: number;
}

/** 比对增量进度（对应后端 DiffProgress） */
export interface DiffProgress {
  id: string;
  phase: "compare" | "hash";
  done: number;
  total: number;
  current: string;
  doneAll: boolean;
  cancelled: boolean;
}

/** 比对结果（cancelled=true 时 entries 不完整） */
export interface DiffOutcome {
  entries: DiffEntry[];
  cancelled: boolean;
}

// ---- v0.19 文本比较（文件 vs 文件 / git diff 解析共用 hunk 模型） ----

/** 参与文本比较的一侧（远程侧经临时下载，读后即删） */
export interface TextSide {
  path: string;
  localPath: string;
  isTemp: boolean;
  /** 含非 UTF-8 字节，已 lossy 转换 */
  lossy: boolean;
  bytes: number;
  lines: number;
  /** 行尾格式（v0.21.1 换行符差异提示）；旧后端/mock 可能缺省 */
  eol?: "lf" | "crlf" | "mixed" | "none";
}

/** 一段连续同类型行：eq（按忽略正则掩码后）相同 / del 左侧独有 / add 右侧独有；行号 1 基 */
export interface TextSegment {
  kind: "eq" | "del" | "add";
  leftStart: number | null;
  rightStart: number | null;
  lines: string[];
  /** v0.46 忽略正则生效时 eq 段的右侧行原文（掩码判定相同、展示保留各自原文）；缺省复用 lines */
  rightLines?: string[];
}

export interface TextDiffOutcome {
  left: TextSide;
  right: TextSide;
  segments: TextSegment[];
  additions: number;
  deletions: number;
  same: boolean;
  /** 重对齐预算耗尽 / 几乎无共同行，退化为整块替换（未做行级对齐） */
  coarse: boolean;
}

/** 读取文本文件（.patch/.diff「查看 Diff」解析用；v0.28 起也是预览栏文本读取口） */
export interface TextFileContent {
  path: string;
  localPath: string;
  isTemp: boolean;
  lossy: boolean;
  text: string;
  /** v0.30 实际采用的解码（"UTF-8" / "UTF-16LE" / "UTF-16BE"；v0.44 非 UTF-8 回退 "GBK"）；旧桩可能缺省 */
  encoding?: string;
}

/** v0.42 未知类型内容探测结果（probe_local_file）：嗅探优先——图片 magic 16B 即判，
 *  否则文本读取（binary = 非文本无 magic；oversized = 非图片且超 8MB 文本上限） */
export type ProbeResult =
  | ({ kind: "text" } & TextFileContent)
  | { kind: "image"; format: string }
  | { kind: "binary" }
  | { kind: "oversized" };

// ---- v0.55 表格预览（sheet_preview；单元格标签对与 sheet-serialize.ts 的 SheetCell 一致） ----

export type { SheetCell } from "./sheet-serialize";
import type { SheetCell } from "./sheet-serialize";

/** 工作表摘要（sheet_info 阶段零解析,只含表名与隐藏标记） */
export interface SheetMeta {
  name: string;
  hidden: boolean;
}

export interface SheetInfo {
  /** xlsx | xls | xlsb | ods | csv | tsv */
  format: string;
  sheets: SheetMeta[];
  /** 分隔文本实际解码（UTF-8 / GBK / UTF-16LE …）；二进制工作簿缺省 */
  encoding?: string;
}

/** 行窗读取结果；startRow/startCol 为用区首行/首列（绝对坐标,行号/列字母由此起算） */
export interface SheetData {
  startRow: number;
  startCol: number;
  totalRows: number;
  totalCols: number;
  cells: SheetCell[][];
  /** 列被 maxCols 截断 */
  truncated: boolean;
}

/** v0.63 全量搜索命中（绝对单元格坐标,0 起） */
export interface SheetSearchHit {
  sheet: string;
  hidden: boolean;
  row: number;
  col: number;
  value: string;
}

/** v0.63 全量搜索结果。budgetExceeded = 解析前估算超限（未解析,hits 为空） */
export interface SheetSearchResult {
  hits: SheetSearchHit[];
  /** 命中总数(不受 hits 收集上限影响) */
  totalHits: number;
  /** hits 被 maxHits 截断 */
  truncated: boolean;
  budgetExceeded: boolean;
  /** 解析前内存估算(字节) */
  estimatedBytes: number;
  /** 工作表实际列数超过搜索列上限(仅搜前 256 列) */
  columnTruncated: boolean;
}

/** 搜索范围:current = 当前工作表;all = 全部工作表(含隐藏表) */
export type SheetSearchScope = "current" | "all";

// ---- v0.57 XML 树形预览（xml_preview::xml_outline；只读结构树） ----

export interface XmlAttr {
  name: string;
  value: string;
}

/** 后端返回的节点（尚未补 id/parent/depth/seg；前端 indexTree 后使用） */
export interface XmlNodeWire {
  tag: string;
  attrs: XmlAttr[];
  text: string;
  children: XmlNodeWire[];
  /** 1 起；元素起始标签所在行 */
  line: number;
  /** 该节点的属性/文本/子树被上限截断 */
  truncated?: boolean;
}

export interface XmlIssue {
  /** parse = 部分树 + 行号；binary = 二进制回退；tooLarge = 超 8MB；io = 读取失败 */
  kind: "parse" | "binary" | "tooLarge" | "io";
  line?: number;
  message: string;
}

export interface XmlOutline {
  root: XmlNodeWire | null;
  nodeCount: number;
  /** 节点 / 深度 / 属性 / 文本任一被上限截断 */
  truncated: boolean;
  /** 读取层实际解码：UTF-8 / UTF-16LE / GBK … */
  encoding: string;
  /** 解码含替换符（近似字符） */
  lossy: boolean;
  issue?: XmlIssue;
}

// ---- v0.7 窗口分享 ----
export interface ShareConnLog {
  ip: string;
  ua: string;
  connectedAt: number;
  lastActive: number;
}

export interface ShareSessionView {
  id: string;
  token: string;
  dir: string;
  perm: string;
  allowParent: boolean;
  maxConns: number;
  port: number;
  url: string;
  expiresAt: number | null;
  conns: ShareConnLog[];
}

export interface ShareCreateResult {
  id: string;
  token: string;
  port: number;
  url: string;
  expiresAt: number | null;
}

/** 地址栏命令补全条目（v0.22.0，与 Rust 端 cmdrun::CommandSuggest 对应） */
export interface CommandSuggest {
  name: string;
  /** 命中的可执行文件完整路径 */
  path: string;
}

/** 单个占用进程（feat/file-lock，与 Rust 端 fslock::LockHolder 对应） */
export interface LockHolder {
  pid: number;
  /** 进程/应用名（Windows=Restart Manager，mac=proc_name，Linux=comm） */
  name: string;
  /** 完整命令行（仅 Linux /proc 提供） */
  command: string | null;
}

/** 单路径占用探测结果（与 Rust 端 fslock::FileLockStatus 对应） */
export interface FileLockStatus {
  path: string;
  /** Windows=共享冲突；mac/Linux=有其他进程持有打开句柄（不阻断操作，仅提示） */
  locked: boolean;
  isDir: boolean;
  /** 占用进程清单（已过滤自身；Windows 目录占用时为空） */
  holders: LockHolder[];
}
