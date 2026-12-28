/**
 * 预览类型门控（v0.28.0）：FileKind → 预览栏/图文浏览模式的呈现方式。
 *
 * - image：原图预览（preview_data 原字节，保 GIF 动画）
 * - text：文本渲染（read_text_file）
 * - doc：首页缩略图卡（thumb_get，PDF/Office 走 QuickLook）
 * - info：不预览内容，仅元信息 + 外部打开
 *
 * 远程路径（sftp/http/tags）一律 info（下载链路后续版本再接）。
 *
 * v0.30 文本类扩容：filekind 的 text/code 两类全部按文本预览（此前 code 类
 * json/yaml/toml/xml/sh 等一律 info），另补一批 filekind 未归类的纯文本扩展名
 * （ini 同族的 cfg/properties/reg、csv/tsv、bat/ps1、字幕、构建脚本等）与
 * 点文件/无扩展名的约定文件名（.gitignore、.env 及 .env.*、Makefile、Dockerfile、LICENSE 等）。
 * 后端 Path::extension() 对点文件返回空串，所以点文件必须按完整文件名匹配。
 *
 * v0.42 未知类型试探：本地文件 filekind 落「file」桶（未知/乱写/无扩展名）时不再 info，
 * 按 text-probe 试探文本预览——后端 read_text_file 判二进制产出 NOT_TEXT 码，前端据此
 * 回退「疑似二进制」信息卡（PreviewBody）。已知二进制类型（video/audio/archive/app）
 * 与远程路径仍 info 不试探；图文浏览模式收录（isPreviewable）保持不变（未知类型批量
 * 读内容 = IO 放大 + 失败卡噪声）。
 */
import type { FileEntry } from "@/lib/types";
import { fileKindOf } from "@/lib/filekind";
import { isSniffedImage } from "@/lib/probe";

export type PreviewKind = "image" | "text" | "doc" | "info" | "text-probe" | "sheet" | "xml" | "json" | "yaml" | "toml";

/** 原图字节上限：超过后回退缩略图放大（后端 preview_data 同步把关） */
export const PREVIEW_IMAGE_MAX_BYTES = 30 * 1024 * 1024;
/** 文本预览字符上限：超过后提示过大，不渲染 */
export const PREVIEW_TEXT_MAX_BYTES = 2 * 1024 * 1024;
/** 压缩包查看（v0.54）：小 zip 内嵌预览栏，超过开浏览窗口的体积分界 */
export const ARCHIVE_INLINE_MAX_BYTES = 16 * 1024 * 1024;
/** 表格预览字节上限：calamine 把工作簿整体读入内存、分隔文本也整读解码，前端预守卫（后端 100MB 硬上限） */
export const PREVIEW_SHEET_MAX_BYTES = 50 * 1024 * 1024;
/** XML 树形预览字节上限（v0.57）：与后端 text_diff::MAX_TEXT_BYTES 对齐 */
export const PREVIEW_XML_MAX_BYTES = 8 * 1024 * 1024;
/** JSON 树形预览字节上限（v0.58）：前端 JSON.parse + 建树，2MB 约 5 万节点护栏内 */
export const PREVIEW_JSON_MAX_BYTES = 2 * 1024 * 1024;
/** YAML / TOML 树形预览字节上限（v0.61）：与 JSON 同口径，前端解析后再建树 */
export const PREVIEW_CONFIG_MAX_BYTES = 2 * 1024 * 1024;

/** v0.57 XML 树形预览扩展名（含常见工程/配置文件；.svg 保持图片、.html 保持文本、
 *  .axml 是 Android 编译后的二进制 XML 不纳入）。 */
const XML_PREVIEW_EXTS = new Set([
  "xml", "xsd", "xsl", "xslt", "xaml", "xib", "storyboard", "plist",
  "csproj", "fsproj", "vbproj", "vcxproj", "proj", "props", "targets", "nuspec",
  "resx", "rss", "atom", "opml", "wsdl", "kml", "gpx", "drawio", "ui", "qrc",
  "iml", "manifest", "wxs", "wxi", "xamlx", "filters",
]);

/** v0.58 JSON 树形预览扩展名（.jsonc 允许注释/尾逗号；.json5/.jsonl 仍按文本预览） */
const JSON_PREVIEW_EXTS = new Set(["json", "jsonc"]);

/** v0.61 YAML / TOML 树形预览扩展名 */
const YAML_PREVIEW_EXTS = new Set(["yaml", "yml"]);
const TOML_PREVIEW_EXTS = new Set(["toml"]);

/** 表格预览扩展名：v0.55 calamine（xlsx/xlsm/xlsb/xls/ods），v0.56 补 csv/tsv/tab
 *  分隔文本（同一套 SheetInfo/SheetData 协议、自动 UTF-8/GBK 解码与分隔符嗅探）。
 *  numbers 是 Apple 格式不支持，仍走 doc 卡。 */
const SHEET_PREVIEW_EXTS = new Set(["xlsx", "xlsm", "xlsb", "xls", "ods", "csv", "tsv", "tab"]);

/** filekind 未归入 text/code、但按文本读才有意义的扩展名（小写、不带点）。
 *  csv/tsv/tab 自 v0.56 起走表格预览（不再在此列；右键「以文本打开」仍保留）。 */
const TEXT_PREVIEW_EXTS = new Set([
  // 文档 / 标记
  "text", "markdown", "mdx", "rst", "adoc", "asciidoc", "org", "tex", "bib", "nfo",
  // 配置（ini 同族）
  "cfg", "config", "cnf", "properties", "plist", "reg", "desktop", "service", "rules",
  "editorconfig", "gitignore", "gitattributes", "gitmodules", "gitconfig", "npmrc", "yarnrc",
  "nvmrc", "dockerignore", "htaccess", "ovpn",
  // 脚本（filekind code 未收录的）
  "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "ahk", "fish", "ksh", "csh", "tcsh", "awk",
  "pl", "pm", "tcl", "r", "jl", "ex", "exs", "erl", "hs", "ml", "scala", "clj", "groovy",
  "gradle", "kts", "cs", "fs", "nim", "cr", "m", "mm", "asm", "s",
  // 数据 / 序列化 / 工程文件
  "jsonc", "json5", "jsonl", "ndjson", "ipynb", "proto", "graphql", "gql",
  "tf", "tfvars", "hcl", "cue", "nix", "xaml", "resx", "csproj", "fsproj", "vbproj", "sln",
  "props", "targets", "nuspec", "pom", "xsd", "xsl", "xslt", "dtd", "htm", "xhtml", "rss",
  "atom", "opml", "wsdl", "url", "webloc", "ics", "vcf", "eml", "po", "pot", "strings",
  // 字幕 / 歌词
  "srt", "vtt", "ass", "ssa", "lrc", "sub",
  // 构建 / 版本 / 证书文本
  "mk", "cmake", "ninja", "gn", "gni", "bzl", "bazel", "lock", "sum", "mod", "diff", "patch",
  "pem", "crt", "pub", "gemspec", "rake", "podspec",
]);

/** 无扩展名 / 仅点前缀的约定文件名（小写完整文件名） */
const TEXT_PREVIEW_NAMES = new Set([
  "makefile", "gnumakefile", "dockerfile", "containerfile", "vagrantfile", "jenkinsfile",
  "procfile", "gemfile", "rakefile", "brewfile", "podfile", "fastfile", "appfile",
  "license", "licence", "copying", "readme", "changelog", "changes", "history", "authors",
  "contributors", "maintainers", "notice", "todo", "version", "install", "news", "thanks",
  ".gitignore", ".gitattributes", ".gitmodules", ".gitconfig", ".editorconfig", ".npmrc",
  ".yarnrc", ".nvmrc", ".prettierrc", ".eslintrc", ".babelrc", ".stylelintrc",
  ".browserslistrc", ".bashrc", ".bash_profile", ".bash_aliases", ".zshrc", ".zshenv",
  ".zprofile", ".profile", ".vimrc", ".inputrc", ".htaccess", ".dockerignore",
  ".prettierignore", ".eslintignore", ".npmignore", ".gitkeep", ".mailmap", ".clang-format",
  ".flake8", ".pylintrc",
]);

export function isRemotePath(path: string): boolean {
  return (
    path.startsWith("sftp://") ||
    path.startsWith("http://") ||
    path.startsWith("https://") ||
    path.startsWith("tags://")
  );
}

/** 是否按文本预览：filekind text/code 两类 + 补充扩展名 + 约定文件名（含 .env / .env.*） */
export function isTextLike(entry: FileEntry): boolean {
  if (entry.is_dir) return false;
  const kind = fileKindOf(entry);
  if (kind === "text" || kind === "code") return true;
  if (TEXT_PREVIEW_EXTS.has(entry.extension)) return true;
  const name = entry.name.toLowerCase();
  return TEXT_PREVIEW_NAMES.has(name) || name.startsWith(".env");
}

/** 该条目在预览栏/浏览模式中的呈现方式 */
export function previewKindOf(entry: FileEntry): PreviewKind {
  if (entry.is_dir || isRemotePath(entry.path)) return "info";
  // v0.57 XML 树形预览：必须放在 isTextLike 之前，xml/xsd/csproj/plist 等会先命中文本桶。
  if (XML_PREVIEW_EXTS.has(entry.extension)) return "xml";
  // v0.58 JSON 树形预览：json 属于 code 桶、jsonc 属于补充文本桶，都要先于 isTextLike。
  if (JSON_PREVIEW_EXTS.has(entry.extension)) return "json";
  // v0.61 YAML / TOML 树形预览：同样先于 isTextLike（两者都在 code / 文本桶里）。
  if (YAML_PREVIEW_EXTS.has(entry.extension)) return "yaml";
  if (TOML_PREVIEW_EXTS.has(entry.extension)) return "toml";
  if (isTextLike(entry)) return "text";
  // v0.55 表格预览（calamine 支持的电子表格；csv/tsv 已在上面按原文文本先行命中）
  if (SHEET_PREVIEW_EXTS.has(entry.extension)) return "sheet";
  switch (fileKindOf(entry)) {
    case "image":
      return "image";
    case "pdf":
    case "doc":
    case "sheet":
    case "slide":
      return "doc";
    case "file":
      // v0.42 未知/乱写/无扩展名：按内容试探文本预览（后端 NOT_TEXT 码分流回退）
      return "text-probe";
    default:
      return "info";
  }
}

/** v0.55 浏览模式分型（顶栏工具条按类型渲染）：image 图片 / video 视频 /
 *  audio 音乐 / text 文本 / doc 文档(Word/PDF/PPT) / sheet 表格(Excel) / other 其他。
 *  无扩展名嗅探命中的图片由调用方（BrowseMode）先判 image 再落本函数。 */
export type BrowseKind = "image" | "video" | "audio" | "text" | "doc" | "sheet" | "other";

export function browseKindOf(entry: FileEntry): BrowseKind {
  const pk = previewKindOf(entry);
  if (pk === "image") return "image";
  if (
    pk === "text" ||
    pk === "text-probe" ||
    pk === "xml" ||
    pk === "json" ||
    pk === "yaml" ||
    pk === "toml"
  )
    return "text";
  if (pk === "sheet") return "sheet";
  if (pk === "doc") return "doc";
  // info 桶按 filekind 细分：视频/音频独立成类（未来播放器接入），其余归 other
  const fk = fileKindOf(entry);
  if (fk === "video") return "video";
  if (fk === "audio") return "audio";
  return "other";
}

/** 是否可预览内容（图文浏览模式收录依据；info 与 text-probe 不参与——未知类型批量读内容是 IO 放大） */
export function isPreviewable(entry: FileEntry): boolean {
  const kind = previewKindOf(entry);
  return kind !== "info" && kind !== "text-probe";
}

/**
 * 图片查看器口径（v0.67 大图标大图）：目录内图片条目 + 已嗅探命中的无扩展名图片。
 * 仅本地图片参与（远程路径 previewKindOf 落 info，不进查看器）。
 */
export function isImageEntry(entry: FileEntry): boolean {
  if (entry.is_dir) return false;
  return previewKindOf(entry) === "image" || isSniffedImage(entry);
}

// ---- v0.54 居中大窗尺寸 ----

/** A4 纸宽高比（宽/高 = 210/297）：居中大窗文本/文档态的目标形状，像一页 Word 文档 */
export const PREVIEW_CENTER_A4_ASPECT = 210 / 297;
/** 表格宽屏比例（宽/高 = 16/9）：Excel 数据横向铺开，居中大窗不再套 A4 纸页宽度 */
export const PREVIEW_CENTER_SHEET_ASPECT = 16 / 9;
/** XML 树宽高比（4:3）：层级缩进 + 属性值需要横向空间，但不像表格那样铺满 */
export const PREVIEW_CENTER_XML_ASPECT = 4 / 3;
/** JSON 树宽高比（4:3）：与 XML 同口径，长键/长值需要横向空间 */
export const PREVIEW_CENTER_JSON_ASPECT = 4 / 3;
/** YAML / TOML 树宽高比（4:3）：与 JSON 同口径 */
export const PREVIEW_CENTER_CONFIG_ASPECT = PREVIEW_CENTER_JSON_ASPECT;
/** 内容区占容器高的上限比例（保证不超出上下屏幕） */
export const PREVIEW_CENTER_HEIGHT_RATIO = 0.88;
/** 内容区占容器宽的上限比例 */
export const PREVIEW_CENTER_WIDTH_RATIO = 0.9;
/** 最小窗宽下限：极小图（图标等）不给缩成指甲盖 */
export const PREVIEW_CENTER_MIN_WIDTH = 320;

/**
 * 居中大窗面板尺寸：内容区按给定宽高比（默认 A4，图片 = 自然宽高比）适配进
 * 「容器高 88% − 头尾操作条 / 容器宽 90%」的盒子里，取小者；返回面板总尺寸
 * （内容 + chrome）。全部取整且 clamp 不超容器，窗口再小也保住最小宽。
 */
export function computeCenterWindowSize(
  containerW: number,
  containerH: number,
  aspect: number,
  chromeH: number,
): { w: number; h: number } {
  const cw = Math.max(0, containerW);
  const ch = Math.max(0, containerH);
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : PREVIEW_CENTER_A4_ASPECT;
  // 内容区可用高度 = 容器高上限 − 头尾 chrome；宽度上限换算成同比例的高度再取小
  const availH = PREVIEW_CENTER_HEIGHT_RATIO * ch - chromeH;
  const availW = PREVIEW_CENTER_WIDTH_RATIO * cw;
  let h = Math.min(availH, availW / a);
  let w = h * a;
  if (w < PREVIEW_CENTER_MIN_WIDTH) {
    w = PREVIEW_CENTER_MIN_WIDTH;
    h = w / a;
  }
  // clamp（比例是 zoom 不变式，本地 px 核算即可）：
  // - 宽不超容器（窄容器 + 最小宽冲突时保最小宽）
  // - 总高硬上限 = 容器高 88%（「不超出上下屏幕」的承诺；最小宽兜底把高顶过
  //   availH 时宁可让图片 object-contain 轻微 letterbox，也不破高度承诺）
  w = Math.min(w, Math.max(cw, PREVIEW_CENTER_MIN_WIDTH));
  h = Math.min(h + chromeH, PREVIEW_CENTER_HEIGHT_RATIO * ch);
  return { w: Math.round(w), h: Math.round(h) };
}

// ==================== 浏览模式图片布局（v0.54.1 工具条计划） ====================

/** 浏览模式图片适配模式（actual = 实际大小 100%，按交换后自然尺寸 1:1 显示） */
export type PreviewFitMode = "contain" | "cover" | "fitH" | "fitW" | "actual";

/** 图片显示变换（显示态，不写文件）：90° 步进旋转 + 双向镜像 */
export interface ImageTransform {
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
}

export const IDENTITY_TRANSFORM: ImageTransform = { rotate: 0, flipH: false, flipV: false };

/** 缩放边界与步进（浏览模式键盘 −/+ 与滚轮共用） */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 10;
export const ZOOM_STEP = 1.2;
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/** 旋转 90°/270° 时显示宽高对调（适配基准按显示宽高算） */
export function transformSwapsDimensions(t: ImageTransform): boolean {
  return t.rotate === 90 || t.rotate === 270;
}

/**
 * 浏览模式图片布局计算（纯函数）：给定容器、自然尺寸、适配模式与显示变换，
 * 返回图片应渲染的显示尺寸（px，未含用户缩放倍率）。旋转/翻转先做显示宽高
 * 对调再套模式——转 90° 后「适配高度」按原图宽度贴合。
 * zoom 为用户在基准上的额外缩放倍率（≥1，滚轮/按钮调节）。
 */
export function computeImageLayout(
  boxW: number,
  boxH: number,
  natW: number,
  natH: number,
  fitMode: PreviewFitMode,
  transform: ImageTransform,
  zoom = 1,
): { w: number; h: number } {
  const bw = Math.max(0, boxW);
  const bh = Math.max(0, boxH);
  if (bw === 0 || bh === 0 || natW <= 0 || natH <= 0) return { w: 0, h: 0 };
  const swap = transformSwapsDimensions(transform);
  const w = swap ? natH : natW;
  const h = swap ? natW : natH;
  let dw = 0;
  let dh = 0;
  switch (fitMode) {
    // cover：比例 = max（短边贴合）——显示尺寸保持纵横比、超出容器由外层裁切，
    // 若直接取容器宽高会把非同比例图拉变形
    case "cover": {
      const scale = Math.max(bw / w, bh / h);
      dw = w * scale;
      dh = h * scale;
      break;
    }
    case "fitH":
      dh = bh;
      dw = (bh / h) * w;
      break;
    case "fitW":
      dw = bw;
      dh = (bw / w) * h;
      break;
    // actual：实际大小 100%（交换后自然尺寸 1:1）
    case "actual":
      dw = w;
      dh = h;
      break;
    case "contain":
    default:
      dw = Math.min(bw / w, bh / h) * w;
      dh = Math.min(bw / w, bh / h) * h;
      break;
  }
  return {
    w: Math.max(1, Math.round(dw * Math.max(1, zoom))),
    h: Math.max(1, Math.round(dh * Math.max(1, zoom))),
  };
}
