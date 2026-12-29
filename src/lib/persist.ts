/**
 * M5 配置持久化：文件标签（Finder 风格）+ 自定义快捷访问
 * 均存 localStorage，结构简单、可安全忽略失败。
 *
 * v0.14：标签相关配置（重命名名、文件标签、快捷访问）额外写盘到 prefs.json，
 * 作为 WebView localStorage 的可靠备份——避免本地存储被清理后配置丢失。
 * 写盘尽力而为（失败静默），测试环境（jsdom 无 Tauri）不影响。
 */

import { invoke } from "./ipc";
import { t, loadLanguage } from "./i18n";
import { DEFAULT_SEARCH_SORT, type SearchSort } from "./search-sort";
import { RECENT_SEARCH_MAX } from "./search-history";

/** 磁盘偏好快照：与 prefs.json 字段对齐（v0.14） */
export interface PrefsDisk {
  tagNames?: TagNames;
  fileTags?: FileTags;
  customQuick?: string[];
  /** v0.28.0 用户新增的自定义标签 */
  customTags?: TagDef[];
  /** v0.31.1 条目显示别名（只读后端条目在标签/快捷访问里的改名） */
  entryAliases?: EntryAliases;
}

/** 当前 localStorage 中的标签配置快照 */
function prefsSnapshot(): PrefsDisk {
  return {
    tagNames: loadTagNames(),
    fileTags: loadFileTags(),
    customQuick: loadCustomQuick(),
    customTags: loadCustomTags(),
    entryAliases: loadEntryAliases(),
  };
}

let prefsWriteChain: Promise<void> = Promise.resolve();

/** 将当前标签配置写盘（串行队列，避免并发写坏文件；失败静默） */
export function flushPrefsToDisk(): void {
  const snap = prefsSnapshot();
  prefsWriteChain = prefsWriteChain
    .catch(() => undefined)
    .then(() => invoke("prefs_save", { value: snap }).then(() => undefined).catch(() => undefined));
}

/** 从磁盘读取偏好；非 Tauri 环境或读取失败返回 null */
export async function loadPrefsFromDisk(): Promise<PrefsDisk | null> {
  try {
    const v = await invoke<PrefsDisk | null>("prefs_load");
    if (!v || typeof v !== "object") return null;
    return v;
  } catch {
    return null;
  }
}

/**
 * 把磁盘快照合并回 localStorage（磁盘优先、缺失键回落本地），
 * 随后调用 loadXxx 即可取到合并后的完整值。
 */
export function mergeDiskPrefs(disk: PrefsDisk): void {
  if (disk.tagNames && Object.keys(disk.tagNames).length > 0) {
    localStorage.setItem(TAG_NAMES_KEY, JSON.stringify({ ...loadTagNames(), ...disk.tagNames }));
  }
  if (disk.fileTags && Object.keys(disk.fileTags).length > 0) {
    localStorage.setItem(TAGS_KEY, JSON.stringify({ ...loadFileTags(), ...disk.fileTags }));
  }
  if (disk.customQuick && disk.customQuick.length > 0) {
    localStorage.setItem(
      QUICK_KEY,
      JSON.stringify([...new Set([...loadCustomQuick(), ...disk.customQuick])]),
    );
  }
  if (disk.customTags && disk.customTags.length > 0) {
    // 按磁盘优先合并去重（id 相同以磁盘为准），并收敛到总数上限内
    const byId = new Map<string, TagDef>();
    for (const t of [...loadCustomTags(), ...disk.customTags]) byId.set(t.id, t);
    localStorage.setItem(
      CUSTOM_TAGS_KEY,
      JSON.stringify([...byId.values()].slice(0, Math.max(0, MAX_TAGS - TAG_DEFS.length))),
    );
  }
  if (disk.entryAliases && Object.keys(disk.entryAliases).length > 0) {
    localStorage.setItem(
      ALIASES_KEY,
      JSON.stringify({ ...loadEntryAliases(), ...disk.entryAliases }),
    );
  }
}

/** 预设标签（参照 macOS Finder 彩色标签） */
export interface TagDef {
  id: string;
  label: string;
  color: string;
}

export const TAG_DEFS: TagDef[] = [
  { id: "red", label: "红色", color: "#ff3b30" },
  { id: "orange", label: "橙色", color: "#ff9500" },
  { id: "yellow", label: "黄色", color: "#ffcc00" },
  { id: "green", label: "绿色", color: "#34c759" },
  { id: "blue", label: "蓝色", color: "#007aff" },
  { id: "purple", label: "紫色", color: "#af52de" },
  { id: "gray", label: "灰色", color: "#8e8e93" },
];

/** 标签总数上限（预设 + 自定义；v0.28.0） */
export const MAX_TAGS = 10;

export function tagById(id: string): TagDef | undefined {
  return TAG_DEFS.find((t) => t.id === id);
}

/** 全量标签 = 预设 + 用户自定义（自定义追加在预设后） */
export function allTags(custom: TagDef[]): TagDef[] {
  return [...TAG_DEFS, ...custom];
}

// ---- v0.28.0 用户新增的自定义标签 ----

const CUSTOM_TAGS_KEY = "rfm.custom-tags";

function isTagDef(v: unknown): v is TagDef {
  return (
    !!v &&
    typeof v === "object" &&
    typeof (v as TagDef).id === "string" &&
    typeof (v as TagDef).label === "string" &&
    typeof (v as TagDef).color === "string"
  );
}

/** 读自定义标签；损坏数据过滤，越界收敛到剩余可配额 */
export function loadCustomTags(): TagDef[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TAGS_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(arr) ? arr.filter(isTagDef) : [];
    return list.slice(0, Math.max(0, MAX_TAGS - TAG_DEFS.length));
  } catch {
    return [];
  }
}

export function saveCustomTags(tags: TagDef[]): void {
  try {
    localStorage.setItem(CUSTOM_TAGS_KEY, JSON.stringify(tags));
  } catch {
    /* ignore */
  }
  flushPrefsToDisk();
}

/** 新增标签可选色板：预设 7 色之外的补充色（新增对话框用，同饱和度语言） */
export const TAG_COLOR_PALETTE: string[] = [
  "#ff3b30",
  "#ff9500",
  "#ffcc00",
  "#34c759",
  "#007aff",
  "#af52de",
  "#8e8e93",
  "#00c7be",
  "#ff2d55",
  "#5e5ce6",
  "#bf5af2",
  "#ac8e68",
  "#30b0c7",
  "#8bc34a",
];

/** 自定义标签 id：时间戳 + 随机段，避免与预设/既有自定义冲突 */
export function makeTagId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 用户自定义标签名（颜色 id → 显示名），v0.6.4 起支持右键重命名标签 */
export type TagNames = Record<string, string>;

const TAG_NAMES_KEY = "rfm.tag-names";

export function loadTagNames(): TagNames {
  // 形状校验对齐新键 loader：损坏/异形数据回落空值而不是毒化下游合并
  try {
    const raw = localStorage.getItem(TAG_NAMES_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: TagNames = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string" && val.trim()) out[k] = val;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveTagNames(names: TagNames): void {
  try {
    localStorage.setItem(TAG_NAMES_KEY, JSON.stringify(names));
  } catch {
    /* ignore */
  }
  flushPrefsToDisk();
}

/** 标签显示名：优先用户自定义（数据，不翻译），回落预设名（经 t() 翻译） */
export function tagLabel(def: TagDef, names: TagNames): string {
  const c = names[def.id]?.trim();
  return c || t(def.label);
}

/** 文件路径 → 标签 id 列表 */
export type FileTags = Record<string, string[]>;

const TAGS_KEY = "rfm.tags";
const QUICK_KEY = "rfm.quick";

export function loadFileTags(): FileTags {
  try {
    const raw = localStorage.getItem(TAGS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: FileTags = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        out[k] = val.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveFileTags(t: FileTags): void {
  try {
    localStorage.setItem(TAGS_KEY, JSON.stringify(t));
  } catch {
    /* ignore */
  }
  flushPrefsToDisk();
}

/** 用户自定义快捷访问路径列表（追加在内置快捷访问下方）；上限 MAX_QUICK（v0.28.0） */
export type CustomQuick = string[];

export const MAX_QUICK = 10;

export function loadCustomQuick(): CustomQuick {
  try {
    const raw = localStorage.getItem(QUICK_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is string => typeof x === "string");
  } catch {
    return [];
  }
}

export function saveCustomQuick(q: CustomQuick): void {
  try {
    localStorage.setItem(QUICK_KEY, JSON.stringify(q));
  } catch {
    /* ignore */
  }
  flushPrefsToDisk();
}

/**
 * v0.31.1 条目显示别名（路径 → 显示名）。标签视图 / 快捷访问里的条目若落在只读后端
 * （HTTP autoindex），本体名改不了，就改这里的别名；本地/SFTP 条目仍改本体，不走别名。
 */
export type EntryAliases = Record<string, string>;

const ALIASES_KEY = "rfm.entry-aliases";

export function loadEntryAliases(): EntryAliases {
  try {
    const raw = localStorage.getItem(ALIASES_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: EntryAliases = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string" && val.trim()) out[k] = val;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveEntryAliases(a: EntryAliases): void {
  try {
    localStorage.setItem(ALIASES_KEY, JSON.stringify(a));
  } catch {
    /* ignore */
  }
  flushPrefsToDisk();
}

/** 条目显示名：有别名用别名，否则用路径最后一段 */
export function entryDisplayName(path: string, aliases: EntryAliases): string {
  const a = aliases[path]?.trim();
  if (a) return a;
  const norm = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return norm.slice(norm.lastIndexOf("/") + 1) || path;
}

/** 路径的父目录（纯字符串处理，供标签跳转使用） */
export function parentOf(p: string): string {
  const norm = p.replace(/\\/g, "/");
  const i = norm.lastIndexOf("/");
  if (i <= 0) return "/";
  return norm.slice(0, i);
}

/**
 * 把以 oldPath 为前缀的路径重写为 newPath 前缀（本体相等，或 oldPath 的子路径）；
 * 其余路径原样返回。条目重命名后迁移文件标签/快捷访问键用——
 * 目录改名会使其下已打标签的子条目路径整体失效，需一并重写。
 */
export function remapPrefixedPath(p: string, oldPath: string, newPath: string): string {
  if (p === oldPath) return newPath;
  if (oldPath.endsWith("/") || oldPath.endsWith("\\")) {
    return p.startsWith(oldPath) ? newPath + p.slice(oldPath.length) : p;
  }
  for (const sep of ["/", "\\"]) {
    if (p.startsWith(oldPath + sep)) {
      return newPath + p.slice(oldPath.length);
    }
  }
  return p;
}

// ---- v0.7 分享设置 ----
const SHARE_ALLOW_PARENT_KEY = "rfm.share-allow-parent";
const SHARE_DEFAULT_EXPIRES_KEY = "rfm.share-default-expires";

/** 分享是否允许接收方上溯到父目录（默认 false：严格锁定分享根内） */
export function loadShareAllowParent(): boolean {
  try {
    return localStorage.getItem(SHARE_ALLOW_PARENT_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveShareAllowParent(v: boolean): void {
  try {
    localStorage.setItem(SHARE_ALLOW_PARENT_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** 分享默认有效期（小时）；null = 永久（直到关闭客户端/主动停止） */
export function loadShareDefaultExpires(): number | null {
  try {
    const raw = localStorage.getItem(SHARE_DEFAULT_EXPIRES_KEY);
    if (!raw) return 24; // 默认 24 小时
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return 24;
  }
}

export function saveShareDefaultExpires(hours: number | null): void {
  try {
    if (hours == null) {
      localStorage.removeItem(SHARE_DEFAULT_EXPIRES_KEY);
    } else {
      localStorage.setItem(SHARE_DEFAULT_EXPIRES_KEY, String(hours));
    }
  } catch {
    /* ignore */
  }
}

// ---- v0.45 搜索深度（递归搜索层数；null = 不限） ----
const SEARCH_DEPTH_KEY = "rfm.search-depth";

/** 递归搜索层数上限；null = 不限（fd 与内容递归共用一个值） */
export function loadSearchMaxDepth(): number | null {
  try {
    const raw = localStorage.getItem(SEARCH_DEPTH_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 ? n : null;
  } catch {
    return null;
  }
}

export function saveSearchMaxDepth(depth: number | null): void {
  try {
    if (depth == null) {
      localStorage.removeItem(SEARCH_DEPTH_KEY);
    } else {
      localStorage.setItem(SEARCH_DEPTH_KEY, String(depth));
    }
  } catch {
    /* ignore */
  }
}

// ---- v0.46 内容搜索排除（vscode 风格 glob 原文，逗号/换行分隔） ----
const SEARCH_EXCLUDE_KEY = "rfm.search-exclude";

/** 内容搜索排除模式原文（空串 = 无排除；仅内容 tab 使用） */
export function loadSearchExclude(): string {
  try {
    return localStorage.getItem(SEARCH_EXCLUDE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveSearchExclude(text: string): void {
  try {
    if (text) {
      localStorage.setItem(SEARCH_EXCLUDE_KEY, text);
    } else {
      localStorage.removeItem(SEARCH_EXCLUDE_KEY);
    }
  } catch {
    /* ignore */
  }
}

// ---- v0.46 右键菜单显隐配置（通用窗口模式文件右键；缺省全显，「快捷链接」默认隐藏） ----
const MENU_CONFIG_KEY = "rfm.menu-config";

/** 可配置的右键菜单组：id → 是否显示。未配置的 id 一律视为显示（向后兼容）。 */
export const DEFAULT_MENU_CONFIG: Record<string, boolean> = {
  vscode: true, // 用 Visual Studio Code 打开
  runAsAdmin: true, // v0.63 以管理员身份运行（仅已提权时显示）
  openWith: true, // 打开方式
  terminal: true, // 在此处打开终端
  git: true, // Git 打开
  gitOps: true, // Git 分支（查看/切换）
  share: true, // 分享此目录
  compress: true, // 压缩为
  extract: true, // 解压
  compare: true, // 比较
  batchRename: true, // 批量改名
  tags: true, // 标签
  quickAccess: true, // 添加到快捷访问
  quickLinks: false, // 快捷链接（创建快捷方式 / 发送到桌面）：默认不显示
};

export type MenuConfig = Record<string, boolean>;

/** 右键菜单显隐配置（落盘值与默认表合并；非法值回退默认） */
export function loadMenuConfig(): MenuConfig {
  try {
    const raw = localStorage.getItem(MENU_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_MENU_CONFIG };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_MENU_CONFIG };
    }
    return { ...DEFAULT_MENU_CONFIG, ...(parsed as MenuConfig) };
  } catch {
    return { ...DEFAULT_MENU_CONFIG };
  }
}

export function saveMenuConfig(cfg: MenuConfig): void {
  try {
    localStorage.setItem(MENU_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

// ---- v0.55 文件图标方案：系统原生（按扩展名/exe 按文件取关联应用图标）或内置自绘 ----
const NATIVE_ICONS_KEY = "rfm.native-icons";

/** 是否使用系统原生文件图标（默认 true；仅未配置时回默认，非法值同样回默认） */
export function loadNativeIcons(): boolean {
  try {
    const raw = localStorage.getItem(NATIVE_ICONS_KEY);
    if (raw === null) return true;
    return raw === "1";
  } catch {
    return true;
  }
}

export function saveNativeIcons(v: boolean): void {
  try {
    localStorage.setItem(NATIVE_ICONS_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

// ---- v0.47 搜索面板全屏化（仅面板内生效的布局偏好） ----
const SEARCH_FULLSCREEN_KEY = "rfm.search-fullscreen";

/** 搜索面板是否全屏化（默认 false；⌘↩/Ctrl+↩ 或标题栏按钮切换） */
export function loadSearchFullscreen(): boolean {
  try {
    return localStorage.getItem(SEARCH_FULLSCREEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSearchFullscreen(v: boolean): void {
  try {
    localStorage.setItem(SEARCH_FULLSCREEN_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

// ---- v0.59 搜索结果排序（路径/名称/大小/修改时间 + 升降序） ----
const SEARCH_SORT_KEY = "rfm.search-sort";
const SEARCH_SORT_KEYS = new Set(["path", "name", "size", "modified"]);
const SEARCH_SORT_DIRS = new Set(["asc", "desc"]);

/** 读取结果排序偏好；非法/缺失回默认「路径升序」 */
export function loadSearchSort(): SearchSort {
  try {
    const raw = localStorage.getItem(SEARCH_SORT_KEY);
    if (!raw) return DEFAULT_SEARCH_SORT;
    const [key, dir] = raw.split(":");
    if (!SEARCH_SORT_KEYS.has(key) || !SEARCH_SORT_DIRS.has(dir)) {
      return DEFAULT_SEARCH_SORT;
    }
    return { key: key as SearchSort["key"], dir: dir as SearchSort["dir"] };
  } catch {
    return DEFAULT_SEARCH_SORT;
  }
}

export function saveSearchSort(sort: SearchSort): void {
  try {
    localStorage.setItem(SEARCH_SORT_KEY, `${sort.key}:${sort.dir}`);
  } catch {
    /* ignore */
  }
}

// ---- v0.59 搜索按目录分组（fd / 全盘索引结果） ----
const SEARCH_GROUP_KEY = "rfm.search-group";

export function loadSearchGroup(): boolean {
  try {
    return localStorage.getItem(SEARCH_GROUP_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSearchGroup(v: boolean): void {
  try {
    localStorage.setItem(SEARCH_GROUP_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

// ---- v0.59 最近搜索（name / content 分 tab，最多 8 条） ----
const SEARCH_RECENT_PREFIX = "rfm.search-recent-";

export function loadRecentSearches(tab: "name" | "content"): string[] {
  try {
    const raw = localStorage.getItem(`${SEARCH_RECENT_PREFIX}${tab}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string" && v.trim() !== "")
      .slice(0, RECENT_SEARCH_MAX);
  } catch {
    return [];
  }
}

export function saveRecentSearches(tab: "name" | "content", list: string[]): void {
  try {
    localStorage.setItem(`${SEARCH_RECENT_PREFIX}${tab}`, JSON.stringify(list.slice(0, RECENT_SEARCH_MAX)));
  } catch {
    /* ignore */
  }
}

// ---- v0.8 界面字体大小（整体缩放等效，13px = 100%，范围 10–18） ----
const UI_FONT_KEY = "rfm.ui-font";

export const UI_FONT_MIN = 10;
export const UI_FONT_MAX = 18;
export const UI_FONT_DEFAULT = 15;

/** 根据屏幕宽度自动推荐默认字体大小（全屏不出现滚动条） */
export function autoUiFontSize(): number {
  try {
    const w = window.innerWidth || screen.width || 1440;
    if (w < 1280) return 13;
    if (w < 1600) return 14;
    if (w < 2000) return 15;
    return 16;
  } catch {
    return UI_FONT_DEFAULT;
  }
}

/** 迁移标记：v0.8.0 前默认 13px，之后默认 15px。老用户首次启动升级到 15。 */
const UI_FONT_MIGRATED_KEY = "rfm.ui-font-migrated-v080";

export function loadUiFontSize(): number {
  try {
    const raw = localStorage.getItem(UI_FONT_KEY);
    // 首次启动（从未设置过字体）→ 根据屏幕宽度自动推荐
    if (!raw) {
      const auto = autoUiFontSize();
      localStorage.setItem(UI_FONT_KEY, String(auto));
      return auto;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return UI_FONT_DEFAULT;
    // 老用户：存了旧默认 13px 且未迁移过 → 根据屏幕宽度自动推荐
    const migrated = localStorage.getItem(UI_FONT_MIGRATED_KEY) === "1";
    if (n <= 13 && !migrated) {
      localStorage.setItem(UI_FONT_MIGRATED_KEY, "1");
      const auto = autoUiFontSize();
      localStorage.setItem(UI_FONT_KEY, String(auto));
      return auto;
    }
    return Math.min(UI_FONT_MAX, Math.max(UI_FONT_MIN, n));
  } catch {
    return UI_FONT_DEFAULT;
  }
}

export function saveUiFontSize(n: number): void {
  try {
    const v = Math.min(UI_FONT_MAX, Math.max(UI_FONT_MIN, n));
    localStorage.setItem(UI_FONT_KEY, String(v));
  } catch {
    /* ignore */
  }
}

/** 字体大小 → 根缩放系数（13px = 1.0，分母固定为原始基准，不随默认值变） */
export function uiFontZoom(n: number): number {
  return n / 13;
}

// ---- v0.8.1 字体族 ----
// 宋体/黑体是 Windows 字体名，mac 回退到同族系统字体（Songti SC / Heiti SC）
const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone/.test(navigator.platform ?? "");

export const UI_FONT_FAMILIES: { id: string; label: string; stack: string }[] = [
  // 「系统默认」在 Windows 显式接微软雅黑：不写的话中文字符没有字体可命中，
  // WebView 会回退到宋体（SimSun）——选系统默认的用户看到的中文不是雅黑。
  // Segoe UI 在前保住拉丁字符的系统观感（Segoe 无 CJK 字形，中文自然落到雅黑）。
  {
    id: "system",
    label: "系统默认",
    stack: IS_MAC
      ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
      : '"Segoe UI", "Microsoft YaHei", "微软雅黑", system-ui, sans-serif',
  },
  { id: "msyahei", label: "微软雅黑", stack: '"Microsoft YaHei", "微软雅黑", system-ui, sans-serif' },
  { id: "pingfang", label: "苹方", stack: '"PingFang SC", "Hiragino Sans GB", system-ui, sans-serif' },
  { id: "simsun", label: "宋体", stack: '"SimSun", "宋体", "Songti SC", "STSong", serif' },
  { id: "simhei", label: "黑体", stack: '"SimHei", "黑体", "Heiti SC", "STHeiti", sans-serif' },
  // 日文预设：日文字体在前保证汉字走日文字形（否则默认栈会渲染成中文字形变体），
  // 末尾挂雅黑兜底罕见中文字符；mac 回退 Yu Gothic/Hiragino（macOS 自带游ゴシック体）
  {
    id: "yugothic",
    label: "Yu Gothic",
    stack:
      '"Yu Gothic UI", "Yu Gothic", "游ゴシック体", "游ゴシック", "Meiryo", "メイリオ", "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Microsoft YaHei", system-ui, sans-serif',
  },
  {
    id: "meiryo",
    label: "Meiryo",
    stack:
      '"Meiryo", "メイリオ", "Yu Gothic UI", "游ゴシック体", "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Microsoft YaHei", system-ui, sans-serif',
  },
  { id: "menlo", label: "等宽", stack: '"JetBrains Mono", Menlo, Consolas, monospace' },
  { id: "custom", label: "自定义...", stack: "" },
];

const UI_FONT_FAMILY_KEY = "rfm.ui-font-family";

export function loadUiFontFamily(): string {
  try {
    const raw = localStorage.getItem(UI_FONT_FAMILY_KEY);
    if (!raw) {
      // 默认按平台 × 界面语言取预设：中文=雅黑/苹方；日语=日文字体（汉字走日文字形，
      // 避免默认栈渲染成中文字形变体）；拉丁语言（en/de/pt/es）=system（Segoe UI/system-ui 优先）。
      const lang = loadLanguage();
      if (lang === "ja") return "yugothic";
      if (lang === "en" || lang === "de" || lang === "pt" || lang === "es") return "system";
      return IS_MAC ? "pingfang" : "msyahei";
    }
    return raw;
  } catch {
    return "system";
  }
}

export function saveUiFontFamily(id: string): void {
  try {
    localStorage.setItem(UI_FONT_FAMILY_KEY, id);
  } catch {
    /* ignore */
  }
}

export function uiFontFamilyStack(id: string): string {
  if (id === "custom") {
    try {
      const custom = localStorage.getItem("rfm.ui-font-family-custom") || "Arial";
      return `"${custom}", system-ui, sans-serif`;
    } catch {
      return UI_FONT_FAMILIES[0].stack;
    }
  }
  const f = UI_FONT_FAMILIES.find((x) => x.id === id);
  return f ? f.stack : UI_FONT_FAMILIES[0].stack;
}

export function saveUiFontFamilyCustom(name: string): void {
  try {
    localStorage.setItem("rfm.ui-font-family-custom", name);
  } catch {
    /* ignore */
  }
}

// ---- v0.27 大图标「自动排列」目录集合（开启后忽略自由摆放记录） ----
const AUTO_ARRANGE_KEY = "rfm.icon-auto-arrange";

export function loadAutoArrangeDirs(): string[] {
  try {
    const raw = localStorage.getItem(AUTO_ARRANGE_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveAutoArrangeDirs(dirs: string[]): void {
  try {
    localStorage.setItem(AUTO_ARRANGE_KEY, JSON.stringify(dirs));
  } catch {
    /* ignore */
  }
}

// ---- v0.14 显示文件扩展名（默认显示；关闭后文件列表隐藏扩展名） ----
const SHOW_EXTENSIONS_KEY = "rfm.show-extensions";

export function loadShowExtensions(): boolean {
  try {
    return localStorage.getItem(SHOW_EXTENSIONS_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveShowExtensions(v: boolean): void {
  try {
    localStorage.setItem(SHOW_EXTENSIONS_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

// ---- v0.44.0 左侧导航栏收缩为图标栏（默认展开；跨重启保留） ----
const SIDEBAR_COLLAPSED_KEY = "rfm.sidebar-collapsed";

export function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(v: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

// ---- v0.53 侧栏服务器分组折叠（键 = 分组显示名；空名分组统一记「默认」） ----
const SIDEBAR_GROUPS_COLLAPSED_KEY = "rfm.sidebar-groups-collapsed";

export function loadSidebarGroupsCollapsed(): string[] {
  try {
    const v = localStorage.getItem(SIDEBAR_GROUPS_COLLAPSED_KEY);
    if (!v) return [];
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveSidebarGroupsCollapsed(groups: string[]): void {
  try {
    localStorage.setItem(SIDEBAR_GROUPS_COLLAPSED_KEY, JSON.stringify(groups));
  } catch {
    /* ignore */
  }
}

// ---- v0.18 差异比对偏好（层级 / 大小写 / mtime 容差） ----
const DIFF_LEVEL_KEY = "rfm.diff-level";
const DIFF_CASE_KEY = "rfm.diff-case-sensitive";
const DIFF_MTIME_KEY = "rfm.diff-mtime-tolerance";

// ---- v0.49 动画级别（素=瞬时,历史行为；雅=苹果式丝滑动效） ----
/** 雅「elegant」= 默认（菜单展开/拖拽反馈/位移动画走 --rdir-anim-dur 驱动的平滑
 *  动效）；素「plain」= 全部瞬时（历史行为）。**隐藏开关**：v0.49 起不在设置面板
 *  出现（开关量级还少），仅保留 localStorage 键作紧急退路——
 *  `localStorage.setItem("rfm.anim-level-v2", "plain")` 后刷新即回素。
 *  v0.49.1 换键：面板短暂存在期间（v0.49.0 前）持久化的 `rfm.anim-level` 可能
 *  残留 "plain"，面板移除后用户无入口改回，会被静默钉在素模式——旧键整体
 *  作废，不做值迁移（当时的「素/雅」只是临时对比开关，非正式用户偏好）。
 *  v0.52 开关回归设置面板「外观」区，本键转为正式持久化。 */
export type AnimLevel = "plain" | "elegant";
const ANIM_LEVEL_KEY = "rfm.anim-level-v2";

export function loadAnimLevel(): AnimLevel {
  try {
    const v = localStorage.getItem(ANIM_LEVEL_KEY);
    return v === "plain" ? "plain" : "elegant";
  } catch {
    return "elegant";
  }
}

export function saveAnimLevel(level: AnimLevel): void {
  try {
    localStorage.setItem(ANIM_LEVEL_KEY, level);
  } catch {
    /* ignore */
  }
}

// ---- v0.52 标签方案（详情列表的标签标记样式，三选一） ----
/** dots=彩色圆点（现状）/ bars=细竖条 / pills=药丸标签（样式对标
 *  tag-stripe-preview.html）。仅作用于详情列表；大图标与标签视图页
 *  恒为圆点，不受此设置影响。 */
export type TagScheme = "dots" | "bars" | "pills";
const TAG_SCHEME_KEY = "rfm.tag-scheme";

export function loadTagScheme(): TagScheme {
  try {
    const v = localStorage.getItem(TAG_SCHEME_KEY);
    return v === "bars" || v === "pills" ? v : "dots";
  } catch {
    return "dots";
  }
}

export function saveTagScheme(scheme: TagScheme): void {
  try {
    localStorage.setItem(TAG_SCHEME_KEY, scheme);
  } catch {
    /* ignore */
  }
}

/** 默认名称匹配是否区分大小写：Windows / macOS 文件系统不敏感。 */
export function defaultCaseSensitive(): boolean {
  try {
    return !/windows|mac/i.test(navigator.userAgent);
  } catch {
    return true;
  }
}

export function loadDiffLevel(): 1 | 2 | 3 {
  try {
    const n = Number(localStorage.getItem(DIFF_LEVEL_KEY));
    return n === 2 || n === 3 ? n : 1;
  } catch {
    return 1;
  }
}

export function saveDiffLevel(level: 1 | 2 | 3): void {
  try {
    localStorage.setItem(DIFF_LEVEL_KEY, String(level));
  } catch {
    /* ignore */
  }
}

export function loadDiffCaseSensitive(): boolean {
  try {
    const raw = localStorage.getItem(DIFF_CASE_KEY);
    return raw === null ? defaultCaseSensitive() : raw === "1";
  } catch {
    return defaultCaseSensitive();
  }
}

export function saveDiffCaseSensitive(v: boolean): void {
  try {
    localStorage.setItem(DIFF_CASE_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** 三层 mtime 容差（秒）；默认 2s。 */
export function loadDiffMtimeTolerance(): number {
  try {
    const n = Number(localStorage.getItem(DIFF_MTIME_KEY));
    return Number.isFinite(n) && n >= 0 ? n : 2;
  } catch {
    return 2;
  }
}

export function saveDiffMtimeTolerance(seconds: number): void {
  try {
    localStorage.setItem(DIFF_MTIME_KEY, String(seconds));
  } catch {
    /* ignore */
  }
}

// ---- v0.28 预览栏（右侧拉门）：开关 / 展开 / 宽度；v0.54 增展示模式（侧边拉门 / 居中大窗） ----
const PREVIEW_KEY = "rfm.preview";

/** 预览展示模式：side = 右侧拉门；center = 居中大窗（A4 比例，图片自适应） */
export type PreviewDisplayMode = "side" | "center";

export interface PreviewPrefs {
  /** 预览总开关（会话内经标题栏按钮/空格切换；**不随会话持久化**，每次启动一律关闭） */
  enabled: boolean;
  /** 拉门当前是否展开（false = 侧边收起为贴边把手 / 居中窗口隐藏） */
  expanded: boolean;
  /** 拉门宽度（px，280–720；仅 side 模式使用） */
  width: number;
  /** 展示模式（v0.54） */
  displayMode: PreviewDisplayMode;
  /** v0.63 表格全量搜索内存上限（MB，0 = 不限）；超限时提示改用 Excel 打开 */
  sheetSearchBudgetMb: number;
}

export const PREVIEW_WIDTH_MIN = 280;
export const PREVIEW_WIDTH_MAX = 720;
export const PREVIEW_WIDTH_DEFAULT = 360;
/** v0.63 表格搜索内存上限默认 50MB（用户可用设置解除，0 = 不限） */
export const SHEET_SEARCH_BUDGET_DEFAULT_MB = 50;
export const SHEET_SEARCH_BUDGET_MAX_MB = 4096;

export function loadPreviewPrefs(): PreviewPrefs {
  // v0.41：启动一律不自动展开预览（忽略上次退出时的开关状态），开屏点文件就是普通选择；
  // 要预览经标题栏按钮/空格一键开启。只有宽度与展示模式跟随上次偏好。
  let width = PREVIEW_WIDTH_DEFAULT;
  let displayMode: PreviewDisplayMode = "side";
  let sheetSearchBudgetMb = SHEET_SEARCH_BUDGET_DEFAULT_MB;
  try {
    const o = JSON.parse(localStorage.getItem(PREVIEW_KEY) ?? "null") as Partial<PreviewPrefs> | null;
    const w = Number(o?.width);
    if (Number.isFinite(w)) width = Math.min(PREVIEW_WIDTH_MAX, Math.max(PREVIEW_WIDTH_MIN, w));
    if (o?.displayMode === "center") displayMode = "center";
    const b = Number(o?.sheetSearchBudgetMb);
    if (Number.isFinite(b)) {
      sheetSearchBudgetMb = Math.min(
        SHEET_SEARCH_BUDGET_MAX_MB,
        Math.max(0, Math.round(b)),
      );
    }
  } catch {
    /* 损坏数据回落默认宽度 */
  }
  return { enabled: false, expanded: true, width, displayMode, sheetSearchBudgetMb };
}

export function savePreviewPrefs(p: PreviewPrefs): void {
  try {
    localStorage.setItem(PREVIEW_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

// ---- v0.64 表格预览调色盘适配：classic = 自带浅深固定调色板（默认）/ theme = 跟随调色盘 ----
const SHEET_PALETTE_KEY = "rfm.sheet-palette";

/** 表格预览配色：classic = 固定调色板（与调色盘解耦）；theme = 由当前主题 token 派生（含主题包） */
export type SheetPalette = "classic" | "theme";

/** 缺省档：classic——从未改过设置时表格预览观感与 v0.55 起完全一致 */
export const SHEET_PALETTE_DEFAULT: SheetPalette = "classic";

/** 只认精确的 "theme"；缺失 / 旧值 / 损坏一律回落 classic */
export function loadSheetPalette(): SheetPalette {
  try {
    return localStorage.getItem(SHEET_PALETTE_KEY) === "theme" ? "theme" : SHEET_PALETTE_DEFAULT;
  } catch {
    return SHEET_PALETTE_DEFAULT;
  }
}

/** 存缺省档时移除 key（与「从未设置过」等价） */
export function saveSheetPalette(p: SheetPalette): void {
  try {
    if (p === SHEET_PALETTE_DEFAULT) localStorage.removeItem(SHEET_PALETTE_KEY);
    else localStorage.setItem(SHEET_PALETTE_KEY, p);
  } catch {
    /* ignore */
  }
}
// ---- v0.37 远程打开临时目录（SFTP / HTTP 等远程文件「打开」先下载到此再交给外部应用；
//      空串 = 用后端默认 <系统临时目录>/r-dir-remote，设置 → 远程临时可改） ----
const REMOTE_TEMP_DIR_KEY = "rfm.remote-temp-dir";

export function loadRemoteTempDir(): string {
  try {
    return localStorage.getItem(REMOTE_TEMP_DIR_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveRemoteTempDir(dir: string): void {
  try {
    const trimmed = dir.trim();
    if (trimmed) localStorage.setItem(REMOTE_TEMP_DIR_KEY, trimmed);
    else localStorage.removeItem(REMOTE_TEMP_DIR_KEY);
  } catch {
    /* ignore */
  }
}

// ---- v0.46 文本比较忽略正则（日志时间戳等比较噪声掩码；每行一条，跨重启持久化） ----
const DIFF_IGNORE_KEY = "rfm.diff-ignore-patterns";

/** 文本比较的忽略正则列表（比较时掩码、展示保留原文）；损坏数据静默回退空 */
export function loadDiffIgnorePatterns(): string[] {
  try {
    const raw = localStorage.getItem(DIFF_IGNORE_KEY);
    if (!raw) return [];
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((s): s is string => typeof s === "string" && s.trim() !== "");
  } catch {
    return [];
  }
}

export function saveDiffIgnorePatterns(patterns: string[]): void {
  try {
    if (patterns.length === 0) localStorage.removeItem(DIFF_IGNORE_KEY);
    else localStorage.setItem(DIFF_IGNORE_KEY, JSON.stringify(patterns));
  } catch {
    /* ignore */
  }
}

// ---- v0.72 更新日志：已读版本（NEW 徽标：版本号大于此值的条目视为未读） ----
const CHANGELOG_SEEN_VERSION_KEY = "rfm.changelog-seen-version";

export function loadChangelogSeenVersion(): string | null {
  try {
    const v = localStorage.getItem(CHANGELOG_SEEN_VERSION_KEY);
    return v && /^\d+\.\d+\.\d+/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveChangelogSeenVersion(version: string): void {
  try {
    if (version && /^\d+\.\d+\.\d+/.test(version)) {
      localStorage.setItem(CHANGELOG_SEEN_VERSION_KEY, version);
    }
  } catch {
    /* ignore */
  }
}
