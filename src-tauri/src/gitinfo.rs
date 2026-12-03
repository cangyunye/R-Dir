//! Git 仓库信息（内置插件 "git"）：状态栏分支芯片 + 目录右键查看/切换分支。
//!
//! 全部经系统 git 可执行文件完成（`-C <dir>` 子进程捕获 stdout），不自行解析
//! `.git` 内部格式——worktree/子模块的 `.git` 是 `gitdir:` 指针文件，交给 git
//! 自身判定最可靠（`git rev-parse`/`status` 在这些形态下都给出正确结果）。
//! git 定位复用 cmdrun 的 PATH 索引式查找（含 macOS GUI 启动缺 PATH 的兜底目录）。
//!
//! 错误契约遵循「CODE|中文详情」：GIT_NOT_FOUND / GIT_ERR / GIT_DISABLED。
//! 非仓库不报错——status/branches 对非仓库分别返回 None / 空表，UI 据此隐藏入口。

use serde::Serialize;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// git 可执行不存在（GUI 启动环境缺 PATH 且兜底目录也没有）
pub(crate) const ERR_GIT_NOT_FOUND: &str = "GIT_NOT_FOUND";
/// git 命令失败（checkout 冲突等，详情取 stderr 尾部）
pub(crate) const ERR_GIT_ERR: &str = "GIT_ERR";
/// git 插件被停用（后端门禁；前端入口已隐藏，正常不会走到）
pub(crate) const ERR_GIT_DISABLED: &str = "GIT_DISABLED";

/// 单次子进程等待上限：status/branch 5 秒（大仓库 status 也在秒级内），
/// checkout 60 秒（大仓库切换工作树可达数十秒）
const TIMEOUT_STATUS: Duration = Duration::from_secs(5);
const TIMEOUT_CHECKOUT: Duration = Duration::from_secs(60);
/// 分支列表返回上限（万级分支仓库截断，防菜单失控）
const MAX_BRANCHES: usize = 200;
/// 错误详情（stderr）保留尾部字节数：checkout 冲突的关键信息在末尾
const ERR_TAIL: usize = 400;

#[derive(Serialize, Clone)]
pub struct GitBrief {
    /// 仓库工作树根目录（rev-parse --show-toplevel；worktree/子模块下也给出正确根）
    pub repo_root: String,
    /// 当前分支名；游离 HEAD 时为 "HEAD"
    pub branch: String,
    /// 上游分支（origin/main）；无上游/游离 HEAD 时为 None
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// 未提交/未跟踪改动条数（status --porcelain 非 header 行数）
    pub dirty: u32,
}

#[derive(Serialize, Clone)]
pub struct GitBranch {
    pub name: String,
    pub current: bool,
}

/// 定位 git 可执行文件：复用 cmdrun 的 PATH + 兜底目录查找（Windows 含 PATHEXT）
pub fn find_git() -> Option<String> {
    crate::cmdrun::find_exec("git")
}

/// 带超时的子进程捕获：git 挂死（网络盘上的仓库等）时不拖死调用方。
/// 轮询 try_wait + 到点 kill；stdout/stderr 经管道在子线程收尾避免管道写满死锁。
fn run_git(
    git: &str,
    dir: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<(i32, String, String), String> {
    let mut child = Command::new(git)
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0") // 只读命令不抢 index.lock，不干扰用户侧 git 操作
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| format!("{ERR_GIT_ERR}|启动 git 失败: {e}"))?;

    // 管道各由独立线程读到串里：子进程写满 64KB 管道缓冲也不会阻塞
    let mut stdout_pipe = child.stdout.take().expect("stdout piped");
    let mut stderr_pipe = child.stderr.take().expect("stderr piped");
    let out_th = std::thread::spawn(move || {
        let mut s = String::new();
        use std::io::Read;
        let _ = stdout_pipe.read_to_string(&mut s);
        s
    });
    let err_th = std::thread::spawn(move || {
        let mut s = String::new();
        use std::io::Read;
        let _ = stderr_pipe.read_to_string(&mut s);
        s
    });

    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let code = status.code().unwrap_or(-1);
                let out = out_th.join().unwrap_or_default();
                let err = err_th.join().unwrap_or_default();
                return Ok((code, out, err));
            }
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{ERR_GIT_ERR}|git 执行超时（{} 秒）",
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(format!("{ERR_GIT_ERR}|等待 git 退出失败: {e}")),
        }
    }
}

/// stderr 尾部作为错误详情（编码损失字符容忍）
fn err_tail(err: &str) -> String {
    let trimmed = err.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() <= ERR_TAIL {
        return trimmed.to_string();
    }
    // 从尾部切 ERR_TAIL 字节并对齐 UTF-8 边界
    let mut start = bytes.len() - ERR_TAIL;
    while start < bytes.len() && !trimmed.is_char_boundary(start) {
        start += 1;
    }
    trimmed[start..].trim().to_string()
}

/// 解析 `status --porcelain=v1 -b` 首行（`## ...`）。
/// 覆盖四种形态：
/// - `## main...origin/main [ahead 1, behind 2]`
/// - `## main...origin/main` / `## main`
/// - `## No commits yet on main`（新仓库，旧版 git 为 `## Initial commit on master`）
/// - `## HEAD (no branch)`（游离 HEAD）
fn parse_porcelain_header(line: &str) -> Option<(String, Option<String>, u32, u32)> {
    let hdr = line.strip_prefix("## ")?;
    // 游离 HEAD：git v1 输出 "HEAD (no branch)"
    if hdr.starts_with("HEAD (no branch)") {
        return Some(("HEAD".into(), None, 0, 0));
    }
    if let Some(b) = hdr.strip_prefix("No commits yet on ") {
        return Some((b.trim().into(), None, 0, 0));
    }
    if let Some(b) = hdr.strip_prefix("Initial commit on ") {
        return Some((b.trim().into(), None, 0, 0));
    }
    let (branch, upstream, ahead, behind) = match hdr.split_once("...") {
        Some((b, rest)) => {
            // 上游段可能带 " [ahead 1, behind 2]" 修饰
            let (up, modifier) = match rest.split_once(" [") {
                Some((u, m)) => (u, Some(m.trim_end_matches(']'))),
                None => (rest, None),
            };
            let (mut ahead, mut behind) = (0, 0);
            if let Some(m) = modifier {
                for part in m.split(',') {
                    let part = part.trim();
                    if let Some(n) = part.strip_prefix("ahead ") {
                        ahead = n.trim().parse().unwrap_or(0);
                    } else if let Some(n) = part.strip_prefix("behind ") {
                        behind = n.trim().parse().unwrap_or(0);
                    }
                }
            }
            (b, Some(up.to_string()), ahead, behind)
        }
        None => (hdr, None, 0, 0),
    };
    Some((branch.to_string(), upstream, ahead, behind))
}

/// 纯函数：porcelain 输出 → GitBrief（返回 None = 非 git 仓库）
fn brief_from_porcelain(repo_root: &str, out: &str) -> Option<GitBrief> {
    let mut lines = out.lines();
    let header = lines.next()?;
    if !header.starts_with("## ") {
        // 无 -b 头（不该发生）：视为非仓库输出
        return None;
    }
    let (branch, upstream, ahead, behind) = parse_porcelain_header(header)?;
    let mut dirty: u32 = 0;
    for l in lines {
        // porcelain 条目行两字符状态码起始；空行跳过（个别 git 版本尾随空行）
        if l.is_empty() {
            continue;
        }
        dirty += 1;
    }
    Some(GitBrief {
        repo_root: repo_root.to_string(),
        branch,
        upstream,
        ahead,
        behind,
        dirty,
    })
}

/// 解析 `branch --format=%(HEAD)\t%(refname:short)` 单行（tab 分隔，refname 不含控制字符）
fn parse_branch_line(line: &str) -> Option<GitBranch> {
    let (head, name) = line.split_once('\t')?;
    if name.is_empty() {
        return None;
    }
    Some(GitBranch {
        name: name.to_string(),
        current: head == "*",
    })
}

/// 纯函数：checkout 目标校验——拒绝旗标注入（`-` 开头会被 git 当选项）与控制字符
fn validate_branch_name(branch: &str) -> Result<(), String> {
    if branch.is_empty() || branch.len() > 256 {
        return Err(format!("{ERR_GIT_ERR}|分支名不合法"));
    }
    if branch.starts_with('-') || branch.chars().any(|c| c.is_control()) {
        return Err(format!("{ERR_GIT_ERR}|分支名不合法: {branch}"));
    }
    Ok(())
}

// ==================== 核心（GUI 命令与 web 桥共用） ====================
// 入参 enabled 由调用方在 spawn_blocking 外同步读取（PluginState 的锁引用
// 不能跨 'static 闭包）；false = 插件停用 → Err(GIT_DISABLED)。

/// 目录 git 状态简报；非仓库返回 None。
pub fn status_brief_core(enabled: bool, dir: &str) -> Result<Option<GitBrief>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    // rev-parse 先行：判定仓库 + 拿工作树根（worktree/子模块的 .git 是指针文件，
    // stat 探测会误判；交给 git 自身判定）。失败（128 "not a git repository"）→ None。
    let (code, root, err) = run_git(&git, dir, &["rev-parse", "--show-toplevel"], TIMEOUT_STATUS)?;
    if code != 0 {
        if err.contains("not a git repository") {
            return Ok(None);
        }
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let repo_root = root.trim().to_string();
    let (code, out, err) = run_git(&git, dir, &["status", "--porcelain=v1", "-b"], TIMEOUT_STATUS)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(brief_from_porcelain(&repo_root, &out))
}

/// 本地分支列表（不含远程跟踪分支；MVP 只做本地切换）。
/// 非仓库返回空表。超出 MAX_BRANCHES 截断。
pub fn branches_core(enabled: bool, dir: &str) -> Result<Vec<GitBranch>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let (code, out, err) = run_git(
        &git,
        dir,
        // 分隔符用制表符：git refname 禁止控制字符，\t 不会出现在分支名里
        // （不能用 \0——execve 参数不含 NUL，spawn 会报 invalid byte）
        &["branch", "--list", "--format=%(HEAD)\t%(refname:short)"],
        TIMEOUT_STATUS,
    )?;
    if code != 0 {
        if err.contains("not a git repository") {
            return Ok(Vec::new());
        }
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let mut v: Vec<GitBranch> = out.lines().filter_map(parse_branch_line).collect();
    v.truncate(MAX_BRANCHES);
    Ok(v)
}

/// 切换分支。未提交改动交由前端先确认（此处不拦——git 自身对冲突改动会安全拒绝）。
pub fn checkout_core(enabled: bool, dir: &str, branch: &str) -> Result<(), String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    validate_branch_name(branch)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let (code, _out, err) = run_git(&git, dir, &["checkout", branch], TIMEOUT_CHECKOUT)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(())
}

// ==================== Tauri 命令 ====================
// spawn_blocking：git 子进程最长 5/60 秒，绝不占用 async 运行时线程。

/// 目录 git 状态简报（状态栏分支芯片数据源）
#[tauri::command]
pub async fn git_status_brief(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
) -> Result<Option<GitBrief>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || status_brief_core(enabled, &dir))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 本地分支列表（右键「Git 分支」组数据源）
#[tauri::command]
pub async fn git_branch_list(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
) -> Result<Vec<GitBranch>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || branches_core(enabled, &dir))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 切换分支
#[tauri::command]
pub async fn git_checkout_branch(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    branch: String,
) -> Result<(), String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || checkout_core(enabled, &dir, &branch))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

// ==================== 测试 ====================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_upstream_ahead_behind() {
        let (b, up, a, bh) =
            parse_porcelain_header("## main...origin/main [ahead 1, behind 2]").unwrap();
        assert_eq!(b, "main");
        assert_eq!(up.as_deref(), Some("origin/main"));
        assert_eq!((a, bh), (1, 2));
    }

    #[test]
    fn header_upstream_only() {
        let (b, up, a, bh) = parse_porcelain_header("## feat/x...origin/feat/x").unwrap();
        assert_eq!(b, "feat/x");
        assert_eq!(up.as_deref(), Some("origin/feat/x"));
        assert_eq!((a, bh), (0, 0));
    }

    #[test]
    fn header_no_upstream() {
        let (b, up, _, _) = parse_porcelain_header("## main").unwrap();
        assert_eq!(b, "main");
        assert_eq!(up, None);
    }

    #[test]
    fn header_fresh_repo() {
        let (b, up, _, _) = parse_porcelain_header("## No commits yet on main").unwrap();
        assert_eq!(b, "main");
        assert_eq!(up, None);
        let (b, _, _, _) = parse_porcelain_header("## Initial commit on master").unwrap();
        assert_eq!(b, "master");
    }

    #[test]
    fn header_detached() {
        let (b, up, _, _) = parse_porcelain_header("## HEAD (no branch)").unwrap();
        assert_eq!(b, "HEAD");
        assert_eq!(up, None);
    }

    #[test]
    fn header_not_header() {
        assert!(parse_porcelain_header("?? foo.txt").is_none());
        assert!(parse_porcelain_header("").is_none());
    }

    #[test]
    fn brief_counts_dirty() {
        let out = "## main...origin/main [ahead 2]\n M a.txt\n?? b.txt\nD  c.txt\n";
        let brief = brief_from_porcelain("/repo", out).unwrap();
        assert_eq!(brief.branch, "main");
        assert_eq!(brief.dirty, 3);
        assert_eq!(brief.ahead, 2);
        assert_eq!(brief.behind, 0);
    }

    #[test]
    fn brief_clean_repo() {
        let brief = brief_from_porcelain("/repo", "## main\n").unwrap();
        assert_eq!(brief.dirty, 0);
    }

    #[test]
    fn brief_none_when_no_header() {
        assert!(brief_from_porcelain("/repo", "").is_none());
        assert!(brief_from_porcelain("/repo", "fatal: bad\n").is_none());
    }

    #[test]
    fn branch_line_current_and_not() {
        let cur = parse_branch_line("*\tmain").unwrap();
        assert!(cur.current);
        assert_eq!(cur.name, "main");
        let other = parse_branch_line(" \tdev").unwrap();
        assert!(!other.current);
        assert_eq!(other.name, "dev");
        assert!(parse_branch_line("badline").is_none());
        assert!(parse_branch_line("*\t").is_none());
    }

    #[test]
    fn branch_name_validation() {
        assert!(validate_branch_name("main").is_ok());
        assert!(validate_branch_name("feat/x-1").is_ok());
        assert!(validate_branch_name("").is_err());
        assert!(validate_branch_name("-rf").is_err());
        assert!(validate_branch_name("--hard").is_err());
        assert!(validate_branch_name("a\u{0}b").is_err());
    }

    #[test]
    fn err_tail_keeps_tail() {
        assert_eq!(err_tail("  boom\n"), "boom");
        let long = format!("{}{}", "x".repeat(500), "冲突详情");
        assert!(err_tail(&long).ends_with("冲突详情"));
        assert!(err_tail(&long).len() <= ERR_TAIL + 4);
    }
}
