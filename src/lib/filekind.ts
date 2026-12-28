/**
 * 文件类型分类（v0.27.0）：扩展名 → 13 类语义类型。
 *
 * filekind 是图标资产（src/assets/fileicons/{kind}-*.png）、缩略图资格判定、
 * 画廊模式回退渲染的统一依据；FileIcon.tsx 与 IconGrid.tsx 都从这里取分类。
 * 新增类型 = 这里加扩展名集合 + assets 目录放对应 PNG（缺失自动回退 lucide 线性图标）。
 */

export type FileKind =
  | "folder"
  | "link"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "code"
  | "doc"
  | "sheet"
  | "slide"
  | "text"
  | "pdf"
  | "app"
  | "file";

export const FILE_KINDS: FileKind[] = [
  "folder",
  "link",
  "image",
  "video",
  "audio",
  "archive",
  "code",
  "doc",
  "sheet",
  "slide",
  "text",
  "pdf",
  "app",
  "file",
];

/** 大图标模式可出真实缩略图的类型：图片走 image crate 解码（跨平台）；
 * PDF/视频/文档走 macOS QuickLook（系统能预览的都能出图，失败回退图标）。 */
export const THUMBNAIL_KINDS: ReadonlySet<FileKind> = new Set<FileKind>([
  "image",
  "video",
  "pdf",
  "doc",
  "sheet",
  "slide",
]);

const IMAGE_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic", "avif", "ico", "tiff",
]);
// v0.30：去掉 "ts"（MPEG-TS）——它同时列在 CODE_EXTS（TypeScript），此前因匹配顺序被判成视频，
// 项目目录里的 .ts 源码全显示视频图标且无法文本预览；MPEG-TS 片段按 code 兜底影响可忽略
const VIDEO_EXTS = new Set(["mp4", "mkv", "mov", "avi", "webm", "flv", "m4v", "wmv"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus", "wma"]);
const ARCHIVE_EXTS = new Set(["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "tgz", "tbz", "txz"]);
const CODE_EXTS = new Set([
  "rs", "ts", "tsx", "js", "jsx", "py", "go", "java", "c", "cpp", "h", "hpp",
  "rb", "php", "swift", "kt", "sh", "bash", "zsh", "toml", "json", "yaml",
  "yml", "xml", "html", "css", "scss", "sql", "lua", "dart", "zig", "vue",
]);
const DOC_EXTS = new Set(["doc", "docx", "odt", "rtf", "pages"]);
const SHEET_EXTS = new Set(["xls", "xlsx", "xlsm", "xlsb", "csv", "tsv", "tab", "ods", "numbers"]);
const SLIDE_EXTS = new Set(["ppt", "pptx", "odp", "key"]);
const TEXT_EXTS = new Set(["txt", "md", "log", "ini", "conf", "env", "gitignore"]);
const PDF_EXTS = new Set(["pdf"]);
const APP_EXTS = new Set(["exe", "msi", "dmg", "app", "deb", "appimage", "apk", "rpm", "pkg"]);

const EXT_KIND: ReadonlyArray<readonly [ReadonlySet<string>, FileKind]> = [
  [PDF_EXTS, "pdf"],
  [APP_EXTS, "app"],
  [IMAGE_EXTS, "image"],
  [VIDEO_EXTS, "video"],
  [AUDIO_EXTS, "audio"],
  [ARCHIVE_EXTS, "archive"],
  [CODE_EXTS, "code"],
  [SHEET_EXTS, "sheet"],
  [SLIDE_EXTS, "slide"],
  [DOC_EXTS, "doc"],
  [TEXT_EXTS, "text"],
];

/** 分类判定：目录 → folder，符号链接 → link（linux/mac 链接本体而非指向物，
 *  类型列/图标以「链接」呈现，锁链线性图标，缺失 PNG 资产自动回退），
 *  按扩展名匹配，其余 → file 兜底 */
export function fileKindOf(entry: {
  is_dir: boolean;
  extension: string;
  is_symlink?: boolean;
}): FileKind {
  if (entry.is_dir) return "folder";
  if (entry.is_symlink) return "link";
  const ext = entry.extension;
  for (const [set, kind] of EXT_KIND) {
    if (set.has(ext)) return kind;
  }
  return "file";
}

/** v0.32 右键解压资格：压缩包扩展名（rar/7z/tar.xz 走系统 tar 兜底）。
 *  裸 .xz 例外：后端暂不支持（macOS bsdtar 对裸 xz 有 mtree 误判、Windows 无解压器） */
const EXTRACTABLE_EXTS = new Set([...ARCHIVE_EXTS].filter((e) => e !== "xz"));

/**
 * v0.54 压缩包查看支持范围（应用内窗口化浏览）：zip 全功能（含删/加），
 * tar 家族（tar/tar.gz/tgz/tar.bz2/tbz）只读浏览；rar/7z/xz 不支持（走系统关联/解压）。
 * 用完整文件名后缀判定——tar.gz 的 FileEntry.extension 是最后一段 "gz"，不可用。
 */
export function browsableArchiveOf(name: string): "zip" | "tar" | null {
  const n = name.toLowerCase();
  if (n.endsWith(".zip")) return "zip";
  if (
    n.endsWith(".tar") ||
    n.endsWith(".tar.gz") ||
    n.endsWith(".tgz") ||
    n.endsWith(".tar.bz2") ||
    n.endsWith(".tbz") ||
    n.endsWith(".tbz2")
  ) {
    return "tar";
  }
  return null;
}

export function isArchiveExt(ext: string): boolean {
  return EXTRACTABLE_EXTS.has(ext.toLowerCase());
}

// ==================== 文本编辑器适用性 ====================

/**
 * 右键「用 VSCode 打开」等编辑器快捷项的准入判定（v0.55）：只放行文本 / 代码 /
 * 未知类型与目录（目录 = 作为工作区）；图片、音视频、压缩包、PDF、可执行文件以及
 * Office 二进制文档（doc/docx/xls/xlsx/ppt/pptx…）一律隐藏——交给文本编辑器只会
 * 得到乱码。CSV / TSV / Tab / SVG 虽被 filekind 归到 sheet / image，内容本身是纯文本，按例外放行。
 */
const TEXT_EDITOR_KINDS: ReadonlySet<FileKind> = new Set<FileKind>([
  "folder",
  "link",
  "code",
  "text",
  "file",
]);

const TEXT_EDITOR_EXT_EXCEPTIONS = new Set(["csv", "tsv", "tab", "svg"]);

export function canOpenAsText(entry: {
  is_dir: boolean;
  extension: string;
  is_symlink?: boolean;
}): boolean {
  const ext = entry.extension.toLowerCase();
  if (TEXT_EDITOR_EXT_EXCEPTIONS.has(ext)) return true;
  return TEXT_EDITOR_KINDS.has(fileKindOf({ ...entry, extension: ext }));
}

// ==================== 搜索按类型过滤（feat/search-filetype） ====================

/** 搜索类型过滤器：全部（不过滤）/ 文件夹 / 文件（= 非文件夹）/ 图片 / 视频 / 程序 */
export type SearchType = "all" | "folder" | "file" | "image" | "video" | "app";

/**
 * 类型过滤的后端参数（fd / 全盘索引共用契约）：isDir = 目录性要求，
 * exts = 扩展名白名单（小写无点）。null 表示不约束。
 * 三类扩展名类型在 Rust 侧按同样的小写无点语义过滤（find.rs / engine.rs），
 * 在 MAX 截断前生效——选「图片」不会因 500 条截断漏掉更深的命中。
 */
export function searchTypeParams(type: SearchType): { isDir: boolean | null; exts: string[] | null } {
  switch (type) {
    case "folder":
      return { isDir: true, exts: null };
    case "file":
      return { isDir: false, exts: null };
    case "image":
      return { isDir: false, exts: [...IMAGE_EXTS] };
    case "video":
      return { isDir: false, exts: [...VIDEO_EXTS] };
    case "app":
      return { isDir: false, exts: [...APP_EXTS] };
    default:
      return { isDir: null, exts: null };
  }
}

/**
 * 当前层（前端过滤）的类型判定，语义与后端参数一致：
 * folder = is_dir；file = 非目录；image/video/app = 非目录且扩展名命中集合。
 * 符号链接不特判——链接按扩展名归类，与后端扩展名过滤行为对齐。
 */
export function matchesSearchType(entry: { is_dir: boolean; extension: string }, type: SearchType): boolean {
  switch (type) {
    case "folder":
      return entry.is_dir;
    case "file":
      return !entry.is_dir;
    case "image":
      return !entry.is_dir && IMAGE_EXTS.has(entry.extension);
    case "video":
      return !entry.is_dir && VIDEO_EXTS.has(entry.extension);
    case "app":
      return !entry.is_dir && APP_EXTS.has(entry.extension);
    default:
      return true;
  }
}
