//! 快速文件检索（fd 语义）。
//!
//! 实现基于 `ignore` crate —— 这正是 fd 内部使用的遍历引擎，
//! 行为对齐 fd：
//! - 匹配文件名（默认正则，`glob = true` 时为通配符，等价 fd `--glob`）；
//! - `case_sensitive` 显式控制大小写（等价 fd `--case`；不再做 smart case，
//!   与搜索面板 Aa 灯钮的二态语义保持一致）；
//! - 默认跳过隐藏文件/目录、尊重 .gitignore / .ignore；
//! - 并行遍历目录（ignore 内部自带），结果按路径排序保证确定性；
//! - `max_depth` 限制深度；结果上限 `MAX_TOTAL` 防止超大目录卡 UI；
//! - `is_dir` / `exts` 类型过滤（搜索面板「类型」下拉）：在截断前生效，
//!   选「图片」等类型不会因 500 条上限漏掉更深的命中。

use globset::GlobBuilder;
use regex::RegexBuilder;
use serde::Serialize;
use std::path::Path;

/// 结果上限
const MAX_TOTAL: usize = 500;

#[derive(Serialize)]
pub struct FindEntry {
    /// 绝对路径
    pub path: String,
    /// 相对搜索根目录的展示路径
    pub rel_path: String,
    pub is_dir: bool,
    /// 文件字节数；目录 / stat 失败为 0（v0.59 结果行元数据）
    pub size: u64,
    /// 修改时间（Unix 毫秒）；stat 失败为 0（v0.59 结果行元数据）
    pub mtime: i64,
}

/// 文件名匹配器：正则（fd 默认）或通配符（fd `--glob`，整名匹配）
enum Matcher {
    Regex(regex::Regex),
    Glob(globset::GlobMatcher),
}

impl Matcher {
    fn is_match(&self, name: &str) -> bool {
        match self {
            Matcher::Regex(re) => re.is_match(name),
            Matcher::Glob(g) => g.is_match(name),
        }
    }
}

/// 兼容入口：不启用大小 / 时间筛选（既有单测与内部调用保持原签名）。
#[allow(clippy::too_many_arguments)]
pub fn find_files(
    pattern: &str,
    dir: &str,
    show_hidden: bool,
    max_depth: Option<usize>,
    glob: bool,
    case_sensitive: bool,
    is_dir: Option<bool>,
    exts: Option<Vec<String>>,
) -> Result<Vec<FindEntry>, String> {
    find_files_filtered(
        pattern,
        dir,
        show_hidden,
        max_depth,
        glob,
        case_sensitive,
        is_dir,
        exts,
        None,
        None,
        None,
        None,
    )
}

/// v0.59：带大小 / 时间筛选的检索入口（区间 min 含 / max 不含；时间 Unix 毫秒）。
#[allow(clippy::too_many_arguments)]
pub fn find_files_filtered(
    pattern: &str,
    dir: &str,
    show_hidden: bool,
    max_depth: Option<usize>,
    glob: bool,
    case_sensitive: bool,
    is_dir: Option<bool>,
    exts: Option<Vec<String>>,
    min_size: Option<u64>,
    max_size: Option<u64>,
    after_ms: Option<i64>,
    before_ms: Option<i64>,
) -> Result<Vec<FindEntry>, String> {
    let root = Path::new(dir);
    if !root.is_dir() {
        return Err(format!("目录不存在：{dir}"));
    }
    let pattern = pattern.trim();
    if pattern.is_empty() {
        return Ok(Vec::new());
    }

    let matcher = if glob {
        Matcher::Glob(
            GlobBuilder::new(pattern)
                .case_insensitive(!case_sensitive)
                .build()
                .map_err(|e| format!("无效的通配符模式：{e}"))?
                .compile_matcher(),
        )
    } else {
        Matcher::Regex(
            RegexBuilder::new(pattern)
                .case_insensitive(!case_sensitive)
                .build()
                .map_err(|e| format!("无效的正则表达式：{e}"))?,
        )
    };

    let mut builder = ignore::WalkBuilder::new(root);
    builder
        .hidden(!show_hidden) // ignore 语义：hidden(true) 跳过隐藏项
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .ignore(true)
        .require_git(false)
        .follow_links(false)
        .max_depth(max_depth)
        .sort_by_file_path(|a, b| a.cmp(b)) // 确定性输出
        // Windows 系统目录剪枝（回收站/系统卷信息）：这些目录不以点开头，
        // 躲过 hidden 过滤（ignore 只认 `.` 前缀不看 DOS 属性），盘根搜索
        // 时会搜进回收站（v0.51.1 用户反馈）；目录命中整棵跳过
        .filter_entry(|e| {
            !e.file_type().is_some_and(|ft| ft.is_dir())
                || !crate::search::is_system_junk_dir(e.file_name().to_string_lossy().as_ref())
        });

    let mut out: Vec<FindEntry> = Vec::new();
    // 扩展名白名单统一小写化（调用方传的 exts 约定为小写无点后缀，这里再兜底一次）
    let ext_set = exts.map(|v| {
        v.iter()
            .map(|s| s.to_lowercase())
            .collect::<std::collections::HashSet<_>>()
    });
    for entry in builder.build() {
        if out.len() >= MAX_TOTAL {
            break;
        }
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue, // 跳过无法读取的条目
        };
        // fd 默认只匹配文件名（而非完整路径）
        if !matcher.is_match(entry.file_name().to_string_lossy().as_ref()) {
            continue;
        }
        let path = entry.path();
        let entry_is_dir = match entry.file_type() {
            Some(ft) => ft.is_dir(),
            None => path.is_dir(),
        };
        // 类型过滤（截断前生效）：目录性要求；扩展名白名单只匹配非目录——
        // 目录没有「扩展名」，名字带点的目录（如 photo.png.dir/）也不得命中
        if let Some(d) = is_dir {
            if entry_is_dir != d {
                continue;
            }
        }
        if let Some(allowed) = &ext_set {
            if entry_is_dir
                || !ext_of(entry.file_name().to_string_lossy().as_ref())
                    .is_some_and(|e| allowed.contains(&e))
            {
                continue;
            }
        }
        // v0.59：命中项补 size/mtime（仅对过滤后的命中 stat，≤ MAX_TOTAL 次）；
        // 目录大小不递归统计（保持 0），与文件列表「目录大小无意义」一致
        let meta = entry.metadata().ok();
        let size = if entry_is_dir {
            0
        } else {
            meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        let mtime = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        // v0.59 大小 / 时间筛选（截断前生效）：大小筛选只对文件有意义；
        // 时间筛选按 mtime，未知（0）不命中。语义与前端 search-filter 同源。
        if min_size.is_some() || max_size.is_some() {
            if entry_is_dir {
                continue;
            }
            if min_size.is_some_and(|min| size < min) {
                continue;
            }
            if max_size.is_some_and(|max| size >= max) {
                continue;
            }
        }
        if after_ms.is_some() || before_ms.is_some() {
            if mtime <= 0 {
                continue;
            }
            if after_ms.is_some_and(|after| mtime < after) {
                continue;
            }
            if before_ms.is_some_and(|before| mtime >= before) {
                continue;
            }
        }

        out.push(FindEntry {
            path: path.to_string_lossy().into_owned(),
            rel_path: rel_path(path, root),
            is_dir: entry_is_dir,
            size,
            mtime,
        });
    }
    Ok(out)
}

/// 文件名扩展名：末个点之后的小写无点后缀；无点 / 点起名 / 点收尾 → None
/// （与前端 SearchPanel `extensionOf` 同语义）。fd 只匹配文件名，入参不含路径分隔符。
fn ext_of(name: &str) -> Option<String> {
    let idx = name.rfind('.')?;
    if idx == 0 || idx + 1 == name.len() {
        return None;
    }
    Some(name[idx + 1..].to_lowercase())
}

/// 计算相对展示路径；与根目录相同时返回文件名。
fn rel_path(path: &Path, root: &Path) -> String {
    match path.strip_prefix(root) {
        Ok(rel) => {
            let s = rel.to_string_lossy().replace('\\', "/");
            if s.is_empty() {
                path.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| s)
            } else {
                s
            }
        }
        Err(_) => path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_case_and_hidden() {
        let root = std::env::temp_dir().join("rfm_find_test");
        let sub = root.join("src");
        std::fs::create_dir_all(&sub).unwrap();
        // 注意：macOS 默认大小写不敏感 FS，避免创建大小写变体同名文件
        std::fs::write(root.join("CamelCase.rs"), "").unwrap();
        std::fs::write(root.join("plain.txt"), "").unwrap();
        std::fs::write(root.join(".hidden.md"), "").unwrap();
        std::fs::write(sub.join("main.rs"), "").unwrap();

        // 默认不区分大小写：camel / CAMEL 均命中 CamelCase.rs
        for pat in ["camel", "CAMEL"] {
            let hits = find_files(
                pat,
                root.to_str().unwrap(),
                false,
                None,
                false,
                false,
                None,
                None,
            )
            .unwrap();
            assert!(
                hits.iter().any(|e| e.rel_path == "CamelCase.rs"),
                "{pat} 应命中"
            );
        }

        // 区分大小写：CAMEL 不命中 CamelCase.rs，PLAIN 不命中 plain.txt，plain 命中
        let hits = find_files(
            "CAMEL",
            root.to_str().unwrap(),
            false,
            None,
            false,
            true,
            None,
            None,
        )
        .unwrap();
        assert!(!hits.iter().any(|e| e.rel_path == "CamelCase.rs"));
        let hits = find_files(
            "PLAIN",
            root.to_str().unwrap(),
            false,
            None,
            false,
            true,
            None,
            None,
        )
        .unwrap();
        assert!(!hits.iter().any(|e| e.rel_path == "plain.txt"));
        let hits = find_files(
            "plain",
            root.to_str().unwrap(),
            false,
            None,
            false,
            true,
            None,
            None,
        )
        .unwrap();
        assert!(hits.iter().any(|e| e.rel_path == "plain.txt"));

        // 正则 + 递归命中子目录；max_depth=0 只命中根目录直接子项
        let hits = find_files(
            r"^main\.rs$",
            root.to_str().unwrap(),
            false,
            None,
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(hits.iter().any(|e| e.rel_path == "src/main.rs"));
        let hits = find_files(
            "main",
            root.to_str().unwrap(),
            false,
            Some(0),
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(!hits.iter().any(|e| e.rel_path.contains("main.rs")));

        // show_hidden：默认跳过 .hidden.md，开启后命中
        let hits = find_files(
            "hidden",
            root.to_str().unwrap(),
            false,
            None,
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(
            !hits.iter().any(|e| e.rel_path == ".hidden.md"),
            "应跳过隐藏"
        );
        let hits = find_files(
            "hidden",
            root.to_str().unwrap(),
            true,
            None,
            false,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(
            hits.iter().any(|e| e.rel_path == ".hidden.md"),
            "应包含隐藏"
        );

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn find_glob_mode() {
        let root = std::env::temp_dir().join("rfm_find_glob");
        let sub = root.join("src");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(root.join("a.rs"), "").unwrap();
        std::fs::write(root.join("b.txt"), "").unwrap();
        std::fs::write(sub.join("main.rs"), "").unwrap();

        // 通配符整名匹配：*.rs 命中 a.rs 与 src/main.rs，不命中 b.txt
        let hits = find_files(
            "*.rs",
            root.to_str().unwrap(),
            false,
            None,
            true,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(hits.iter().any(|e| e.rel_path == "a.rs"));
        assert!(hits.iter().any(|e| e.rel_path == "src/main.rs"));
        assert!(!hits.iter().any(|e| e.rel_path == "b.txt"));

        // 通配符同样受大小写开关控制：*.RS 在不区分时命中 a.rs
        let hits = find_files(
            "*.RS",
            root.to_str().unwrap(),
            false,
            None,
            true,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(hits.iter().any(|e| e.rel_path == "a.rs"));
        let hits = find_files(
            "*.RS",
            root.to_str().unwrap(),
            false,
            None,
            true,
            true,
            None,
            None,
        )
        .unwrap();
        assert!(!hits.iter().any(|e| e.rel_path == "a.rs"));

        // 通配符里 * 等价 .*：main* 命中 src/main.rs
        let hits = find_files(
            "main*",
            root.to_str().unwrap(),
            false,
            None,
            true,
            false,
            None,
            None,
        )
        .unwrap();
        assert!(hits.iter().any(|e| e.rel_path == "src/main.rs"));

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn find_meta_size_mtime() {
        let root = std::env::temp_dir().join("rfm_find_meta");
        let sub = root.join("docs");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(root.join("report.txt"), b"hello v0.59").unwrap();
        std::fs::write(sub.join("empty.bin"), b"").unwrap();

        let hits = find_files(
            r".*",
            root.to_str().unwrap(),
            false,
            None,
            false,
            false,
            None,
            None,
        )
        .unwrap();

        let report = hits.iter().find(|e| e.rel_path == "report.txt").unwrap();
        assert_eq!(report.size, 11, "文件大小应为字节数");
        assert!(report.mtime > 0, "修改时间应为 Unix 毫秒");
        // 2020-01-01 之后、且不是「秒」量级（防止误用 as_secs）
        assert!(report.mtime > 1_577_836_800_000);

        // 目录：大小固定 0（不递归统计），mtime 仍来自自身元数据
        let docs = hits.iter().find(|e| e.rel_path == "docs").unwrap();
        assert!(docs.is_dir);
        assert_eq!(docs.size, 0, "目录大小不做递归统计");
        assert!(docs.mtime > 0);

        // 0 字节文件是已知大小 0，不是未知
        let empty = hits
            .iter()
            .find(|e| e.rel_path == "docs/empty.bin")
            .unwrap();
        assert_eq!(empty.size, 0);
        assert!(empty.mtime > 0);

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn find_size_time_filters() {
        let root = std::env::temp_dir().join("rfm_find_filters");
        std::fs::create_dir_all(root.join("folder")).unwrap();
        std::fs::write(root.join("empty.bin"), b"").unwrap();
        std::fs::write(root.join("small.bin"), b"12345").unwrap();
        std::fs::write(root.join("big.bin"), vec![0u8; 64]).unwrap();

        let run = |min: Option<u64>, max: Option<u64>, after: Option<i64>, before: Option<i64>| {
            find_files_filtered(
                r".*\.bin$|folder",
                root.to_str().unwrap(),
                false,
                None,
                false,
                false,
                None,
                None,
                min,
                max,
                after,
                before,
            )
            .unwrap()
            .into_iter()
            .map(|e| e.rel_path)
            .collect::<Vec<_>>()
        };

        // 大小区间：min 含 / max 不含；目录不参与大小筛选
        assert_eq!(run(Some(1), Some(6), None, None), vec!["small.bin"]);
        assert_eq!(run(Some(0), Some(1), None, None), vec!["empty.bin"]);
        assert_eq!(run(Some(6), None, None, None), vec!["big.bin"]);
        assert!(run(Some(0), Some(1000), None, None)
            .iter()
            .all(|p| p != "folder"));

        // 时间区间：after 含 / before 不含；未知 mtime（0）不命中
        assert_eq!(run(None, None, Some(1), None).len(), 4, "时间筛选保留目录");
        assert!(run(None, None, Some(i64::MAX), None).is_empty());
        assert!(run(None, None, None, Some(1)).is_empty());

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn invalid_patterns_error() {
        assert!(find_files("(unclosed", "/", false, None, false, false, None, None).is_err());
        assert!(find_files("[unclosed", "/", false, None, true, false, None, None).is_err());
    }

    #[test]
    fn find_type_filter() {
        let root = std::env::temp_dir().join("rfm_find_type");
        let sub = root.join("gallery");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(root.join("photo.png"), "").unwrap();
        std::fs::write(root.join("clip.mp4"), "").unwrap();
        std::fs::write(root.join("note.txt"), "").unwrap();
        std::fs::write(sub.join("pic.PNG"), "").unwrap();
        // 名字带点的目录：扩展名过滤必须排除（目录没有「扩展名」）
        std::fs::create_dir_all(root.join("photo.png.dir")).unwrap();

        // 文件夹：只要目录
        let hits = find_files(
            "photo",
            root.to_str().unwrap(),
            false,
            None,
            false,
            false,
            Some(true),
            None,
        )
        .unwrap();
        assert!(hits.iter().all(|e| e.is_dir), "文件夹过滤应只出目录");
        assert!(hits.iter().any(|e| e.rel_path == "photo.png.dir"));

        // 文件：只要非目录
        let hits = find_files(
            "photo",
            root.to_str().unwrap(),
            false,
            None,
            false,
            false,
            Some(false),
            None,
        )
        .unwrap();
        assert!(!hits.iter().any(|e| e.is_dir), "文件过滤应排除目录");
        assert!(hits.iter().any(|e| e.rel_path == "photo.png"));

        // 图片：扩展名白名单（大小写不敏感），mp4/txt 不命中，目录永不出
        let exts = Some(vec!["png".into(), "jpg".into()]);
        let hits = find_files(
            "p",
            root.to_str().unwrap(),
            false,
            None,
            false,
            false,
            Some(false),
            exts,
        )
        .unwrap();
        assert!(hits.iter().any(|e| e.rel_path == "photo.png"));
        assert!(
            hits.iter().any(|e| e.rel_path == "gallery/pic.PNG"),
            "大写扩展名应命中"
        );
        assert!(!hits.iter().any(|e| e.rel_path == "clip.mp4"));
        assert!(hits.iter().all(|e| !e.is_dir), "扩展名过滤不应出目录");

        std::fs::remove_dir_all(&root).ok();
    }
}
