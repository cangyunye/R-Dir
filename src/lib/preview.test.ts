import { describe, it, expect } from "vitest";
import {
  browseKindOf,
  PREVIEW_CENTER_A4_ASPECT,
  PREVIEW_CENTER_HEIGHT_RATIO,
  PREVIEW_CENTER_MIN_WIDTH,
  computeCenterWindowSize,
  isImageEntry,
  isPreviewable,
  isRemotePath,
  isTextLike,
  previewKindOf,
  computeImageLayout,
  IDENTITY_TRANSFORM,
  type ImageTransform,
} from "./preview";
import type { FileEntry } from "./types";

function entry(over: Partial<FileEntry> = {}): FileEntry {
  return {
    name: "a.png",
    path: "/mock/home/a.png",
    is_dir: false,
    is_symlink: false,
    size: 100,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: "png",
    ...over,
  };
}

describe("browseKindOf(v0.55 浏览模式分型)", () => {
  it("七类分型：图片/视频/音乐/文本/文档/表格/其他", () => {
    expect(browseKindOf(entry({ name: "a.png", extension: "png" }))).toBe("image");
    expect(browseKindOf(entry({ name: "a.mp4", extension: "mp4" }))).toBe("video");
    expect(browseKindOf(entry({ name: "a.mp3", extension: "mp3" }))).toBe("audio");
    expect(browseKindOf(entry({ name: "a.txt", extension: "txt" }))).toBe("text");
    expect(browseKindOf(entry({ name: "a.csv", extension: "csv" }))).toBe("sheet");
    expect(browseKindOf(entry({ name: "a.tsv", extension: "tsv" }))).toBe("sheet");
    expect(browseKindOf(entry({ name: "a.tab", extension: "tab" }))).toBe("sheet");
    expect(browseKindOf(entry({ name: "a.docx", extension: "docx" }))).toBe("doc");
    expect(browseKindOf(entry({ name: "a.pdf", extension: "pdf" }))).toBe("doc");
    expect(browseKindOf(entry({ name: "a.xlsx", extension: "xlsx" }))).toBe("sheet");
    expect(browseKindOf(entry({ name: "a.zip", extension: "zip" }))).toBe("other");
    expect(browseKindOf(entry({ name: "a.exe", extension: "exe" }))).toBe("other");
    expect(browseKindOf(entry({ name: "blob", extension: "" }))).toBe("text");
  });
});

describe("previewKindOf", () => {
  it("图片 → image", () => {
    expect(previewKindOf(entry())).toBe("image");
    expect(previewKindOf(entry({ name: "a.jpg", extension: "jpg" }))).toBe("image");
    expect(previewKindOf(entry({ name: "a.svg", extension: "svg" }))).toBe("image");
  });

  it("文本类 → text", () => {
    for (const ext of ["txt", "md", "log", "ini", "conf"]) {
      expect(previewKindOf(entry({ name: `a.${ext}`, extension: ext }))).toBe("text");
    }
  });

  it("v0.30 代码类（sh/py/rs/ts…）仍为纯文本 → text", () => {
    for (const ext of ["html", "css", "sh", "py", "rs", "ts", "sql"]) {
      expect(previewKindOf(entry({ name: `a.${ext}`, extension: ext }))).toBe("text");
    }
  });

  it("v0.61 YAML / TOML → 结构树；浏览模式归文本", () => {
    for (const ext of ["yaml", "yml"]) {
      expect(previewKindOf(entry({ name: `a.${ext}`, extension: ext }))).toBe("yaml");
    }
    expect(previewKindOf(entry({ name: "Cargo.toml", extension: "toml" }))).toBe("toml");
    expect(isTextLike(entry({ name: "a.yaml", extension: "yaml" }))).toBe(true);
    expect(isTextLike(entry({ name: "Cargo.toml", extension: "toml" }))).toBe(true);
    expect(browseKindOf(entry({ name: "a.yaml", extension: "yaml" }))).toBe("text");
    expect(browseKindOf(entry({ name: "Cargo.toml", extension: "toml" }))).toBe("text");
    expect(isPreviewable(entry({ name: "a.yaml", extension: "yaml" }))).toBe(true);
    expect(isPreviewable(entry({ name: "Cargo.toml", extension: "toml" }))).toBe(true);
  });

  it("v0.57 XML / 工程配置 → xml；svg 仍图片、html 仍文本", () => {
    for (const ext of [
      "xml", "xsd", "xsl", "xslt", "xaml", "plist", "csproj", "fsproj", "vbproj",
      "vcxproj", "props", "targets", "nuspec", "resx", "rss", "atom", "opml",
      "wsdl", "xib", "storyboard", "manifest",
    ]) {
      expect(previewKindOf(entry({ name: `a.${ext}`, extension: ext }))).toBe("xml");
    }
    expect(previewKindOf(entry({ name: "a.svg", extension: "svg" }))).toBe("image");
    expect(previewKindOf(entry({ name: "a.html", extension: "html" }))).toBe("text");
    expect(browseKindOf(entry({ name: "a.xml", extension: "xml" }))).toBe("text");
    expect(isPreviewable(entry({ name: "a.xml", extension: "xml" }))).toBe(true);
  });

  it("v0.58 JSON / JSONC → json；json5/jsonl 仍文本", () => {
    expect(previewKindOf(entry({ name: "a.json", extension: "json" }))).toBe("json");
    expect(previewKindOf(entry({ name: "tsconfig.jsonc", extension: "jsonc" }))).toBe("json");
    expect(previewKindOf(entry({ name: "a.json5", extension: "json5" }))).toBe("text");
    expect(previewKindOf(entry({ name: "a.jsonl", extension: "jsonl" }))).toBe("text");
    expect(browseKindOf(entry({ name: "a.json", extension: "json" }))).toBe("text");
    expect(isPreviewable(entry({ name: "a.json", extension: "json" }))).toBe(true);
  });

  it("v0.30 补充的纯文本扩展名（ini 同族配置 / 脚本 / 字幕 / 工程文件）→ text", () => {
    for (const ext of ["cfg", "properties", "reg", "bat", "ps1", "srt", "lock", "patch"]) {
      expect(previewKindOf(entry({ name: `a.${ext}`, extension: ext }))).toBe("text");
    }
  });

  it("v0.30 点文件 / 无扩展名约定文件按文件名匹配（后端对点文件给空扩展名）", () => {
    for (const name of [".gitignore", ".env", ".env.local", ".editorconfig", ".bashrc", "Makefile", "Dockerfile", "LICENSE", "README"]) {
      expect(previewKindOf(entry({ name, extension: "" }))).toBe("text");
    }
    // .env.production：后端扩展名为 production，仍按 .env 前缀命中
    expect(previewKindOf(entry({ name: ".env.production", extension: "production" }))).toBe("text");
    // v0.42 未知点文件 / 无扩展名 / 乱扩展名：不再 info，按内容试探文本（text-probe，
    // 后端 NOT_TEXT 码分流回退；.DS_Store 这类二进制点文件探测失败回信息卡而非误渲乱码）
    expect(previewKindOf(entry({ name: ".DS_Store", extension: "" }))).toBe("text-probe");
    expect(previewKindOf(entry({ name: "somebinary", extension: "" }))).toBe("text-probe");
    expect(previewKindOf(entry({ name: "data.fkj", extension: "fkj" }))).toBe("text-probe");
  });

  it("isTextLike 对目录为 false；图片/Office 不被文本判定抢走", () => {
    expect(isTextLike(entry({ is_dir: true, extension: "" }))).toBe(false);
    expect(isTextLike(entry({ name: "a.svg", extension: "svg" }))).toBe(false);
    expect(isTextLike(entry({ name: "a.xlsx", extension: "xlsx" }))).toBe(false);
    expect(previewKindOf(entry({ name: "a.svg", extension: "svg" }))).toBe("image");
  });

  it("表格预览：calamine 工作簿 + v0.56 csv/tsv/tab 分隔文本 → sheet；numbers 不支持走 doc", () => {
    for (const ext of ["xlsx", "xlsm", "xlsb", "xls", "ods", "csv", "tsv", "tab"]) {
      expect(previewKindOf(entry({ name: `a.${ext}`, extension: ext }))).toBe("sheet");
    }
    expect(previewKindOf(entry({ name: "a.numbers", extension: "numbers" }))).toBe("doc");
    // 表格参与图文浏览模式收录（info/text-probe 之外的都收录）
    expect(isPreviewable(entry({ name: "a.xlsx", extension: "xlsx" }))).toBe(true);
    expect(isPreviewable(entry({ name: "a.csv", extension: "csv" }))).toBe(true);
  });

  it("PDF/Office → doc", () => {
    expect(previewKindOf(entry({ name: "a.pdf", extension: "pdf" }))).toBe("doc");
    expect(previewKindOf(entry({ name: "a.docx", extension: "docx" }))).toBe("doc");
    expect(previewKindOf(entry({ name: "a.pptx", extension: "pptx" }))).toBe("doc");
  });

  it("目录 → info（不预览内容）", () => {
    expect(previewKindOf(entry({ is_dir: true, extension: "" }))).toBe("info");
  });

  it("不支持的类型 → info（已知二进制类型不试探）", () => {
    expect(previewKindOf(entry({ name: "a.zip", extension: "zip" }))).toBe("info");
    expect(previewKindOf(entry({ name: "a.mp4", extension: "mp4" }))).toBe("info");
    expect(previewKindOf(entry({ name: "a.exe", extension: "exe" }))).toBe("info");
  });

  it("远程路径一律 info（本地暂只）", () => {
    expect(previewKindOf(entry({ path: "sftp://u@h:22/a.png" }))).toBe("info");
    expect(previewKindOf(entry({ path: "http://x/a.png" }))).toBe("info");
    expect(previewKindOf(entry({ path: "tags://red/a.png" }))).toBe("info");
    // v0.42 远程未知类型同样不试探
    expect(previewKindOf(entry({ path: "sftp://u@h:22/payload", extension: "" }))).toBe("info");
  });
});

describe("isPreviewable / isRemotePath", () => {
  it("isPreviewable 排除 info 与 text-probe（浏览模式收录面 v0.42 不变）", () => {
    expect(isPreviewable(entry())).toBe(true);
    expect(isPreviewable(entry({ name: "a.zip", extension: "zip" }))).toBe(false);
    expect(isPreviewable(entry({ is_dir: true, extension: "" }))).toBe(false);
    // 未知类型试探不进图文浏览模式（未知文件批量读内容 = IO 放大）
    expect(isPreviewable(entry({ name: "somebinary", extension: "" }))).toBe(false);
  });

  it("isRemotePath 识别 sftp/http/tags", () => {
    expect(isRemotePath("sftp://u@h:22/a")).toBe(true);
    expect(isRemotePath("https://x/a")).toBe(true);
    expect(isRemotePath("tags://red")).toBe(true);
    expect(isRemotePath("/local/a.png")).toBe(false);
  });
});

describe("computeCenterWindowSize（v0.54 居中大窗）", () => {
  // 1080p 全屏近似：内容行 ~1920×950，头尾 chrome ~84
  const CW = 1920;
  const CH = 950;
  const CHROME = 84;

  it("默认 A4 比例：高顶到 88% 容器高（−chrome），宽 = 高 × 210/297，总高不超容器", () => {
    const { w, h } = computeCenterWindowSize(CW, CH, PREVIEW_CENTER_A4_ASPECT, CHROME);
    // 内容高 = 950×0.88 − 84 = 752；宽 = 752 × 0.7071 ≈ 532
    expect(h).toBe(Math.round(752 + CHROME));
    expect(w).toBe(Math.round(752 * PREVIEW_CENTER_A4_ASPECT));
    expect(h).toBeLessThanOrEqual(CH);
    expect(w / (h - CHROME)).toBeCloseTo(PREVIEW_CENTER_A4_ASPECT, 2);
  });

  it("横版图片（21:9 带鱼屏全景）：宽被容器宽 90% 收窄，高按比例回落，仍不超容器", () => {
    const { w, h } = computeCenterWindowSize(CW, CH, 21 / 9, CHROME);
    // 宽受限：availW/aspect = 1728 ÷ 2.333 = 740.6 < 可用高 752 → 内容高顶到 740.6
    expect(h).toBe(Math.round(740.571 + CHROME));
    expect(w).toBe(Math.round(740.571 * (21 / 9)));
    expect(h).toBeLessThanOrEqual(CH);
    expect(w / (h - CHROME)).toBeCloseTo(21 / 9, 2);
  });

  it("横版图片（16:9）：容器够宽时高仍是约束，图片完整呈现", () => {
    const { w, h } = computeCenterWindowSize(CW, CH, 16 / 9, CHROME);
    expect(h).toBe(Math.round(752 + CHROME));
    expect(w / (h - CHROME)).toBeCloseTo(16 / 9, 2);
  });

  it("竖版图片（9:16）：高顶到上限，宽收窄", () => {
    const { w, h } = computeCenterWindowSize(CW, CH, 9 / 16, CHROME);
    expect(h).toBe(Math.round(752 + CHROME));
    expect(w / (h - CHROME)).toBeCloseTo(9 / 16, 2);
  });

  it("极窄图片（1:4）：最小宽 320 兜底，总高仍守 88% 承诺（宁可 letterbox）", () => {
    const { w, h } = computeCenterWindowSize(CW, CH, 0.25, CHROME);
    expect(w).toBe(PREVIEW_CENTER_MIN_WIDTH);
    expect(h).toBeLessThanOrEqual(CH * PREVIEW_CENTER_HEIGHT_RATIO);
  });

  it("窄容器：宽 clamp 到容器宽（不溢出），高 clamp 到容器高", () => {
    const { w, h } = computeCenterWindowSize(400, 300, PREVIEW_CENTER_A4_ASPECT, CHROME);
    expect(w).toBeLessThanOrEqual(400);
    expect(h).toBeLessThanOrEqual(300);
  });

  it("非法入参兜底：aspect 非正数回落 A4，零容器不出 NaN", () => {
    const bad = computeCenterWindowSize(1000, 800, -1, CHROME);
    expect(bad.w / (bad.h - CHROME)).toBeCloseTo(PREVIEW_CENTER_A4_ASPECT, 2);
    const zero = computeCenterWindowSize(0, 0, PREVIEW_CENTER_A4_ASPECT, CHROME);
    expect(Number.isFinite(zero.w)).toBe(true);
    expect(Number.isFinite(zero.h)).toBe(true);
  });
});

describe("computeImageLayout（v0.54.1 浏览模式适配/变换布局）", () => {
  const id = IDENTITY_TRANSFORM;
  const box = { w: 800, h: 600 };

  it("contain：整图可见（1600×900 → 800×450，宽贴合）", () => {
    const l = computeImageLayout(box.w, box.h, 1600, 900, "contain", id);
    expect(l).toEqual({ w: 800, h: 450 });
  });

  it("cover：短边贴合、长边溢出由容器裁切（1600×900 → 1067×600）", () => {
    const l = computeImageLayout(box.w, box.h, 1600, 900, "cover", id);
    expect(l.w).toBe(1067);
    expect(l.h).toBe(600);
  });

  it("fitH/fitW：单边贴合", () => {
    expect(computeImageLayout(box.w, box.h, 1600, 900, "fitH", id)).toEqual({ w: 1067, h: 600 });
    expect(computeImageLayout(box.w, box.h, 1600, 900, "fitW", id)).toEqual({ w: 800, h: 450 });
  });

  it("rotate 90°：显示宽高对调后再适配（1600×900 竖转 → 338×600）", () => {
    const t: ImageTransform = { rotate: 90, flipH: false, flipV: false };
    const l = computeImageLayout(box.w, box.h, 1600, 900, "contain", t);
    expect(l.w).toBe(338); // 900×(600/1600)
    expect(l.h).toBe(600);
  });

  it("zoom：用户倍率叠加且下限钳到 1", () => {
    const a = computeImageLayout(box.w, box.h, 1600, 900, "contain", id, 2);
    expect(a).toEqual({ w: 1600, h: 900 });
    const b = computeImageLayout(box.w, box.h, 1600, 900, "contain", id, 0.5);
    expect(b).toEqual({ w: 800, h: 450 });
  });

  it("零值防御：容器/图片为 0 返回 0 尺寸", () => {
    expect(computeImageLayout(0, 600, 1600, 900, "contain", id)).toEqual({ w: 0, h: 0 });
    expect(computeImageLayout(800, 600, 0, 0, "contain", id)).toEqual({ w: 0, h: 0 });
  });
});

describe("isImageEntry（v0.67 画廊图片查看器口径）", () => {
  it("只收本地图片：常见图片扩展名 → true；文本/目录/远程图片 → false", () => {
    expect(isImageEntry(entry({ name: "a.jpg", path: "/mock/home/a.jpg", extension: "jpg" }))).toBe(true);
    expect(isImageEntry(entry({ name: "b.svg", path: "/mock/home/b.svg", extension: "svg" }))).toBe(true);
    expect(isImageEntry(entry({ name: "a.txt", path: "/mock/home/a.txt", extension: "txt" }))).toBe(false);
    expect(isImageEntry(entry({ path: "/mock/home/dir", extension: "", is_dir: true }))).toBe(false);
    expect(isImageEntry(entry({ path: "sftp://host/a.png", name: "a.png", extension: "png" }))).toBe(false);
  });
});
