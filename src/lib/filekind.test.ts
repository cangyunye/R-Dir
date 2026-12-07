import { describe, it, expect } from "vitest";
import { canOpenAsText, fileKindOf, isArchiveExt, THUMBNAIL_KINDS, FILE_KINDS, matchesSearchType, searchTypeParams } from "./filekind";

const mk = (is_dir: boolean, extension: string, is_symlink?: boolean) => ({
  is_dir,
  extension,
  is_symlink,
});

describe("fileKindOf（v0.27 文件类型分类）", () => {
  it("目录恒为 folder，不看扩展名", () => {
    expect(fileKindOf(mk(true, "zip"))).toBe("folder");
    expect(fileKindOf(mk(true, ""))).toBe("folder");
  });

  it("核心扩展名映射", () => {
    expect(fileKindOf(mk(false, "png"))).toBe("image");
    expect(fileKindOf(mk(false, "jpeg"))).toBe("image");
    expect(fileKindOf(mk(false, "mp4"))).toBe("video");
    expect(fileKindOf(mk(false, "flac"))).toBe("audio");
    expect(fileKindOf(mk(false, "7z"))).toBe("archive");
    expect(fileKindOf(mk(false, "rs"))).toBe("code");
    expect(fileKindOf(mk(false, "docx"))).toBe("doc");
    expect(fileKindOf(mk(false, "xlsx"))).toBe("sheet");
    expect(fileKindOf(mk(false, "pptx"))).toBe("slide");
    expect(fileKindOf(mk(false, "md"))).toBe("text");
  });

  it("v0.27 新增 pdf 与 app 分类", () => {
    expect(fileKindOf(mk(false, "pdf"))).toBe("pdf");
    for (const ext of ["exe", "msi", "dmg", "app", "deb", "appimage", "apk"]) {
      expect(fileKindOf(mk(false, ext))).toBe("app");
    }
  });

  it("未知扩展名落 file 兜底", () => {
    expect(fileKindOf(mk(false, "xyz"))).toBe("file");
    expect(fileKindOf(mk(false, ""))).toBe("file");
  });

  it("14 类完整且缩略图资格是子集", () => {
    expect(FILE_KINDS).toHaveLength(14); // v0.52 新增 link（符号链接锁链图标）
    for (const k of THUMBNAIL_KINDS) expect(FILE_KINDS).toContain(k);
  });

  it("v0.52 符号链接独立为 link 类型（类型列/图标以链接呈现，不论扩展名）", () => {
    expect(fileKindOf(mk(false, "txt", true))).toBe("link");
    expect(fileKindOf(mk(false, "", true))).toBe("link");
    expect(fileKindOf(mk(true, "", true))).toBe("folder"); // 目录优先于链接判定
    expect(fileKindOf(mk(false, "png"))).not.toBe("link");
  });

  it("v0.32 isArchiveExt：常见压缩包可解压，裸 xz 例外（后端暂不支持）", () => {
    for (const ext of ["zip", "rar", "7z", "tar", "gz", "bz2", "tgz", "tbz", "txz"]) {
      expect(isArchiveExt(ext)).toBe(true);
    }
    expect(isArchiveExt("ZIP")).toBe(true); // 大小写不敏感
    expect(isArchiveExt("xz")).toBe(false);
    expect(isArchiveExt("txt")).toBe(false);
    expect(isArchiveExt("")).toBe(false);
  });
});

describe("canOpenAsText（右键编辑器快捷项过滤，v0.55）", () => {
  it("文本 / 代码 / 未知类型 / 目录可交给文本编辑器", () => {
    for (const ext of ["txt", "md", "log", "rs", "ts", "tsx", "json", "yaml", "yml", "toml", "xml", ""]) {
      expect(canOpenAsText(mk(false, ext))).toBe(true);
    }
    expect(canOpenAsText(mk(false, "xyz"))).toBe(true); // 未知扩展名按文本兜底
    expect(canOpenAsText(mk(true, ""))).toBe(true); // 目录 = 作为工作区
    expect(canOpenAsText(mk(true, "zip"))).toBe(true);
  });

  it("Office 二进制文档 / 图片 / 音视频 / 压缩包 / PDF / 可执行文件不出现", () => {
    for (const ext of ["xlsx", "xls", "xlsm", "docx", "doc", "pptx", "ppt", "odt", "ods", "pdf"]) {
      expect(canOpenAsText(mk(false, ext))).toBe(false);
    }
    for (const ext of ["png", "jpg", "gif", "webp", "ico", "mp4", "mkv", "mp3", "flac", "zip", "7z", "rar", "gz"]) {
      expect(canOpenAsText(mk(false, ext))).toBe(false);
    }
    for (const ext of ["exe", "msi", "dmg", "apk", "deb"]) {
      expect(canOpenAsText(mk(false, ext))).toBe(false);
    }
  });

  it("CSV / TSV / Tab / SVG 被归到 sheet / image，但内容为纯文本仍放行", () => {
    for (const ext of ["csv", "tsv", "tab"]) {
      expect(fileKindOf(mk(false, ext))).toBe("sheet");
      expect(canOpenAsText(mk(false, ext))).toBe(true);
    }
    expect(fileKindOf(mk(false, "svg"))).toBe("image");
    expect(canOpenAsText(mk(false, "svg"))).toBe(true);
  });

  it("扩展名大小写不敏感", () => {
    expect(canOpenAsText(mk(false, "XLSX"))).toBe(false);
    expect(canOpenAsText(mk(false, "CSV"))).toBe(true);
  });
});

describe("搜索类型过滤（feat/search-filetype）", () => {
  const img = mk(false, "png");
  const vid = mk(false, "mp4");
  const exe = mk(false, "exe");
  const txt = mk(false, "txt");
  const dir = mk(true, "");

  it("matchesSearchType：文件夹 / 文件二分全集", () => {
    expect(matchesSearchType(dir, "folder")).toBe(true);
    expect(matchesSearchType(img, "folder")).toBe(false);
    // 「文件」= 所有非文件夹（含图片/视频/程序），语义对齐资源管理器
    expect(matchesSearchType(img, "file")).toBe(true);
    expect(matchesSearchType(vid, "file")).toBe(true);
    expect(matchesSearchType(dir, "file")).toBe(false);
  });

  it("matchesSearchType：扩展名子集只命中对应类型且排除目录", () => {
    expect(matchesSearchType(img, "image")).toBe(true);
    expect(matchesSearchType(vid, "image")).toBe(false);
    expect(matchesSearchType(vid, "video")).toBe(true);
    expect(matchesSearchType(exe, "app")).toBe(true);
    expect(matchesSearchType(txt, "app")).toBe(false);
    // 名字带扩展名的目录不命中扩展名类型（目录没有「扩展名」）
    expect(matchesSearchType(mk(true, "png"), "image")).toBe(false);
    // 全部 = 不过滤
    expect(matchesSearchType(dir, "all")).toBe(true);
    expect(matchesSearchType(img, "all")).toBe(true);
  });

  it("searchTypeParams：三引擎后端契约（isDir + exts 白名单，null = 不约束）", () => {
    expect(searchTypeParams("all")).toEqual({ isDir: null, exts: null });
    expect(searchTypeParams("folder")).toEqual({ isDir: true, exts: null });
    expect(searchTypeParams("file")).toEqual({ isDir: false, exts: null });
    const imgParams = searchTypeParams("image");
    expect(imgParams.isDir).toBe(false);
    expect(imgParams.exts).toContain("png");
    expect(imgParams.exts).toContain("jpg");
    expect(searchTypeParams("video").exts).toContain("mp4");
    expect(searchTypeParams("app").exts).toContain("exe");
    // 与 fileKindOf 分类同源：白名单扩展名在 kind 分类下必落对应类型
    for (const ext of imgParams.exts!) expect(fileKindOf(mk(false, ext))).toBe("image");
  });
});
