//! Git 仓库信息（内置插件 "git"）：状态栏分支芯片 + 目录右键 Git 操作全集——
//! 查看/切换分支、日志（仓库级/文件级）、提交变更列表、unified diff、工作区状态、
//! pull/push、文件级拉取远端最新版、强制恢复 HEAD、暂存/提交。
//!
//! 全部经系统 git 可执行文件完成（`-C <dir>` 子进程捕获 stdout），不自行解析
//! `.git` 内部格式——worktree/子模块的 `.git` 是 `gitdir:` 指针文件，交给 git
//! 自身判定最可靠（`git rev-parse`/`status` 在这些形态下都给出正确结果）。
//! git 定位复用 cmdrun 的 PATH 索引式查找（含 macOS GUI 启动缺 PATH 的兜底目录）。
//!
//! 错误契约遵循「CODE|中文详情」：GIT_NOT_FOUND / GIT_ERR / GIT_DISABLED。
//! 非仓库不报错——status/branches/status_full 对非仓库分别返回 None / 空表，UI 据此隐藏入口。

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
/// 目录不是 git 仓库（git_status_dir 专用：前端 hook 捕获后归 null 隐藏状态列，
/// 与「仓库但工作区干净」的 Ok 空表语义区分——状态列显隐依赖这一区分）
pub(crate) const ERR_GIT_NOT_REPO: &str = "GIT_NOT_REPO";

/// 单次子进程等待上限：status/branch 5 秒（大仓库 status 也在秒级内），
/// checkout 60 秒（大仓库切换工作树可达数十秒）
const TIMEOUT_STATUS: Duration = Duration::from_secs(5);
const TIMEOUT_CHECKOUT: Duration = Duration::from_secs(60);
/// 分支列表返回上限（万级分支仓库截断，防菜单失控）
const MAX_BRANCHES: usize = 200;
/// 错误详情（stderr）保留尾部字节数：checkout 冲突的关键信息在末尾
const ERR_TAIL: usize = 400;
/// log/diff 子进程等待上限 15 秒（大仓库 log 毫秒~秒级，网络盘仓库留余量）
const TIMEOUT_LOG: Duration = Duration::from_secs(15);
/// 网络操作（fetch/pull/push）120 秒：慢远端留足时间，凭据交互已禁用不会挂死
const TIMEOUT_NETWORK: Duration = Duration::from_secs(120);
/// log 每页返回上限（配合 --skip 分页，前端「加载更多」）
const MAX_LOG_PAGE: u32 = 200;
/// 变更列表/工作区状态返回上限（超大提交/脏工作树截断，防 UI 失控）
const MAX_CHANGES: usize = 2000;
/// 提交信息长度上限（字符）
const MAX_COMMIT_MSG_CHARS: usize = 2000;
/// diff 文本上限（字节）：超界按换行对齐截断（与 text_diff::MAX_TEXT_BYTES 同量级）
const MAX_DIFF_BYTES: usize = 8 * 1024 * 1024;
/// 标签返回上限（按创建时间新→旧截断）
const MAX_TAGS: usize = 200;
/// 待推送提交（上游..HEAD）返回上限
const MAX_PENDING: usize = 20;
/// log 各字段的统一 pretty 格式（仓库概览的待推送列表与 log_core 同构）
const LOG_PRETTY: &str = "%H%x09%h%x09%an%x09%aI%x09%d%x09%P%x09%s";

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

/// 单条提交（log 分页数据源）
#[derive(Serialize, Clone)]
pub struct GitCommit {
    pub hash: String,
    pub short: String,
    pub author: String,
    /// 作者日期 ISO-8601 含时区（%aI）
    pub date_iso: String,
    pub subject: String,
    /// 该提交是否为当前 HEAD（%d 装饰含 HEAD）
    pub is_head: bool,
    /// 父提交 hash（%P 空格分隔）；根提交为空串——前端据此用空树对象做 diff 侧
    pub parents: String,
}

/// 单条变更（提交详情 / 与任意提交对比的文件列表）
#[derive(Serialize, Clone)]
pub struct GitChange {
    /// A/M/D/R/C/T/U 单字母（R100 等相似度后缀已剥掉）
    pub status: String,
    /// 当前路径（rename/copy 的新路径）
    pub path: String,
    /// rename/copy 的原路径
    pub old_path: Option<String>,
}

/// 工作区状态单条（提交面板数据源；已暂存/未暂存/未跟踪由前端按 XY 分组）
#[derive(Serialize, Clone)]
pub struct GitStatusEntry {
    /// index 侧状态（X 位，'?'/'!' 除外时为空格）
    pub index_status: String,
    /// 工作树侧状态（Y 位）
    pub worktree_status: String,
    pub path: String,
    /// rename/copy 的原路径
    pub old_path: Option<String>,
}

/// 提交结果（新提交 short hash，供 toast / 芯片刷新）
#[derive(Serialize, Clone)]
pub struct GitCommitResult {
    pub short: String,
}

/// 本地分支详情（Git 视图侧栏 / 切换菜单数据源；在 GitBranch 之上补上游、
/// 领先落后与顶端提交）
#[derive(Serialize, Clone)]
pub struct GitBranchInfo {
    pub name: String,
    pub current: bool,
    /// 上游分支短名（origin/main）；未设置上游为 None
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// 上游已不存在（`%(upstream:track)` = [gone]）
    pub gone: bool,
    /// 分支顶端提交短 hash / 主题（无提交时为空串）
    pub last_hash: String,
    pub last_subject: String,
}

/// 标签（指向提交的短 hash：附注标签取剥壳后的提交）
#[derive(Serialize, Clone)]
pub struct GitTagInfo {
    pub name: String,
    pub short: String,
}

/// 仓库概览（Git 视图一次拉全：简报 + 分支详情 + 标签 + 远端 + 待推送提交）
#[derive(Serialize, Clone)]
pub struct GitRepoInfo {
    pub repo_root: String,
    /// 当前分支名；游离 HEAD 时为 "HEAD"
    pub branch: String,
    pub upstream: Option<String>,
    /// 上游指向的提交短 hash（历史视图打「origin/x」标签；无上游 / 上游 gone 为 None）
    pub upstream_short: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub dirty: u32,
    /// 远端名与 URL（上游所在远端，无上游时回落 origin）
    pub remote_name: Option<String>,
    pub remote_url: Option<String>,
    /// 最近一次 fetch 的 Unix 毫秒（`.git/FETCH_HEAD` 修改时间；从未 fetch 为 None）
    pub last_fetch_ms: Option<u64>,
    pub branches: Vec<GitBranchInfo>,
    pub tags: Vec<GitTagInfo>,
    /// 待推送提交（上游..HEAD，新→旧，≤ MAX_PENDING）
    pub pending: Vec<GitCommit>,
}

/// 单文件增删行数（`-` = 二进制 / 不可统计 → None）
#[derive(Serialize, Clone)]
pub struct GitNumStat {
    /// 当前路径（rename 取新路径）
    pub path: String,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

/// 定位 git 可执行文件：复用 cmdrun 的 PATH + 兜底目录查找（Windows 含 PATHEXT）
pub fn find_git() -> Option<String> {
    crate::cmdrun::find_exec("git")
}

/// 带超时的子进程捕获（stdout 字节流版）：git 挂死（网络盘上的仓库等）时不拖死调用方。
/// 轮询 try_wait + 到点 kill；stdout/stderr 经管道在子线程收尾避免管道写满死锁。
/// stdout 收原始字节——diff/log 内容与 GBK 路径含非 UTF-8 字节，`read_to_string`
/// 会在首个非法字节处 Err 并丢弃整段输出；解码统一走 [`decode_git_output`]。
/// `no_prompt`：fetch/pull/push 等网络操作设 GIT_TERMINAL_PROMPT=0——凭据交互在
/// CREATE_NO_WINDOW 下无从输入，快速失败给出明确错误好过挂满超时。
fn run_git_bytes(
    git: &str,
    dir: &Path,
    args: &[&str],
    timeout: Duration,
    no_prompt: bool,
) -> Result<(i32, Vec<u8>, String), String> {
    let mut cmd = Command::new(git);
    cmd.arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0") // 只读命令不抢 index.lock，不干扰用户侧 git 操作
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());
    if no_prompt {
        cmd.env("GIT_TERMINAL_PROMPT", "0");
    }
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW：GUI 进程 spawn 控制台程序（git）不闪黑框——
        // 缺了它右键目录即弹控制台且抢前台，连刚弹出的右键菜单都会被挤掉焦点关闭
        // （与 extract.rs/compress.rs/shortcut.rs 同口径）
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("{ERR_GIT_ERR}|启动 git 失败: {e}"))?;

    // 管道各由独立线程读到内存：子进程写满 64KB 管道缓冲也不会阻塞
    let mut stdout_pipe = child.stdout.take().expect("stdout piped");
    let mut stderr_pipe = child.stderr.take().expect("stderr piped");
    let out_th = std::thread::spawn(move || {
        let mut buf = Vec::new();
        use std::io::Read;
        let _ = stdout_pipe.read_to_end(&mut buf);
        buf
    });
    let err_th = std::thread::spawn(move || {
        let mut buf = Vec::new();
        use std::io::Read;
        let _ = stderr_pipe.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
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

/// 流式版（v0.54）：pull/push 输出逐行实时回调（git 进度写 stderr，stdout 与
/// stderr 双线程按行读、经通道汇聚保持大致顺序），超时/退出语义与 [`run_git_bytes`]
/// 一致。行内字节按行 lossy 解码——换行符不会出现在 UTF-8 多字节序列内部，逐行
/// 解码不会撕裂多字节字符。返回合并后的完整文本（末行换行已展平为行序列）。
#[allow(clippy::too_many_arguments)]
fn run_git_streaming(
    git: &str,
    dir: &Path,
    args: &[&str],
    timeout: Duration,
    no_prompt: bool,
    on_line: &mut dyn FnMut(&[u8]),
) -> Result<Vec<u8>, String> {
    use std::io::{BufRead, BufReader};
    use std::sync::mpsc;

    let mut cmd = Command::new(git);
    cmd.arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());
    if no_prompt {
        cmd.env("GIT_TERMINAL_PROMPT", "0");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("{ERR_GIT_ERR}|启动 git 失败: {e}"))?;
    let stdout_pipe = child.stdout.take().expect("stdout piped");
    let stderr_pipe = child.stderr.take().expect("stderr piped");
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    // 双管道类型不同（ChildStdout/ChildStderr）：泛型按 Read 泵行。
    // 按原始字节行回传（read_until）——终态解码统一走 decode_git_output（GBK 名
    // 保真）；换行符 0x0A 不会出现在 UTF-8/GBK 多字节序列内部，按行切不撕裂字符。
    fn pump<R: std::io::Read>(pipe: R, tx: mpsc::Sender<Vec<u8>>) {
        let reader = BufReader::new(pipe);
        for line in reader.split(b'\n') {
            let _ = tx.send(line.unwrap_or_default());
        }
    }
    let tx_out = tx.clone();
    let out_th = std::thread::spawn(move || pump(stdout_pipe, tx_out));
    let err_th = std::thread::spawn(move || pump(stderr_pipe, tx));

    let started = Instant::now();
    let mut text: Vec<u8> = Vec::new();
    let mut done_lines = false;
    loop {
        // 20ms 轮询兼顾超时检查与行到达；退出后排水完剩余行再收尾
        match rx.recv_timeout(Duration::from_millis(20)) {
            Ok(line) => {
                on_line(&line);
                text.extend_from_slice(&line);
                text.push(b'\n');
                continue;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => done_lines = true,
        }
        if !done_lines {
            if out_th.is_finished() && err_th.is_finished() {
                // 双线程收尾后再排干通道残余
                while let Ok(line) = rx.try_recv() {
                    on_line(&line);
                    text.extend_from_slice(&line);
                    text.push(b'\n');
                }
                done_lines = true;
            }
            continue;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let _ = out_th.join();
                let _ = err_th.join();
                let code = status.code().unwrap_or(-1);
                if code != 0 {
                    // 错误正文取尾部 6 行（解码后保持原顺序）
                    let tail_text = decode_git_output(&text);
                    let mut tail_lines: Vec<&str> =
                        tail_text.lines().rev().take(6).collect::<Vec<_>>();
                    tail_lines.reverse();
                    let tail: String = tail_lines.join("\n");
                    return Err(format!(
                        "{ERR_GIT_ERR}|{}",
                        if tail.is_empty() {
                            format!("git 退出码 {code}")
                        } else {
                            tail
                        }
                    ));
                }
                return Ok(text);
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
            }
            Err(e) => return Err(format!("{ERR_GIT_ERR}|等待 git 退出失败: {e}")),
        }
    }
}

/// String 版兼容包装（status/branch/checkout 输出恒为 ASCII 安全——porcelain 默认
/// quotepath 转义非 ASCII 路径），新命令一律直接用 [`run_git_bytes`] + 解码。
fn run_git(
    git: &str,
    dir: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<(i32, String, String), String> {
    let (code, out, err) = run_git_bytes(git, dir, args, timeout, false)?;
    Ok((code, String::from_utf8_lossy(&out).into_owned(), err))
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

// ==================== v0.54 功能补全：解析与校验辅助（纯函数，可测） ====================

/// git 输出解码：严格 UTF-8 → GBK 有损回退（简中存量仓库最常见的非 UTF-8 形态；
/// Big5/日文等字节序列大多也是合法 GBK，会解成错字——与 text_diff::decode_auto 同一取舍）。
/// 不直接复用 decode_auto：porcelain -z 输出含 NUL 分隔符，其 looks_binary 探测会误判为二进制。
fn decode_git_output(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (cow, _, _) = encoding_rs::GBK.decode(bytes);
            cow.into_owned()
        }
    }
}

/// 路径参数校验：拒绝空、旗标注入（`-` 开头会被 git 当选项）、控制字符（制表符是合法
/// 文件名字符放行）与超长。
fn validate_path_arg(path: &str) -> Result<(), String> {
    if path.is_empty() || path.len() > 4096 {
        return Err(format!("{ERR_GIT_ERR}|路径不合法"));
    }
    if path.starts_with('-') || path.chars().any(|c| c.is_control() && c != '\t') {
        return Err(format!("{ERR_GIT_ERR}|路径不合法: {path}"));
    }
    Ok(())
}

/// 路径组校验（restore/stage 的多路径入口）
fn validate_path_args(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Err(format!("{ERR_GIT_ERR}|未指定路径"));
    }
    for p in paths {
        validate_path_arg(p)?;
    }
    Ok(())
}

/// 提交信息校验：trim 后非空、长度上限
fn validate_commit_message(message: &str) -> Result<String, String> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err(format!("{ERR_GIT_ERR}|提交信息不能为空"));
    }
    if msg.chars().count() > MAX_COMMIT_MSG_CHARS {
        return Err(format!(
            "{ERR_GIT_ERR}|提交信息过长（上限 {MAX_COMMIT_MSG_CHARS} 字）"
        ));
    }
    Ok(msg.to_string())
}

/// pathspec 字面量前缀：文件名中的 `* ? [` 不被当通配符（`--` 之后仍走 pathspec 匹配）。
/// Windows 盘符 `F:\...` 以 `F` 开头不触发魔法语法，加上前缀后同样安全。
fn literal_pathspec(path: &str) -> String {
    format!(":(literal){path}")
}

/// 文件 diff/历史用的 pathspec：非 Linux 平台加 icase——win/mac 文件系统大小写
/// 不敏感，磁盘文件名与 git 追踪名可能大小写分歧（readme.md vs README.md），
/// 树匹配按字节比较会整段落空（静默空 diff/空日志）；Linux 严格区分大小写不加。
fn file_pathspec(path: &str) -> String {
    if cfg!(any(windows, target_os = "macos")) {
        format!(":(icase,literal){path}")
    } else {
        literal_pathspec(path)
    }
}

/// 前端传来的文件路径是绝对路径（entry.path），而 pathspec 相对 `-C` 目录解析：
/// 绝对且以该目录为前缀时剥成相对（反斜杠归一斜杠；win/mac 前缀比较忽略大小写），
/// 不在目录下（理论不可达，前端门控）则原样返回。
/// 前缀切片走 `str::get`：非 ASCII 相对路径（`中文/x`）长度超过前缀时，按字节
/// 硬切可能落在多字节字符中间 panic。
fn relative_to_dir(dir: &str, path: &str) -> String {
    let nd = dir.replace('\\', "/");
    let nd = nd.trim_end_matches('/');
    let np = path.replace('\\', "/");
    let prefix = format!("{nd}/");
    let hit = np.len() > prefix.len()
        && np.get(..prefix.len()).is_some_and(|head| {
            if cfg!(any(windows, target_os = "macos")) {
                head.eq_ignore_ascii_case(&prefix)
            } else {
                head == prefix
            }
        });
    if hit {
        np[prefix.len()..].to_string()
    } else {
        np
    }
}

/// 剥离浏览目录相对仓库根的 prefix（`rev-parse --show-prefix` 输出，结尾带 `/`）。
/// 不在该目录树下返回 None。win/mac 大小写不敏感文件系统上目录拼写可能与追踪名
/// 分歧（testconfigs vs TestConfigs），按平台放宽到 ASCII 大小写比较。
fn strip_prefix_icase(path: &str, prefix: &str) -> Option<String> {
    let head = path.get(..prefix.len())?;
    let hit = if cfg!(any(windows, target_os = "macos")) {
        head.eq_ignore_ascii_case(prefix)
    } else {
        head == prefix
    };
    hit.then(|| path[prefix.len()..].to_string())
}

/// 仓库工作树根（`rev-parse --show-toplevel`）；非仓库返回 None。
/// 路径类操作（stage/restore/diff/log）统一以仓库根为 `-C` 目录执行：porcelain /
/// diff-tree 输出的路径恒相对仓库根，而 pathspec 相对 `-C` 目录解析——在仓库
/// 子目录里把根相对路径直接透传，会拼出重复目录层
/// （`TestConfigs/AW/B/TestConfigs/AW/B/...`，git add 报 "pathspec did not match"）。
fn repo_root_of(git: &str, dir: &Path) -> Result<Option<String>, String> {
    let (code, out, err) = run_git(git, dir, &["rev-parse", "--show-toplevel"], TIMEOUT_STATUS)?;
    if code != 0 {
        if err.contains("not a git repository") {
            return Ok(None);
        }
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let root = out.trim().to_string();
    Ok(if root.is_empty() { None } else { Some(root) })
}

/// 磁盘名 → git 追踪名的大小写纠正：`ls-files -- :(icase,literal)rel` 返回追踪拼写。
/// 用于 log --follow（--follow 不支持 icase 魔法）空结果时的重试。
fn tracked_name_icase(git: &str, dir: &Path, rel: &str) -> Option<String> {
    let ps = format!(":(icase,literal){rel}");
    let (code, out, _err) = run_git_bytes(
        git,
        dir,
        &["ls-files", "-z", "--", &ps],
        TIMEOUT_STATUS,
        false,
    )
    .ok()?;
    if code != 0 {
        return None;
    }
    decode_git_output(&out)
        .split('\0')
        .next()
        .filter(|s| !s.is_empty())
        .map(String::from)
}

/// 解析 log 单行：`%H\t%h\t%an\t%aI\t%d\t%P\t%s`（splitn(7)）。%P 必须排在 %s 前——
/// subject 可含制表符，放末段靠 splitn 吞剩余才不串列。%d 形如
/// " (HEAD -> main, origin/main)" / " (main)" / ""（无装饰，实测带前导空格）；
/// %P 为空格分隔的父 hash，根提交为空串。
fn parse_log_line(line: &str) -> Option<GitCommit> {
    let mut it = line.splitn(7, '\t');
    let hash = it.next()?.to_string();
    let short = it.next()?.to_string();
    let author = it.next()?.to_string();
    let date_iso = it.next()?.to_string();
    let deco = it.next().unwrap_or("");
    let parents = it.next().unwrap_or_default().trim().to_string();
    let subject = it.next().unwrap_or_default().to_string();
    if hash.is_empty() || short.is_empty() {
        return None;
    }
    // HEAD 判定：装饰列表里恰有 "HEAD" 或 "HEAD -> xxx"（不含 origin/HEAD 等远程指针）
    let is_head = deco.split(',').any(|r| {
        let r = r
            .trim()
            .trim_start_matches('(')
            .trim_end_matches(')')
            .trim();
        r == "HEAD" || r.starts_with("HEAD ->")
    });
    Some(GitCommit {
        hash,
        short,
        author,
        date_iso,
        subject,
        is_head,
        parents,
    })
}

/// 解析 `diff --name-status -z` / `diff-tree --name-status -z` 的 NUL 流。
/// 分组为 [状态码, 路径] 或 [状态码, 旧路径, 新路径]（R/C 二路径且**旧在前**——实测
/// `R100\0a.txt\0x y.txt`；注意 status 的 porcelain -z 是新在前，两处顺序相反）。
/// 状态码取字母前缀（R100 → R）；尾部残缺组丢弃；状态码不合法即停（防把路径当状态码）。
fn changes_from_z(out: &str) -> Vec<GitChange> {
    let mut toks = out.split('\0').filter(|t| !t.is_empty());
    let mut v = Vec::new();
    while let Some(code) = toks.next() {
        let letter: String = code
            .chars()
            .take_while(|c| c.is_ascii_alphabetic())
            .collect();
        if !matches!(letter.as_str(), "A" | "M" | "D" | "R" | "C" | "T" | "U") {
            break;
        }
        let Some(old) = toks.next() else { break };
        let renamed = matches!(letter.as_str(), "R" | "C");
        // R/C 需要两个路径，缺新路径（尾部截断）整组丢弃
        let new = if renamed {
            match toks.next() {
                Some(n) => Some(n),
                None => break,
            }
        } else {
            None
        };
        v.push(GitChange {
            status: letter,
            path: new.unwrap_or(old).to_string(),
            old_path: renamed.then(|| old.to_string()),
        });
        if v.len() >= MAX_CHANGES {
            break;
        }
    }
    v
}

/// 解析 `status --porcelain=v1 -z --find-renames`：条目为 `XY path`（XY 两字符状态 +
/// 空格），X=index、Y=worktree，`??` 为未跟踪；X 或 Y 是 R/C 时**下一 token 为原路径**
/// （实测 `R  新名\0旧名\0`——与 diff -z 顺序相反）。尾部残缺条目丢弃。
fn status_entries_from_z(out: &str) -> Vec<GitStatusEntry> {
    let mut toks = out.split('\0').filter(|t| !t.is_empty());
    let mut v = Vec::new();
    while let Some(head) = toks.next() {
        let b = head.as_bytes();
        if b.len() < 4 || b[2] != b' ' {
            break;
        }
        let (x, y) = (
            String::from_utf8_lossy(&b[..1]).into_owned(),
            String::from_utf8_lossy(&b[1..2]).into_owned(),
        );
        let path = head[3..].to_string(); // XY 均为 ASCII，字节 3 是字符边界
        let old_path = if x == "R" || x == "C" || y == "R" || y == "C" {
            toks.next().map(|s| s.to_string())
        } else {
            None
        };
        v.push(GitStatusEntry {
            index_status: x,
            worktree_status: y,
            path,
            old_path,
        });
        if v.len() >= MAX_CHANGES {
            break;
        }
    }
    v
}

// ==================== Git 视图（v0.66）解析与校验辅助（纯函数，可测） ====================

/// 解析 `%(upstream:track)`："" / "[ahead 1]" / "[behind 2]" / "[ahead 1, behind 2]" /
/// "[gone]" → (领先, 落后, 上游已不存在)
fn parse_upstream_track(track: &str) -> (u32, u32, bool) {
    let t = track.trim();
    if t == "[gone]" {
        return (0, 0, true);
    }
    let inner = t.trim_start_matches('[').trim_end_matches(']');
    let (mut ahead, mut behind) = (0, 0);
    for part in inner.split(',') {
        let part = part.trim();
        if let Some(n) = part.strip_prefix("ahead ") {
            ahead = n.trim().parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            behind = n.trim().parse().unwrap_or(0);
        }
    }
    (ahead, behind, false)
}

/// 解析 `for-each-ref refs/heads` 单行：
/// `HEAD\t短名\t上游短名\ttrack\t短hash\t主题`（splitn(6)——主题可含制表符，靠末段吞剩余）
fn parse_branch_info_line(line: &str) -> Option<GitBranchInfo> {
    let mut it = line.splitn(6, '\t');
    let head = it.next()?;
    let name = it.next()?;
    let upstream = it.next().unwrap_or("");
    let track = it.next().unwrap_or("");
    let last_hash = it.next().unwrap_or("");
    let last_subject = it.next().unwrap_or("");
    if name.is_empty() {
        return None;
    }
    let (ahead, behind, gone) = parse_upstream_track(track);
    Some(GitBranchInfo {
        name: name.to_string(),
        current: head == "*",
        upstream: (!upstream.is_empty()).then(|| upstream.to_string()),
        ahead,
        behind,
        gone,
        last_hash: last_hash.to_string(),
        last_subject: last_subject.to_string(),
    })
}

/// 解析标签行：`短名\t指向提交短hash`
fn parse_tag_line(line: &str) -> Option<GitTagInfo> {
    let (name, short) = line.split_once('\t')?;
    if name.is_empty() || short.is_empty() {
        return None;
    }
    Some(GitTagInfo {
        name: name.to_string(),
        short: short.to_string(),
    })
}

/// 解析 `--numstat -z` 的 NUL 流：`增\t删\tpath`；rename/copy 的 path 段为空，
/// 其后紧跟两个 token（旧路径、新路径）。`-`（二进制）→ None。尾部残缺组丢弃。
fn numstat_from_z(out: &str) -> Vec<GitNumStat> {
    let mut toks = out.split('\0');
    let mut v: Vec<GitNumStat> = Vec::new();
    let count = |s: &str| (s != "-").then(|| s.parse().unwrap_or(0));
    while let Some(head) = toks.next() {
        if head.is_empty() {
            break;
        }
        let mut f = head.splitn(3, '\t');
        let (Some(a), Some(d), Some(path)) = (f.next(), f.next(), f.next()) else {
            break;
        };
        let (additions, deletions) = (count(a), count(d));
        // 空路径段 = rename/copy：取下一、再下一 token（旧、新）
        let path = if path.is_empty() {
            match (toks.next(), toks.next()) {
                (Some(_old), Some(new)) => new,
                _ => break,
            }
        } else {
            path
        };
        v.push(GitNumStat {
            path: path.to_string(),
            additions,
            deletions,
        });
        if v.len() >= MAX_CHANGES {
            break;
        }
    }
    v
}

/// 新建分支名校验（git check-ref-format 的常用子集；前端 BranchDialog 同步一份做
/// 即时提示）：拒绝空 / 超长、控制字符与空格、git 禁用字符、`..`、`@{`、连续斜杠、
/// 以 `/` `.` `-` 开头、以 `/` `.` 结尾、`.lock` 结尾。
fn validate_new_branch_name(name: &str) -> Result<String, String> {
    let n = name.trim();
    let bad = || format!("{ERR_GIT_ERR}|分支名不合法");
    if n.is_empty() || n.len() > 200 {
        return Err(bad());
    }
    if n.starts_with('-') || n.starts_with('/') || n.starts_with('.') || n.ends_with('/') || n.ends_with('.')
    {
        return Err(bad());
    }
    if n.ends_with(".lock") || n.contains("..") || n.contains("@{") || n.contains("//") {
        return Err(bad());
    }
    if n.chars()
        .any(|c| c.is_control() || c == ' ' || matches!(c, '~' | '^' | ':' | '?' | '*' | '[' | '\\'))
    {
        return Err(bad());
    }
    Ok(n.to_string())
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
    let Some(repo_root) = repo_root_of(&git, dir)? else {
        return Ok(None);
    };
    let (code, out, err) = run_git(
        &git,
        dir,
        &["status", "--porcelain=v1", "-b"],
        TIMEOUT_STATUS,
    )?;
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

// ==================== v0.54 功能补全核心（GUI 命令与 web 桥共用） ====================

/// 提交历史（--skip/--max-count 分页，每页 ≤ MAX_LOG_PAGE）。
/// `file = Some` 时仅列触及该文件的提交（--follow 跨重命名追踪）。
/// 空仓库（首次提交前）返回空表——git 对 `log` 报 "does not have any commits yet"。
pub fn log_core(
    enabled: bool,
    dir: &str,
    file: Option<&str>,
    skip: u32,
    limit: u32,
) -> Result<Vec<GitCommit>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    if let Some(f) = file {
        validate_path_arg(f)?;
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    // 文件模式：路径统一锚到仓库根——porcelain/diff-tree 输出的路径本就相对仓库根，
    // 绝对路径（entry.path）也剥成根相对；仓库级 log 无 pathspec，锚到浏览目录即可。
    let root = match file {
        Some(_) => Some(
            repo_root_of(&git, Path::new(dir))?
                .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?,
        ),
        None => None,
    };
    let exec_dir = Path::new(root.as_deref().unwrap_or(dir));
    let rel_file = file.map(|f| relative_to_dir(root.as_deref().unwrap_or(dir), f));

    let run_follow = |name: &str| -> Result<Vec<GitCommit>, String> {
        let mut args: Vec<String> = vec![
            "-c".into(),
            "core.quotepath=false".into(), // 非 ASCII 路径原样输出，由 decode_git_output 兜底
            "log".into(),
            // \t 分隔：hash、短 hash、作者、ISO 日期、装饰、父 hash、主题。
            // %P 必须在 %s 之前——subject 常含制表符，靠末段 splitn 吞剩余保证不串列
            "--pretty=format:%H%x09%h%x09%an%x09%aI%x09%d%x09%P%x09%s".into(),
            format!("--skip={skip}"),
            format!("--max-count={}", limit.clamp(1, MAX_LOG_PAGE)),
            "--follow".into(),
            "--".into(),
            literal_pathspec(name),
        ];
        let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
        let (code, out, err) = run_git_bytes(&git, exec_dir, &argrefs, TIMEOUT_LOG, false)?;
        if code != 0 {
            if err.contains("does not have any commits yet") {
                return Ok(Vec::new());
            }
            return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
        }
        let text = decode_git_output(&out);
        Ok(text.lines().filter_map(parse_log_line).collect())
    };

    let mut commits = run_follow(rel_file.as_deref().unwrap_or(""))?;

    // 磁盘名与追踪名大小写分歧（readme.md vs README.md）时首次 log 落空：
    // --follow 不支持 icase 魔法 → ls-files icase 解析追踪拼写后重试一次
    if let Some(rel) = rel_file.as_deref() {
        if commits.is_empty() {
            if let Some(tracked) = tracked_name_icase(&git, exec_dir, rel) {
                if tracked != rel {
                    commits = run_follow(&tracked)?;
                }
            }
        }
    }
    Ok(commits)
}

/// 变更列表。`against_worktree = true`：该提交 ⇄ 当前工作区（含已暂存+未暂存改动，
/// 不含未跟踪文件）；false：该提交 ⇄ 其父提交（提交详情）。
/// 注：merge 提交的 diff-tree 默认无输出（git 惯例），提交详情列表为空属预期。
/// 重命名经 --find-renames 探测，超出 MAX_CHANGES 截断。
pub fn commit_changes_core(
    enabled: bool,
    dir: &str,
    commit: &str,
    against_worktree: bool,
) -> Result<Vec<GitChange>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    // 复用 ref 校验（分支名/short hash/HEAD 同构：拒绝空、旗标注入、控制字符）
    validate_branch_name(commit)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let args: Vec<&str> = if against_worktree {
        vec![
            "-c",
            "core.quotepath=false",
            "diff",
            "--name-status",
            "-z",
            "-r",
            "--find-renames",
            commit,
        ]
    } else {
        vec![
            "-c",
            "core.quotepath=false",
            "diff-tree",
            "--root",
            "-r",
            "--no-commit-id",
            "--name-status",
            "-z",
            "--find-renames",
            commit,
        ]
    };
    let (code, out, err) = run_git_bytes(&git, dir, &args, TIMEOUT_LOG, false)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(changes_from_z(&decode_git_output(&out)))
}

/// unified diff 文本（直接喂前端 parseUnifiedDiff → TextDiffDialog patchText）。
/// `to = None` ⇒ 对工作区（含已暂存+未暂存，提交面板预览传 from="HEAD" 即此形态）；
/// `file = None` ⇒ 整仓 diff（完整提交补丁由前端传 from="{short}~" to="{short}"）。
/// 输出超 MAX_DIFF_BYTES 按换行对齐截断（末个残破 hunk 由前端容错丢弃）。
pub fn file_diff_core(
    enabled: bool,
    dir: &str,
    from: &str,
    to: Option<&str>,
    file: Option<&str>,
) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    validate_branch_name(from)?;
    if let Some(t) = to {
        validate_branch_name(t)?;
    }
    if let Some(f) = file {
        validate_path_arg(f)?;
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    // 文件路径锚到仓库根：日志/提交面板的 change.path 相对仓库根，右键 entry.path 是
    // 绝对路径（剥成根相对）；整仓 diff 无 pathspec，锚到浏览目录即可。
    let root = match file {
        Some(_) => Some(
            repo_root_of(&git, Path::new(dir))?
                .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?,
        ),
        None => None,
    };
    let rel_file = file.map(|f| relative_to_dir(root.as_deref().unwrap_or(dir), f));
    let dir = Path::new(root.as_deref().unwrap_or(dir));
    let mut args: Vec<String> = vec![
        "-c".into(),
        "core.quotepath=false".into(),
        "-c".into(),
        "color.ui=false".into(), // 非 tty 本就不着色，显式关闭防配置兜底
        "diff".into(),
        "--find-renames".into(),
        from.to_string(),
    ];
    if let Some(t) = to {
        args.push(t.to_string());
    }
    if let Some(rel) = rel_file.as_deref() {
        args.push("--".into());
        args.push(file_pathspec(rel));
    }
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, out, err) = run_git_bytes(&git, dir, &argrefs, TIMEOUT_LOG, false)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let mut text = decode_git_output(&out);
    if text.len() > MAX_DIFF_BYTES {
        let cut = text
            .as_bytes()
            .iter()
            .rposition(|&b| b == b'\n')
            .map(|p| p + 1)
            .filter(|&p| p <= MAX_DIFF_BYTES)
            .unwrap_or(MAX_DIFF_BYTES);
        // 从字节位对齐回字符边界
        let mut cut = cut;
        while cut < text.len() && !text.is_char_boundary(cut) {
            cut += 1;
        }
        text.truncate(cut);
        text.push_str("\n……（diff 过大，已截断显示）\n");
    }
    Ok(text)
}

/// 工作区完整状态（提交面板数据源）。未跟踪 X='?'；已暂存 X≠空格/'?'；
/// 未暂存 Y≠空格。非仓库返回空表。ignored 文件不出现在 porcelain 输出（git 默认）。
/// 路径恒相对**仓库根**（porcelain 契约，`-C` 子目录也不改变）——提交面板的
/// 暂存/恢复/diff 一律由后端锚到仓库根执行，路径可直接回传。
pub fn status_full_core(enabled: bool, dir: &str) -> Result<Vec<GitStatusEntry>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let args = ["status", "--porcelain=v1", "-z", "--find-renames"];
    let (code, out, err) = run_git_bytes(&git, dir, &args, TIMEOUT_STATUS, false)?;
    if code != 0 {
        if err.contains("not a git repository") {
            return Ok(Vec::new());
        }
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(status_entries_from_z(&decode_git_output(&out)))
}

/// 目录级工作区状态（详情列表角标数据源）：`-C` 指到浏览中的目录并限范围到 `.`，
/// 但 porcelain 输出的路径恒相对**仓库根**——先 `rev-parse --show-prefix` 取浏览
/// 目录相对根的 prefix，再把条目的路径剥成目录相对（直接子项无 `/`，嵌套路径带
/// `子目录/` 前缀，供前端聚合到目录行）；树外条目丢弃。
/// 非仓库 Err(GIT_NOT_REPO)——hook 捕获归 null 隐藏状态列；Ok 空表 = 仓库但干净，
/// 前端状态列仍渲染（空列）。此前非仓库与干净仓库同为 Ok 空表，状态列无法区分。
pub fn status_dir_core(enabled: bool, dir: &str) -> Result<Vec<GitStatusEntry>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let (code, prefix, err) = run_git(&git, dir, &["rev-parse", "--show-prefix"], TIMEOUT_STATUS)?;
    if code != 0 {
        if err.contains("not a git repository") {
            return Err(format!("{ERR_GIT_NOT_REPO}|不是 git 仓库"));
        }
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let args = [
        "status",
        "--porcelain=v1",
        "-z",
        "--find-renames",
        "--",
        ".",
    ];
    let (code, out, err) = run_git_bytes(&git, dir, &args, TIMEOUT_STATUS, false)?;
    if code != 0 {
        if err.contains("not a git repository") {
            return Err(format!("{ERR_GIT_NOT_REPO}|不是 git 仓库"));
        }
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let mut entries = status_entries_from_z(&decode_git_output(&out));
    let prefix = prefix.trim().trim_end_matches('/');
    if !prefix.is_empty() {
        let pfx = format!("{prefix}/");
        entries.retain_mut(|e| match strip_prefix_icase(&e.path, &pfx) {
            Some(rest) => {
                e.path = rest;
                true
            }
            None => false,
        });
        for e in &mut entries {
            if let Some(op) = e.old_path.as_mut() {
                if let Some(rest) = strip_prefix_icase(op, &pfx) {
                    *op = rest;
                }
            }
        }
    }
    Ok(entries)
}

/// 仓库级拉取（`git pull --no-edit`，合并提交不开编辑器）。
/// 成功返回摘要文本（Already up to date / 快进统计）；冲突等失败返回 stderr 尾部。
pub fn pull_core(enabled: bool, dir: &str) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let args = ["pull", "--no-edit"];
    let (code, out, err) = run_git_bytes(&git, dir, &args, TIMEOUT_NETWORK, true)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    // 摘要：stdout（快进统计）+ stderr（进度/提示如 "Already up to date" 其实在 stdout，
    // FETCH_HEAD 输出在 stderr）合并取尾部
    let mut summary = decode_git_output(&out);
    summary.push_str(&err);
    Ok(err_tail(&summary))
}

/// 推送到上游。`set_upstream = true` 走 `push -u <远端> <分支>`（新分支首推建立上游关联）。
/// 真机验证不覆盖（无远端环境），命令面与 pull 同约定。
pub fn push_core(enabled: bool, dir: &str, set_upstream: bool) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let args = push_args(&git, dir, set_upstream)?;
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, out, err) = run_git_bytes(&git, dir, &argrefs, TIMEOUT_NETWORK, true)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let mut summary = decode_git_output(&out);
    summary.push_str(&err);
    Ok(err_tail(&summary))
}

/// 文件级拉取远端最新版：fetch 上游所在远端 + `checkout <上游> -- <文件>`
/// （工作区+index 一起恢复，覆盖该文件未提交修改——危险确认在前端）。
/// 无上游 / 未跟踪文件直接报错。fetch 与 checkout 分两步：先更新远程跟踪引用。
pub fn file_fetch_restore_core(enabled: bool, dir: &str, file: &str) -> Result<(), String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    validate_path_arg(file)?;
    let brief =
        status_brief_core(enabled, dir)?.ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?;
    // checkout 的 pathspec 锚到仓库根：file 可能是绝对路径（右键 entry.path），
    // 剥成根相对后与根相对路径（其它调用方）语义一致，-C 子目录也不再二次拼接前缀。
    let root = brief.repo_root.clone();
    let upstream = brief
        .upstream
        .ok_or_else(|| format!("{ERR_GIT_ERR}|当前分支没有上游分支，无法拉取远端最新版"))?;
    let remote = upstream
        .split_once('/')
        .map(|(r, _)| r)
        .unwrap_or(&upstream);
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let (code, _out, err) = run_git_bytes(&git, dir, &["fetch", remote], TIMEOUT_NETWORK, true)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let f = literal_pathspec(&relative_to_dir(&root, file));
    let (code, _out, err) = run_git(
        &git,
        Path::new(&root),
        // file 是前端传入的 UTF-8 String，checkout 的 pathspec 参数直接透传
        &["checkout", &upstream, "--", &f],
        TIMEOUT_CHECKOUT,
    )?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(())
}

/// 强制恢复 HEAD：`checkout HEAD -- <paths>`（工作区+index 一起还原，
/// 覆盖未提交修改——危险确认在前端）。paths 可为绝对路径（右键 entry.path）或
/// 仓库根相对路径（status/变更列表），统一锚到仓库根解析。
pub fn restore_head_core(enabled: bool, dir: &str, paths: &[String]) -> Result<(), String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    validate_path_args(paths)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let root = repo_root_of(&git, Path::new(dir))?
        .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?;
    let mut args: Vec<String> = vec!["checkout".into(), "HEAD".into(), "--".into()];
    args.extend(
        paths
            .iter()
            .map(|p| literal_pathspec(&relative_to_dir(&root, p))),
    );
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, _out, err) = run_git(&git, Path::new(&root), &argrefs, TIMEOUT_CHECKOUT)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(())
}

/// 暂存 / 取消暂存。取消用 `restore --staged`（git ≥ 2.23，2019 起各平台标配；
/// 新增文件取消暂存即从 index 移除，文件保留在工作区）。paths 的基准契约同
/// restore_head_core——统一锚到仓库根，杜绝子目录下根相对路径二次拼接前缀。
pub fn stage_core(enabled: bool, dir: &str, paths: &[String], unstage: bool) -> Result<(), String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    validate_path_args(paths)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let root = repo_root_of(&git, Path::new(dir))?
        .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?;
    let mut args: Vec<String> = if unstage {
        vec!["restore".into(), "--staged".into(), "--".into()]
    } else {
        vec!["add".into(), "--".into()]
    };
    args.extend(
        paths
            .iter()
            .map(|p| literal_pathspec(&relative_to_dir(&root, p))),
    );
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, _out, err) = run_git(&git, Path::new(&root), &argrefs, TIMEOUT_CHECKOUT)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(())
}

/// 提交已暂存内容（`git commit -m`），返回新提交 short hash。
/// 未暂存任何内容时 git 退出码 1 + "no changes added to commit"，按错误透传详情。
pub fn commit_core(enabled: bool, dir: &str, message: &str) -> Result<GitCommitResult, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let msg = validate_commit_message(message)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let (code, _out, err) = run_git(&git, dir, &["commit", "-m", &msg], TIMEOUT_CHECKOUT)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let (code, out, err) = run_git(&git, dir, &["rev-parse", "--short", "HEAD"], TIMEOUT_STATUS)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(GitCommitResult {
        short: out.trim().to_string(),
    })
}

// ==================== Git 视图（v0.66）核心（GUI 命令与 web 桥共用） ====================

/// 仓库概览（Git 视图数据源）：简报之上补分支详情（上游 / 领先落后 / 顶端提交）、
/// 标签、远端、最近 fetch 时间与待推送提交。非仓库返回 None。
pub fn repo_info_core(enabled: bool, dir: &str) -> Result<Option<GitRepoInfo>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let Some(brief) = status_brief_core(enabled, dir)? else {
        return Ok(None);
    };
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    // 后续命令一律锚到仓库根：worktree / 子目录下 `--git-dir` 的相对路径才落得准
    let root = Path::new(&brief.repo_root);

    let (code, out, err) = run_git_bytes(
        &git,
        root,
        &[
            "for-each-ref",
            "refs/heads",
            "--format=%(HEAD)%09%(refname:short)%09%(upstream:short)%09%(upstream:track)%09%(objectname:short)%09%(contents:subject)",
        ],
        TIMEOUT_STATUS,
        false,
    )?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let text = decode_git_output(&out);
    let mut branches: Vec<GitBranchInfo> =
        text.lines().filter_map(parse_branch_info_line).collect();
    branches.truncate(MAX_BRANCHES);

    // 上游顶端短 hash（无上游 / [gone] / 游离 HEAD → None；--verify 让未知引用报错而非回显）
    let upstream_short = match brief.upstream.as_deref() {
        Some(u) => run_git(
            &git,
            root,
            &["rev-parse", "--short", "--verify", &format!("{u}^{{commit}}")],
            TIMEOUT_STATUS,
        )
        .ok()
        .filter(|(c, _, _)| *c == 0)
        .map(|(_, o, _)| o.trim().to_string())
        .filter(|s| !s.is_empty()),
        None => None,
    };

    let (code, out, _err) = run_git_bytes(
        &git,
        root,
        &[
            "for-each-ref",
            "refs/tags",
            "--sort=-creatordate",
            "--format=%(refname:short)%09%(if)%(*objectname)%(then)%(*objectname:short)%(else)%(objectname:short)%(end)",
        ],
        TIMEOUT_LOG,
        false,
    )?;
    // 无标签输出为空；旧版 git 不支持 if/then 展开会整体失败——都按空表处理
    let tags: Vec<GitTagInfo> = if code == 0 {
        decode_git_output(&out)
            .lines()
            .filter_map(parse_tag_line)
            .take(MAX_TAGS)
            .collect()
    } else {
        Vec::new()
    };

    // 远端：上游所在远端（origin/main → origin），无上游回落 origin；无此远端 → URL 为 None
    let remote_name = brief
        .upstream
        .as_deref()
        .and_then(|u| u.split_once('/'))
        .map(|(r, _)| r.to_string())
        .or_else(|| Some("origin".to_string()));
    let remote_url = remote_name
        .as_deref()
        .and_then(|r| run_git(&git, root, &["remote", "get-url", r], TIMEOUT_STATUS).ok())
        .filter(|(c, _, _)| *c == 0)
        .map(|(_, o, _)| o.trim().to_string())
        .filter(|s| !s.is_empty());

    // 最近 fetch：FETCH_HEAD 的修改时间（`--git-dir` 可能是相对 cwd 的路径）
    let last_fetch_ms = run_git(&git, root, &["rev-parse", "--git-dir"], TIMEOUT_STATUS)
        .ok()
        .filter(|(c, _, _)| *c == 0)
        .and_then(|(_, o, _)| {
            let gd = o.trim();
            let git_dir = if Path::new(gd).is_absolute() {
                std::path::PathBuf::from(gd)
            } else {
                root.join(gd)
            };
            let meta = std::fs::metadata(git_dir.join("FETCH_HEAD")).ok()?;
            let ms = meta
                .modified()
                .ok()?
                .duration_since(std::time::UNIX_EPOCH)
                .ok()?;
            Some(ms.as_millis() as u64)
        });

    // 待推送提交：上游..HEAD（有上游且领先时才查）
    let pending = match (brief.upstream.as_deref(), brief.ahead) {
        (Some(u), n) if n > 0 && upstream_short.is_some() => {
            let args = [
                "-c",
                "core.quotepath=false",
                "log",
                &format!("--pretty=format:{LOG_PRETTY}"),
                &format!("--max-count={MAX_PENDING}"),
                &format!("{u}..HEAD"),
            ];
            let (code, out, _err) = run_git_bytes(&git, root, &args, TIMEOUT_LOG, false)?;
            if code == 0 {
                decode_git_output(&out)
                    .lines()
                    .filter_map(parse_log_line)
                    .collect()
            } else {
                Vec::new()
            }
        }
        _ => Vec::new(),
    };

    Ok(Some(GitRepoInfo {
        repo_root: brief.repo_root,
        branch: brief.branch,
        upstream: brief.upstream,
        upstream_short,
        ahead: brief.ahead,
        behind: brief.behind,
        dirty: brief.dirty,
        remote_name,
        remote_url,
        last_fetch_ms,
        branches,
        tags,
        pending,
    }))
}

/// `git fetch` 参数：上游所在远端已知时点名 fetch 该远端，否则裸 `git fetch`
/// （无远端时 git 报 "No remote repository specified"，原样透出）。
fn fetch_args(git: &str, dir: &Path) -> Result<Vec<String>, String> {
    let (code, out, _) = run_git(git, dir, &["rev-parse", "--abbrev-ref", "HEAD"], TIMEOUT_STATUS)?;
    let branch = out.trim();
    if code != 0 || branch.is_empty() || branch == "HEAD" {
        return Ok(vec!["fetch".into()]);
    }
    let (code, out, _) = run_git(
        git,
        dir,
        &["config", "--get", &format!("branch.{branch}.remote")],
        TIMEOUT_STATUS,
    )?;
    let remote = out.trim();
    Ok(if code == 0 && !remote.is_empty() {
        vec!["fetch".into(), remote.to_string()]
    } else {
        vec!["fetch".into()]
    })
}

/// `git fetch`（只获取远端更新，不合并）。成功返回输出尾部摘要。
pub fn fetch_core(enabled: bool, dir: &str) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let dir = Path::new(dir);
    let args = fetch_args(&git, dir)?;
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, out, err) = run_git_bytes(&git, dir, &argrefs, TIMEOUT_NETWORK, true)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let mut summary = decode_git_output(&out);
    summary.push_str(&err);
    Ok(err_tail(&summary))
}

/// `git push` 参数：普通推送 `push`；首推建上游 `push -u <远端> <分支>`（远端取
/// 分支配置的上游远端，未配置回落 origin；游离 HEAD 无分支名可推 → 报错）。
fn push_args(git: &str, dir: &Path, set_upstream: bool) -> Result<Vec<String>, String> {
    if !set_upstream {
        return Ok(vec!["push".into()]);
    }
    let (code, out, err) = run_git(git, dir, &["rev-parse", "--abbrev-ref", "HEAD"], TIMEOUT_STATUS)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let branch = out.trim();
    if branch.is_empty() || branch == "HEAD" {
        return Err(format!("{ERR_GIT_ERR}|游离 HEAD 不能推送，请先切换到分支"));
    }
    validate_branch_name(branch)?;
    let (code, out, _) = run_git(
        git,
        dir,
        &["config", "--get", &format!("branch.{branch}.remote")],
        TIMEOUT_STATUS,
    )?;
    let remote = out.trim();
    let remote = if code == 0 && !remote.is_empty() {
        remote.to_string()
    } else {
        "origin".to_string()
    };
    Ok(vec!["push".into(), "-u".into(), remote, branch.to_string()])
}

/// 新建分支并切换（`checkout -b`，git 全版本可用；未提交改动留在工作区）。
/// 同名分支已存在时提前报错，省掉一次注定失败的工作树操作。
pub fn create_branch_core(enabled: bool, dir: &str, name: &str) -> Result<(), String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let name = validate_new_branch_name(name)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let root = repo_root_of(&git, Path::new(dir))?
        .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?;
    let root = Path::new(&root);
    let (code, _out, _err) = run_git(
        &git,
        root,
        &["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")],
        TIMEOUT_STATUS,
    )?;
    // --quiet：存在 0、不存在 1、其它错误 ≥128
    if code == 0 {
        return Err(format!("{ERR_GIT_ERR}|分支「{name}」已存在"));
    }
    let (code, _out, err) = run_git(&git, root, &["checkout", "-b", &name], TIMEOUT_CHECKOUT)?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(())
}

/// 单文件增删行数（Git 视图列表的 +N/−N）。`commit = None`：工作区（含已暂存）⇄ HEAD
/// ——尚无提交的新仓库 HEAD 不存在，退回工作区⇄暂存区；`commit = Some(c)`：
/// against_worktree 时 c ⇄ 工作区，否则该提交 ⇄ 父提交（diff-tree，merge 提交无输出）。
/// 未跟踪文件不在 diff 里（无行数）；二进制为 None。
pub fn numstat_core(
    enabled: bool,
    dir: &str,
    commit: Option<&str>,
    against_worktree: bool,
) -> Result<Vec<GitNumStat>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    if let Some(c) = commit {
        validate_branch_name(c)?;
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    // 路径输出恒相对仓库根，统一锚到根执行（与 status_full / commit_changes 同口径）
    let root = repo_root_of(&git, Path::new(dir))?
        .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?;
    let dir = Path::new(&root);
    let run = |args: &[&str]| -> Result<(i32, String, String), String> {
        let (code, out, err) = run_git_bytes(&git, dir, args, TIMEOUT_LOG, false)?;
        Ok((code, decode_git_output(&out), err))
    };
    match commit {
        None => {
            let (code, text, err) = run(&[
                "-c", "core.quotepath=false", "diff", "--numstat", "-z", "--find-renames", "HEAD",
            ])?;
            if code == 0 {
                return Ok(numstat_from_z(&text));
            }
            let (code, text, _) = run(&[
                "-c", "core.quotepath=false", "diff", "--numstat", "-z", "--find-renames",
            ])?;
            if code != 0 {
                return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
            }
            Ok(numstat_from_z(&text))
        }
        Some(c) => {
            let (code, text, err) = if against_worktree {
                run(&[
                    "-c", "core.quotepath=false", "diff", "--numstat", "-z", "-r", "--find-renames", c,
                ])?
            } else {
                run(&[
                    "-c", "core.quotepath=false", "diff-tree", "--root", "-r", "--no-commit-id",
                    "--numstat", "-z", "--find-renames", c,
                ])?
            };
            if code != 0 {
                return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
            }
            Ok(numstat_from_z(&text))
        }
    }
}

/// 未跟踪文件的新增内容 diff：git 对未跟踪文件不产生 diff，这里用
/// `git diff --no-index -- /dev/null <文件>` 显示成整文件新增（退出码 1 = 有差异属正常，
/// ≥2 才是真失败）。文件不是未跟踪（已跟踪 / 被忽略 / 不存在）返回 None。
pub fn untracked_diff_core(enabled: bool, dir: &str, file: &str) -> Result<Option<String>, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    validate_path_arg(file)?;
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let root = repo_root_of(&git, Path::new(dir))?
        .ok_or_else(|| format!("{ERR_GIT_ERR}|不是 Git 仓库"))?;
    let root = Path::new(&root);
    let rel = relative_to_dir(&root.to_string_lossy(), file);
    let ps = literal_pathspec(&rel);
    let (code, out, err) = run_git_bytes(
        &git,
        root,
        &["status", "--porcelain=v1", "-z", "--", &ps],
        TIMEOUT_STATUS,
        false,
    )?;
    if code != 0 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    let untracked = status_entries_from_z(&decode_git_output(&out))
        .iter()
        .any(|e| e.path == rel && e.index_status == "?");
    if !untracked {
        return Ok(None);
    }
    let (code, out, err) = run_git_bytes(
        &git,
        root,
        &[
            "-c",
            "core.quotepath=false",
            "-c",
            "color.ui=false",
            "diff",
            "--no-index",
            "--",
            "/dev/null",
            &rel,
        ],
        TIMEOUT_LOG,
        false,
    )?;
    if code >= 2 {
        return Err(format!("{ERR_GIT_ERR}|{}", err_tail(&err)));
    }
    Ok(Some(decode_git_output(&out)))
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

// ---- v0.54 功能补全：日志 / 差异 / 状态（读） ----

/// 提交历史（分页；file 模式仅该文件的提交）
#[tauri::command]
pub async fn git_log(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    file: Option<String>,
    skip: u32,
    limit: u32,
) -> Result<Vec<GitCommit>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || {
        log_core(enabled, &dir, file.as_deref(), skip, limit)
    })
    .await
    .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 变更列表（against_worktree：提交⇄工作区 / 提交⇄父提交）
#[tauri::command]
pub async fn git_commit_changes(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    commit: String,
    against_worktree: bool,
) -> Result<Vec<GitChange>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || {
        commit_changes_core(enabled, &dir, &commit, against_worktree)
    })
    .await
    .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// unified diff 文本（to/file 均可缺省）
#[tauri::command]
pub async fn git_file_diff(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    from: String,
    to: Option<String>,
    file: Option<String>,
) -> Result<String, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || {
        file_diff_core(enabled, &dir, &from, to.as_deref(), file.as_deref())
    })
    .await
    .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 工作区完整状态（提交面板数据源）
#[tauri::command]
pub async fn git_status_full(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
) -> Result<Vec<GitStatusEntry>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || status_full_core(enabled, &dir))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 目录级工作区状态（详情列表角标数据源；路径相对所浏览目录）
#[tauri::command]
pub async fn git_status_dir(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
) -> Result<Vec<GitStatusEntry>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || status_dir_core(enabled, &dir))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

// ---- 写操作（前端确认在后端之前；web read-only 由桥拦） ----

/// v0.54 Git 输出流帧：逐行实时推前端（任务面板/输出窗口按 id 配对）
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOutputLine {
    pub id: String,
    pub line: String,
}

/// 拉取上游（v0.54 流式版）：输出逐行经 `git-output` 事件实时推前端（id 配对
/// 任务面板行），命令返回值仍为合并后的完整文本（窗口终态以此为准）。web 桥
/// 仍走 [`pull_core`]（无流式，窗口在完成时一次性填充）。
#[tauri::command]
pub async fn git_pull(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    id: String,
) -> Result<String, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    let sink = crate::events::EventSink::from(&app);
    tauri::async_runtime::spawn_blocking(move || pull_streaming_core(enabled, &dir, &id, &sink))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

fn pull_streaming_core(
    enabled: bool,
    dir: &str,
    id: &str,
    sink: &crate::events::EventSink,
) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let d = Path::new(dir);
    let args = ["pull", "--no-edit"];
    // v0.54.1 立即回显命令行：git 在网络连接阶段（SSH/TCP 握手）不产生任何输出，
    // 没有这条窗口会一直停在占位文案，用户无法区分「已启动」与「远端无响应」
    sink.emit(
        "git-output",
        &GitOutputLine {
            id: id.to_string(),
            line: "$ git pull --no-edit".to_string(),
        },
    );
    let text = run_git_streaming(
        &git,
        d,
        &args,
        TIMEOUT_NETWORK,
        true,
        &mut |line: &[u8]| {
            sink.emit(
                "git-output",
                &GitOutputLine {
                    id: id.to_string(),
                    line: String::from_utf8_lossy(line).into_owned(),
                },
            );
        },
    )?;
    // 原始字节在流式 runner 内已合并；进度多在 stderr（run_git_bytes 同约定）
    Ok(err_tail(&decode_git_output(&text)))
}

/// 推送到上游（v0.54 流式版，同 pull）。`set_upstream = Some(true)` 走
/// `push -u <远端> <分支>`（Git 视图新分支首推，见 [`push_args`]）。
#[tauri::command]
pub async fn git_push(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    id: String,
    set_upstream: Option<bool>,
) -> Result<String, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    let sink = crate::events::EventSink::from(&app);
    let set_upstream = set_upstream.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        push_streaming_core(enabled, &dir, &id, &sink, set_upstream)
    })
    .await
    .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

fn push_streaming_core(
    enabled: bool,
    dir: &str,
    id: &str,
    sink: &crate::events::EventSink,
    set_upstream: bool,
) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let d = Path::new(dir);
    let args = push_args(&git, d, set_upstream)?;
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let echo = format!("$ {}", argrefs.join(" "));
    net_streaming(&git, d, id, sink, &echo, &argrefs)
}

/// 文件级拉取远端最新版（fetch + checkout 上游）
#[tauri::command]
pub async fn git_file_fetch_restore(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    file: String,
) -> Result<(), String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || file_fetch_restore_core(enabled, &dir, &file))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 强制恢复 HEAD（工作区+index 还原）
#[tauri::command]
pub async fn git_restore_head(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || restore_head_core(enabled, &dir, &paths))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 暂存 / 取消暂存
#[tauri::command]
pub async fn git_stage(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    paths: Vec<String>,
    unstage: bool,
) -> Result<(), String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || stage_core(enabled, &dir, &paths, unstage))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 提交已暂存内容，返回新提交 short hash
#[tauri::command]
pub async fn git_commit(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    message: String,
) -> Result<GitCommitResult, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || commit_core(enabled, &dir, &message))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

// ---- v0.66 Git 视图：仓库概览 / fetch / 新建分支 / 增删行数 / 未跟踪 diff（读 3 写 2） ----

/// 仓库概览（Git 视图侧栏 + 头部数据源；非仓库返回 null）
#[tauri::command]
pub async fn git_repo_info(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
) -> Result<Option<GitRepoInfo>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || repo_info_core(enabled, &dir))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// `git fetch`（v0.66 流式版，同 pull/push：输出逐行推 git-output 事件）
#[tauri::command]
pub async fn git_fetch(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    id: String,
) -> Result<String, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    let sink = crate::events::EventSink::from(&app);
    tauri::async_runtime::spawn_blocking(move || fetch_streaming_core(enabled, &dir, &id, &sink))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

fn fetch_streaming_core(
    enabled: bool,
    dir: &str,
    id: &str,
    sink: &crate::events::EventSink,
) -> Result<String, String> {
    if !enabled {
        return Err(format!("{ERR_GIT_DISABLED}|Git 集成已停用"));
    }
    let git = find_git().ok_or_else(|| format!("{ERR_GIT_NOT_FOUND}|未找到 git 可执行文件"))?;
    let d = Path::new(dir);
    let args = fetch_args(&git, d)?;
    let argrefs: Vec<&str> = args.iter().map(String::as_str).collect();
    let echo = format!("$ {}", argrefs.join(" "));
    net_streaming(&git, d, id, sink, &echo, &argrefs)
}

/// 网络类命令的流式执行（fetch / push 共用；pull 同款语义）：立即回显命令行
/// （连接阶段无输出，区分「已启动」与「远端无响应」）+ 逐行推 `git-output` 事件。
fn net_streaming(
    git: &str,
    dir: &Path,
    id: &str,
    sink: &crate::events::EventSink,
    echo: &str,
    args: &[&str],
) -> Result<String, String> {
    sink.emit(
        "git-output",
        &GitOutputLine {
            id: id.to_string(),
            line: echo.to_string(),
        },
    );
    let text = run_git_streaming(git, dir, args, TIMEOUT_NETWORK, true, &mut |line: &[u8]| {
        sink.emit(
            "git-output",
            &GitOutputLine {
                id: id.to_string(),
                line: String::from_utf8_lossy(line).into_owned(),
            },
        );
    })?;
    Ok(err_tail(&decode_git_output(&text)))
}

/// 新建分支并切换
#[tauri::command]
pub async fn git_create_branch(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    name: String,
) -> Result<(), String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || create_branch_core(enabled, &dir, &name))
        .await
        .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 单文件增删行数（commit 缺省 = 工作区⇄HEAD；againstWorktree = 该提交⇄工作区）
#[tauri::command]
pub async fn git_numstat(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    commit: Option<String>,
    against_worktree: Option<bool>,
) -> Result<Vec<GitNumStat>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || {
        numstat_core(enabled, &dir, commit.as_deref(), against_worktree.unwrap_or(false))
    })
    .await
    .map_err(|e| format!("{ERR_GIT_ERR}|{e}"))?
}

/// 未跟踪文件的新增内容 diff（非未跟踪返回 null）
#[tauri::command]
pub async fn git_untracked_diff(
    state: tauri::State<'_, crate::AppState>,
    dir: String,
    file: String,
) -> Result<Option<String>, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "git");
    tauri::async_runtime::spawn_blocking(move || untracked_diff_core(enabled, &dir, &file))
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

    // ---- v0.54 功能补全：新解析器/校验器 ----

    #[test]
    fn log_line_basic_fields() {
        let c = parse_log_line(
            "df70a78fe4\tdf70a78\t张三\t2026-12-03T23:49:27+08:00\t\taaa1111 bbb2222\t修复 bug",
        )
        .unwrap();
        assert_eq!(c.hash, "df70a78fe4");
        assert_eq!(c.short, "df70a78");
        assert_eq!(c.author, "张三");
        assert_eq!(c.date_iso, "2026-12-03T23:49:27+08:00");
        assert_eq!(c.subject, "修复 bug");
        assert!(!c.is_head);
        assert_eq!(c.parents, "aaa1111 bbb2222");
    }

    #[test]
    fn log_line_deco_head_detection() {
        let mk = |deco: &str| {
            parse_log_line(&format!(
                "h1\th1\ta\t2026-01-01T00:00:00+00:00\t{deco}\tp\ts"
            ))
            .unwrap()
            .is_head
        };
        // 实测 %d 形态：带前导空格的括号列表
        assert!(mk(" (HEAD -> main)"));
        assert!(mk(" (HEAD -> master, origin/master)"));
        assert!(mk(" (HEAD, origin/main)"));
        assert!(!mk(" (origin/main)"));
        assert!(!mk(" (origin/HEAD)"));
        assert!(!mk(" (main, feat/x)"));
        assert!(!mk(""));
    }

    #[test]
    fn log_line_subject_keeps_tabs() {
        // splitn(7)：parents 在第 6 段，subject 末段吞剩余制表符
        let c = parse_log_line("h\th\ta\td\t\tp1 p2\t主题带\t制表\t符").unwrap();
        assert_eq!(c.subject, "主题带\t制表\t符");
        assert_eq!(c.parents, "p1 p2");
    }

    #[test]
    fn log_line_root_commit_empty_parents() {
        // 根提交：%P 空段（deco 后连续两个空段），subject 照常
        let c = parse_log_line("h\th\ta\td\t\t\t初始提交").unwrap();
        assert_eq!(c.parents, "");
        assert_eq!(c.subject, "初始提交");
    }

    #[test]
    fn log_line_rejects_bad_lines() {
        assert!(parse_log_line("").is_none());
        assert!(parse_log_line("\t\ta\td\t\ts").is_none()); // 空 hash
        assert!(parse_log_line("h\t\ta\td\t\ts").is_none()); // 空 short
    }

    #[test]
    fn changes_from_z_modify_and_rename() {
        // 实测 diff --name-status -z：`M\0b.txt\0R100\0a.txt\0x y.txt\0`（R/C 旧在前）
        let v = changes_from_z("M\0b.txt\0R100\0a.txt\0x y.txt\0A\0new.txt\0");
        assert_eq!(v.len(), 3);
        assert_eq!(v[0].status, "M");
        assert_eq!(v[0].path, "b.txt");
        assert!(v[0].old_path.is_none());
        assert_eq!(v[1].status, "R");
        assert_eq!(v[1].path, "x y.txt"); // 新路径
        assert_eq!(v[1].old_path.as_deref(), Some("a.txt"));
        assert_eq!(v[2].status, "A");
    }

    #[test]
    fn changes_from_z_truncated_and_garbage() {
        // 尾部残缺组（R 后只有旧路径）丢弃
        let v = changes_from_z("M\0a.txt\0R100\0old.txt\0");
        assert_eq!(v.len(), 1);
        // 状态码不合法即停（路径开头不会误吞）
        assert!(changes_from_z("src/main.rs\0other\0").is_empty());
        assert!(changes_from_z("").is_empty());
    }

    #[test]
    fn status_entries_from_z_groups() {
        // 实测 porcelain -z：`M  b.txt\0?? untracked.txt\0`
        let v = status_entries_from_z("M  b.txt\0?? untracked.txt\0AM combo.txt\0");
        assert_eq!(v.len(), 3);
        assert_eq!(
            (v[0].index_status.as_str(), v[0].worktree_status.as_str()),
            ("M", " ")
        );
        assert_eq!(v[1].index_status, "?");
        assert_eq!(v[1].worktree_status, "?");
        assert_eq!(v[1].path, "untracked.txt");
        assert_eq!(
            (v[2].index_status.as_str(), v[2].worktree_status.as_str()),
            ("A", "M")
        );
    }

    #[test]
    fn status_entries_from_z_rename_new_first() {
        // 实测 porcelain -z 重命名：`R  新名\0旧名\0`（与 diff -z 顺序相反）
        let v = status_entries_from_z("R  x y.txt\0a.txt\0RM 新2\0旧2\0");
        assert_eq!(v[0].path, "x y.txt");
        assert_eq!(v[0].old_path.as_deref(), Some("a.txt"));
        assert_eq!(v[1].index_status, "R");
        assert_eq!(v[1].worktree_status, "M");
        assert_eq!(v[1].old_path.as_deref(), Some("旧2"));
    }

    #[test]
    fn status_entries_multibyte_path_ok() {
        // XY+空格为 ASCII，多字节路径从字节 3 起完整保留
        let v = status_entries_from_z("?? 文件 中文.txt\0");
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].path, "文件 中文.txt");
    }

    #[test]
    fn decode_git_output_utf8_and_gbk() {
        assert_eq!(decode_git_output("中文 ok".as_bytes()), "中文 ok");
        // GBK 字节流（UTF-8 下非法）→ GBK 回退解码还原
        let (gbk, _, _) = encoding_rs::GBK.encode("中文");
        assert_eq!(decode_git_output(&gbk), "中文");
        // -z 的 NUL 分隔符不被误判二进制
        assert_eq!(decode_git_output(b"M  a\0b\0"), "M  a\0b\0");
    }

    #[test]
    fn path_arg_validation() {
        assert!(validate_path_arg("").is_err());
        assert!(validate_path_arg("-rf").is_err());
        assert!(validate_path_arg("a\u{0}b").is_err());
        assert!(validate_path_arg("a\nb").is_err());
        // 制表符是合法文件名字符
        assert!(validate_path_arg("a\tb.txt").is_ok());
        assert!(validate_path_arg(r"F:\dir\文 件.txt").is_ok());
        assert!(validate_path_arg(&"x".repeat(4097)).is_err());
        assert!(validate_path_args(&[]).is_err());
        assert!(validate_path_args(&["a".into(), "b".into()]).is_ok());
    }

    #[test]
    fn commit_message_validation() {
        assert!(validate_commit_message("").is_err());
        assert!(validate_commit_message("   \n\t ").is_err());
        assert!(validate_commit_message(&"字".repeat(MAX_COMMIT_MSG_CHARS + 1)).is_err());
        assert_eq!(validate_commit_message("  初始提交\n").unwrap(), "初始提交");
    }

    #[test]
    fn literal_pathspec_prefixes() {
        assert_eq!(literal_pathspec(r"F:\a b\*.txt"), r":(literal)F:\a b\*.txt");
        assert_eq!(
            literal_pathspec("src/[weird].rs"),
            ":(literal)src/[weird].rs"
        );
    }

    // ---- 路径基准回归（子目录仓库）：porcelain/diff-tree 路径相对仓库根，
    // pathspec 相对 -C 目录解析。曾把根相对路径直接喂给 -C 子目录的 git add，
    // 拼出 `TestConfigs/AW/B/TestConfigs/AW/B/...` 的重复目录层并 fatal。 ----

    #[test]
    fn relative_to_dir_multibyte_path_does_not_panic() {
        // 前缀 3 字节落在「中」字中间：按字节硬切会 panic，须走 str::get 判定
        assert_eq!(relative_to_dir("/r", "中文/x"), "中文/x");
        // 非 ASCII 前缀照常剥离
        assert_eq!(relative_to_dir("/仓库", "/仓库/文件.txt"), "文件.txt");
        assert_eq!(relative_to_dir(r"F:\仓库", r"F:\仓库\中文.txt"), "中文.txt");
    }

    #[test]
    fn strip_prefix_icase_basic() {
        assert_eq!(
            strip_prefix_icase("TestConfigs/AW/B/x.jar", "TestConfigs/AW/B/"),
            Some("x.jar".to_string())
        );
        assert_eq!(strip_prefix_icase("Other/x", "TestConfigs/AW/B/"), None);
        // 前缀长于路径（不可能命中）
        assert_eq!(strip_prefix_icase("a", "TestConfigs/"), None);
    }

    fn git_run(base: &Path, args: &[&str]) -> (i32, String, String) {
        let git = find_git().expect("git 可执行文件");
        run_git(&git, base, args, TIMEOUT_CHECKOUT).expect("spawn git")
    }

    fn git_commit_all(base: &Path, msg: &str) {
        let (code, _o, err) = git_run(
            base,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.com",
                "-c",
                "commit.gpgsign=false",
                "add",
                "-A",
            ],
        );
        assert_eq!(code, 0, "git add 失败: {err}");
        let (code, _o, err) = git_run(
            base,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.com",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                msg,
            ],
        );
        assert_eq!(code, 0, "git commit 失败: {err}");
    }

    /// 临时仓库：根下 TestConfigs/AW/B（含 sub/deep.txt + Execute-1.0.0.jar）与
    /// Other/o.txt，全部已提交。无 git 可执行文件时返回 None（跳过用例）。
    fn setup_nested_repo(tag: &str) -> Option<std::path::PathBuf> {
        find_git()?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_nanos();
        let base =
            std::env::temp_dir().join(format!("rdir-gitinfo-{tag}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&base).ok()?;
        let (code, _o, err) = git_run(&base, &["init", "-q"]);
        assert_eq!(code, 0, "git init 失败: {err}");
        std::fs::create_dir_all(base.join("TestConfigs/AW/B/sub")).ok()?;
        std::fs::create_dir_all(base.join("Other")).ok()?;
        std::fs::write(base.join("TestConfigs/AW/B/Execute-1.0.0.jar"), "one\n").ok()?;
        std::fs::write(base.join("TestConfigs/AW/B/sub/deep.txt"), "deep\n").ok()?;
        std::fs::write(base.join("Other/o.txt"), "other\n").ok()?;
        git_commit_all(&base, "init");
        Some(base)
    }

    #[test]
    fn nested_dir_stage_uses_repo_root_paths() {
        let Some(base) = setup_nested_repo("nested-stage") else {
            return;
        };
        let nested = base.join("TestConfigs/AW/B");
        let nested_s = nested.to_str().unwrap();
        std::fs::write(nested.join("Execute-1.0.0.jar"), "two\n").unwrap();
        std::fs::write(nested.join("sub/deep.txt"), "deep2\n").unwrap();

        // porcelain 契约：路径相对仓库根（-C 子目录也不变）
        let full = status_full_core(true, nested_s).unwrap();
        let entry = full
            .iter()
            .find(|e| e.path.ends_with("/Execute-1.0.0.jar"))
            .expect("status 条目");
        assert_eq!(entry.path, "TestConfigs/AW/B/Execute-1.0.0.jar");

        // 回归：根相对路径 + -C 子目录曾拼出 TestConfigs/AW/B/TestConfigs/AW/B/...
        stage_core(true, nested_s, &[entry.path.clone()], false).expect("子目录暂存");
        let full = status_full_core(true, nested_s).unwrap();
        let entry = full
            .iter()
            .find(|e| e.path.ends_with("/Execute-1.0.0.jar"))
            .unwrap();
        assert_eq!(entry.index_status, "M");
        assert_eq!(entry.worktree_status, " ");

        // 绝对路径（右键 entry.path 形态）同样可暂存
        let abs = nested.join("sub/deep.txt").to_string_lossy().into_owned();
        stage_core(true, nested_s, &[abs], false).expect("绝对路径暂存");
        let full = status_full_core(true, nested_s).unwrap();
        let deep = full
            .iter()
            .find(|e| e.path.ends_with("sub/deep.txt"))
            .unwrap();
        assert_eq!(deep.index_status, "M");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn nested_dir_status_badges_are_dir_relative() {
        let Some(base) = setup_nested_repo("nested-badge") else {
            return;
        };
        let nested = base.join("TestConfigs/AW/B");
        let nested_s = nested.to_str().unwrap();
        std::fs::write(nested.join("sub/deep.txt"), "deep2\n").unwrap();
        std::fs::write(base.join("Other/o.txt"), "other2\n").unwrap();

        let entries = status_dir_core(true, nested_s).unwrap();
        let paths: Vec<&str> = entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"sub/deep.txt"), "paths={paths:?}");
        // 树外条目丢弃；树内路径剥掉浏览目录前缀（供 filelist 按条目名聚合角标）
        assert!(
            !paths.iter().any(|p| p.starts_with("TestConfigs/")),
            "paths={paths:?}"
        );
        assert!(
            !paths.iter().any(|p| p.starts_with("Other/")),
            "paths={paths:?}"
        );

        // 仓库根浏览时 prefix 为空，路径保持原样
        let at_root = status_dir_core(true, base.to_str().unwrap()).unwrap();
        assert!(at_root
            .iter()
            .any(|e| e.path == "TestConfigs/AW/B/sub/deep.txt"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn nested_dir_diff_and_log_accept_root_relative_paths() {
        let Some(base) = setup_nested_repo("nested-diff") else {
            return;
        };
        let nested = base.join("TestConfigs/AW/B");
        let nested_s = nested.to_str().unwrap();
        let file = nested.join("Execute-1.0.0.jar");
        std::fs::write(&file, "two changed\n").unwrap();
        let rel = "TestConfigs/AW/B/Execute-1.0.0.jar";
        let abs = file.to_string_lossy().into_owned();

        for path in [rel.to_string(), abs.clone()] {
            let text = file_diff_core(true, nested_s, "HEAD", None, Some(&path)).unwrap();
            assert!(text.contains("+two changed"), "path={path} diff={text}");
            let commits = log_core(true, nested_s, Some(&path), 0, 10).unwrap();
            assert_eq!(commits.len(), 1, "path={path}");
        }

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn nested_dir_restore_head_accepts_root_relative_and_absolute() {
        let Some(base) = setup_nested_repo("nested-restore") else {
            return;
        };
        let nested = base.join("TestConfigs/AW/B");
        let nested_s = nested.to_str().unwrap();
        let file = nested.join("Execute-1.0.0.jar");

        std::fs::write(&file, "dirty\n").unwrap();
        restore_head_core(
            true,
            nested_s,
            &["TestConfigs/AW/B/Execute-1.0.0.jar".to_string()],
        )
        .expect("根相对路径恢复");
        assert_eq!(std::fs::read_to_string(&file).unwrap().trim(), "one");

        std::fs::write(&file, "dirty2\n").unwrap();
        restore_head_core(true, nested_s, &[file.to_string_lossy().into_owned()])
            .expect("绝对路径恢复");
        assert_eq!(std::fs::read_to_string(&file).unwrap().trim(), "one");

        let _ = std::fs::remove_dir_all(&base);
    }

    // ---- v0.66 Git 视图：解析 / 校验纯函数 ----

    #[test]
    fn upstream_track_parsing() {
        assert_eq!(parse_upstream_track(""), (0, 0, false));
        assert_eq!(parse_upstream_track("[ahead 2]"), (2, 0, false));
        assert_eq!(parse_upstream_track("[behind 3]"), (0, 3, false));
        assert_eq!(parse_upstream_track("[ahead 1, behind 2]"), (1, 2, false));
        assert_eq!(parse_upstream_track("[gone]"), (0, 0, true));
    }

    #[test]
    fn branch_info_line_parsing() {
        let cur = parse_branch_info_line("*\tmain\torigin/main\t[ahead 2]\t9f89fad\tfeat: 主题\t带制表符")
            .expect("当前分支行");
        assert!(cur.current);
        assert_eq!(cur.name, "main");
        assert_eq!(cur.upstream.as_deref(), Some("origin/main"));
        assert_eq!((cur.ahead, cur.behind, cur.gone), (2, 0, false));
        assert_eq!(cur.last_hash, "9f89fad");
        // splitn(6)：主题里的制表符原样保留
        assert_eq!(cur.last_subject, "feat: 主题\t带制表符");

        let other = parse_branch_info_line("\tfeat/x\t\t\t18d7d02\tsome subject").unwrap();
        assert!(!other.current);
        assert_eq!(other.upstream, None);
        let gone = parse_branch_info_line("\tfix/y\torigin/fix/y\t[gone]\tabc1234\ts").unwrap();
        assert!(gone.gone);
        assert_eq!(gone.upstream.as_deref(), Some("origin/fix/y"));
        assert!(parse_branch_info_line("\t\t\t\t\t").is_none());
    }

    #[test]
    fn tag_line_parsing() {
        let t = parse_tag_line("v0.65.0\t49fd26c").unwrap();
        assert_eq!((t.name.as_str(), t.short.as_str()), ("v0.65.0", "49fd26c"));
        assert!(parse_tag_line("no-tab").is_none());
        assert!(parse_tag_line("\tabc").is_none());
    }

    #[test]
    fn numstat_from_z_entries() {
        // 普通 + rename（空路径段后跟旧、新）+ 二进制 + 尾部 NUL
        let out = "35\t1\ta.ts\0165\t91\t\0old/mod.rs\0new/mod.rs\0-\t-\tlogo.png\0";
        let v = numstat_from_z(out);
        assert_eq!(v.len(), 3);
        assert_eq!((v[0].path.as_str(), v[0].additions, v[0].deletions), ("a.ts", Some(35), Some(1)));
        assert_eq!((v[1].path.as_str(), v[1].additions, v[1].deletions), ("new/mod.rs", Some(165), Some(91)));
        assert_eq!((v[2].path.as_str(), v[2].additions, v[2].deletions), ("logo.png", None, None));
        // 残缺 rename 组丢弃
        assert_eq!(numstat_from_z("1\t1\t\0only-old").len(), 0);
    }

    #[test]
    fn new_branch_name_validation() {
        assert_eq!(validate_new_branch_name("  feat/git-view ").unwrap(), "feat/git-view");
        for bad in [
            "", " ", "-x", "/x", "./x", "x/", "x.", "x.lock", "a..b", "a@{b", "a//b", "a b",
            "a~b", "a^b", "a:b", "a?b", "a*b", "a[b", "a\\b", "a\nb",
        ] {
            assert!(validate_new_branch_name(bad).is_err(), "应拒绝：{bad:?}");
        }
    }

    /// Git 视图核心在真实临时仓库上的冒烟：概览 / 工作区行数 / 未跟踪 diff /
    /// 新建分支 / 提交行数 / 标签。无 git 可执行文件时跳过。
    #[test]
    fn git_view_cores_on_real_repo() {
        let Some(base) = setup_nested_repo("git-view") else {
            return;
        };
        let base_s = base.to_str().unwrap();
        let jar = base.join("TestConfigs/AW/B/Execute-1.0.0.jar");
        std::fs::write(&jar, "two\n").unwrap();
        let new_file = base.join("Other/new.txt");
        std::fs::write(&new_file, "hello\nworld\n").unwrap();

        // 概览：1 个本地分支（当前）、无上游 / 标签 / 待推送，脏 2 处
        let info = repo_info_core(true, base_s).unwrap().expect("仓库概览");
        assert_eq!(info.branches.len(), 1);
        assert!(info.branches[0].current);
        assert_eq!(info.upstream, None);
        assert!(info.pending.is_empty() && info.tags.is_empty());
        assert_eq!(info.dirty, 2);
        assert!(!info.branches[0].last_hash.is_empty());
        // rev-parse 的根路径分隔符随平台（Windows 为正斜杠），只断言指向同一目录
        assert_eq!(
            std::fs::canonicalize(&info.repo_root).unwrap(),
            std::fs::canonicalize(&base).unwrap()
        );

        // 工作区行数：已跟踪改动 one→two = +1/−1；未跟踪文件不在 diff 里
        let stats = numstat_core(true, base_s, None, false).unwrap();
        let jar_stat = stats.iter().find(|s| s.path.ends_with("Execute-1.0.0.jar")).unwrap();
        assert_eq!((jar_stat.additions, jar_stat.deletions), (Some(1), Some(1)));
        assert!(!stats.iter().any(|s| s.path == "Other/new.txt"));

        // 未跟踪 diff：整文件新增；已跟踪文件返回 None
        let diff = untracked_diff_core(true, base_s, &new_file.to_string_lossy()).unwrap().unwrap();
        assert!(diff.contains("@@ -0,0 +1,2 @@"), "未跟踪 diff：{diff}");
        assert!(diff.contains("+hello"));
        assert!(untracked_diff_core(true, base_s, &jar.to_string_lossy()).unwrap().is_none());
        assert!(untracked_diff_core(true, base_s, "Other/nope.txt").unwrap().is_none());

        // 提交行数：首个提交相对空树，新增文件均为纯增行
        let stats = numstat_core(true, base_s, Some("HEAD"), false).unwrap();
        let init_jar = stats.iter().find(|s| s.path.ends_with("Execute-1.0.0.jar")).unwrap();
        assert_eq!((init_jar.additions, init_jar.deletions), (Some(1), Some(0)));

        // 新建分支：创建并切换；重名报错；非法名报错
        create_branch_core(true, base_s, "feat/x").unwrap();
        let info = repo_info_core(true, base_s).unwrap().unwrap();
        assert_eq!(info.branch, "feat/x");
        assert_eq!(info.branches.len(), 2);
        assert!(create_branch_core(true, base_s, "feat/x").is_err());
        assert!(create_branch_core(true, base_s, "-bad").is_err());
        // 未提交改动留在工作区（切换不丢）
        assert_eq!(info.dirty, 2);

        // 标签：附注标签取剥壳后的提交短 hash。附注标签和提交一样要有提交者身份——
        // CI 的 runner 没有全局 git 身份，不带会报「Committer identity unknown」。
        let (code, _o, err) = git_run(
            &base,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.com",
                "-c",
                "tag.gpgsign=false",
                "tag",
                "-a",
                "v1",
                "-m",
                "release",
            ],
        );
        assert_eq!(code, 0, "git tag 失败: {err}");
        let info = repo_info_core(true, base_s).unwrap().unwrap();
        let tag = info.tags.iter().find(|t| t.name == "v1").expect("标签 v1");
        assert_eq!(tag.short, info.branches.iter().find(|b| b.current).unwrap().last_hash);

        let _ = std::fs::remove_dir_all(&base);
    }
}
