//! SFTP 内置插件（feature = "sftp"）：路径解析、连接管理、只读浏览与文件操作。
//! 虚拟路径格式：sftp://user@host[:port]/remote/absolute/path
//! 无端口默认 22；仅 sftp://user@host 时进入默认目录（家目录）。

pub mod pool;
pub mod proto;
pub mod servers;
pub mod session;

pub use session::RELAY_WINDOW;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tokio::sync::Mutex;

use crate::fs_ops::FileEntry;
use pool::SessionPool;
use session::{AuthMethod, ServerConfig, SftpSession};

/// 解析 sftp:// 虚拟路径 → (authority, 远程绝对路径)
pub fn parse_sftp_path(path: &str) -> Result<(String, String), String> {
    let rest = path
        .strip_prefix("sftp://")
        .ok_or_else(|| format!("不是 sftp 路径：{path}"))?;
    let (authority, remote) = match rest.split_once('/') {
        Some((a, r)) => (a.to_string(), format!("/{r}")),
        None => (rest.to_string(), "/".to_string()),
    };
    if authority.is_empty() {
        return Err("sftp 路径缺少主机信息".into());
    }
    Ok((authority, remote))
}

/// 解析 authority（user@host:port）→ (user, host, port)
pub fn parse_authority(authority: &str) -> Result<(String, String, u16), String> {
    let (user, hostport) = match authority.split_once('@') {
        Some((u, hp)) => (u.to_string(), hp),
        None => return Err("sftp 路径缺少用户名（应为 sftp://user@host）".into()),
    };
    if user.is_empty() || hostport.is_empty() {
        return Err("sftp 路径格式错误：sftp://user@host".into());
    }
    let (host, port) = match hostport.rsplit_once(':') {
        Some((h, p)) => match p.parse::<u16>() {
            Ok(port) if port != 0 => (h.to_string(), port),
            _ => (hostport.to_string(), 22),
        },
        None => (hostport.to_string(), 22),
    };
    if host.is_empty() {
        return Err("sftp 主机为空".into());
    }
    Ok((user, host, port))
}

/// 会话池 key
pub fn pool_key(user: &str, host: &str, port: u16) -> String {
    format!("{user}@{host}:{port}")
}

/// sftp:// 路径 → 主机名（远程临时目录按服务器分类 `sftp/<host>/` 用）
pub fn host_of(path: &str) -> Result<String, String> {
    let (authority, _remote) = parse_sftp_path(path)?;
    parse_authority(&authority).map(|(_user, host, _port)| host)
}

/// 连接配置 → ServerConfig（供 SftpSession::connect）
pub fn to_server_config(
    user: &str,
    host: &str,
    port: u16,
    root: Option<String>,
    auth: &servers::AuthConfig,
) -> ServerConfig {
    let (auth_method, save_secret) = match auth {
        servers::AuthConfig::Password {
            password,
            save_password,
        } => (AuthMethod::Password(password.clone()), *save_password),
        servers::AuthConfig::PublicKey {
            key_path,
            passphrase,
            save_passphrase,
        } => (
            AuthMethod::PublicKey {
                key_path: key_path.clone(),
                passphrase: passphrase.clone(),
            },
            *save_passphrase,
        ),
    };
    ServerConfig {
        name: format!("{user}@{host}:{port}"),
        host: host.to_string(),
        port,
        user: user.to_string(),
        auth: auth_method,
        root,
        save_secret,
    }
}

/// 建连（不触碰会话池）：调用方在握手期间**不得持池锁**——握手可长达数十秒，
/// 持锁会把其他已连接服务器的全部操作一并卡住。「已在池中」的快路径也由调用方
/// 先行短路（侧栏重连/会话恢复会对同一台反复 connect，不得每次都重新握手）。
pub async fn connect_session(
    cfg: &ServerConfig,
    cancel: Option<session::CancelSignal>,
) -> Result<SftpSession, String> {
    SftpSession::connect_cancellable(cfg, cancel).await
}

/// 获取会话（未连接则报错）
pub async fn get_session(pool: &SessionPool, key: &str) -> Result<Arc<Mutex<SftpSession>>, String> {
    pool.get(key)
        .ok_or_else(|| "未连接到该服务器，请在地址栏输入 sftp://user@host 进行连接".to_string())
}

/// 远程条目 → 前端 FileEntry（path 为可继续导航的完整 sftp:// URL）
fn to_entry(authority: &str, name: &str, remote_dir: &str, a: &proto::SftpAttrs) -> FileEntry {
    let remote = join_remote(remote_dir, name);
    let path = format!("sftp://{authority}{remote}");
    let mtime = a.mtime.map(|s| s * 1000);
    let extension = Path::new(name)
        .extension()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    FileEntry {
        name: name.to_string(),
        path,
        is_dir: a.is_dir,
        is_symlink: a.is_symlink,
        size: a.size,
        modified: mtime,
        created: None,
        permissions: a.perm_string(),
        extension,
    }
}

/// 拼接远程路径（避免双斜杠）
pub fn join_remote(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// 列目录（路由入口）
pub async fn list_dir(pool: &SessionPool, path: &str) -> Result<Vec<FileEntry>, String> {
    let (authority, remote) = parse_sftp_path(path)?;
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let mut g = sess.lock().await;
    let entries = g.list_dir(&remote).await?;
    let mut out: Vec<FileEntry> = entries
        .into_iter()
        .map(|(name, a)| to_entry(&authority, &name, &remote, &a))
        .collect();
    // 目录优先 + 名称排序（对齐本地）
    out.sort_by(|x, y| {
        y.is_dir
            .cmp(&x.is_dir)
            .then_with(|| x.name.to_lowercase().cmp(&y.name.to_lowercase()))
    });
    Ok(out)
}

/// stat（路由入口）→ "dir" / "file" / "symlink"
pub async fn stat_path(pool: &SessionPool, path: &str) -> Result<String, String> {
    let (_authority, remote) = parse_sftp_path(path)?;
    let (user, host, port) = parse_authority(&parse_sftp_path(path)?.0)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let mut g = sess.lock().await;
    let a = g.stat(&remote).await?;
    if a.is_dir {
        Ok("dir".into())
    } else if a.is_symlink {
        Ok("symlink".into())
    } else {
        Ok("file".into())
    }
}

/// 下载远程文件到临时目录，返回本地路径（供 opener 打开）
pub async fn download(
    pool: &SessionPool,
    path: &str,
    temp_dir: &Path,
    mut cb: impl FnMut(u64, u64),
) -> Result<String, String> {
    let (authority, remote) = parse_sftp_path(path)?;
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let name = Path::new(&remote)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "download".into());
    // 临时目录：<生效临时目录>/<sanitized 文件名>；目录可能尚不存在
    //（首次打开 / 刚被清理）——先建再写，否则 File::create 报 os error 3
    let mut dest: PathBuf = temp_dir.to_path_buf();
    let safe = sanitize_name(&name);
    dest.push(safe);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建临时目录失败：{e}"))?;
    }
    let mut g = sess.lock().await;
    // 单文件打开场景无取消：字节回调恒放行
    let _bytes = g
        .download(&remote, &dest, &mut |done, total| {
            cb(done, total);
            true
        })
        .await?;
    Ok(dest.to_string_lossy().to_string())
}

// ==================== v0.23 递归传输（文件夹上传/下载） ====================

/// 递归传输计划（两阶段进度的分母：先统计再传）
#[derive(Debug, Clone, Copy, Default)]
pub struct TransferPlan {
    /// 待传文件数（目录不计）
    pub files: usize,
    /// 待传总字节
    pub bytes: u64,
}

/// 递归传输回调事件（对齐本地复制的 ops::CbEvent）
pub enum XferEvent {
    /// 开始传输一个文件（label：自顶层条目起的相对路径，展示用）
    Start(String),
    /// 当前文件字节进度
    Bytes(u64, u64),
    /// 单个文件完成
    EntryDone,
}

/// 递归传输回调：返回 false = 取消整个传输
pub type XferCb<'a> = &'a mut (dyn FnMut(XferEvent) -> bool + Send + 'a);

/// 统计本地路径（文件或目录树）的文件数与总字节（上传进度分母）。
/// 纯本地遍历、无 IO 外依赖；不可读条目跳过（仅影响分母精度，不阻塞传输）。
pub fn upload_plan(local: &str) -> Result<TransferPlan, String> {
    let root = Path::new(local);
    let meta = std::fs::metadata(root).map_err(|e| format!("读取本地失败：{e}"))?;
    let mut plan = TransferPlan::default();
    if meta.is_dir() {
        plan_local_walk(root, &mut plan);
    } else {
        plan.files = 1;
        plan.bytes = meta.len();
    }
    Ok(plan)
}

fn plan_local_walk(dir: &Path, plan: &mut TransferPlan) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        // metadata() 跟随软链：软链目录按目录递归、软链文件按文件计数
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            plan_local_walk(&e.path(), plan);
        } else if meta.is_file() {
            plan.files += 1;
            plan.bytes += meta.len();
        }
    }
}

/// 遍历远程树统计文件数与总字节（下载进度分母）。
/// cancelled 置位时中止统计（远程大目录遍历可能耗时多个 RTT）。
pub async fn download_plan(
    pool: &SessionPool,
    path: &str,
    cancelled: &std::sync::atomic::AtomicBool,
) -> Result<TransferPlan, String> {
    let (authority, remote) = parse_sftp_path(path)?;
    let (user, host, port) = parse_authority(&authority)?;
    let sess = get_session(pool, &pool_key(&user, &host, port)).await?;
    let mut g = sess.lock().await;
    let a = g.stat(&remote).await?;
    let mut plan = TransferPlan::default();
    if a.is_dir {
        plan_remote_boxed(&mut g, &remote, &mut plan, cancelled).await?;
    } else {
        plan.files = 1;
        plan.bytes = a.size;
    }
    Ok(plan)
}

fn plan_remote_boxed<'a>(
    g: &'a mut session::SftpSession,
    remote: &'a str,
    plan: &'a mut TransferPlan,
    cancelled: &'a std::sync::atomic::AtomicBool,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
    use std::sync::atomic::Ordering;
    Box::pin(async move {
        let entries = g.list_dir(remote).await?;
        for (name, attrs) in entries {
            if cancelled.load(Ordering::Relaxed) {
                return Err(crate::ERR_CANCELLED.into());
            }
            if attrs.is_dir {
                let child = join_remote(remote, &name);
                plan_remote_boxed(g, &child, plan, cancelled).await?;
            } else {
                plan.files += 1;
                plan.bytes += attrs.size;
            }
        }
        Ok(())
    })
}

/// 远程建目录；已存在且是目录则并入（mkdir 对已存在路径报错，属预期）
async fn ensure_remote_dir(g: &mut session::SftpSession, remote: &str) -> Result<(), String> {
    match g.mkdir(remote).await {
        Ok(()) => Ok(()),
        Err(e) => match g.stat(remote).await {
            Ok(a) if a.is_dir => Ok(()),
            _ => Err(e),
        },
    }
}

/// 上传本地路径（文件或目录）到远程目录下，返回远程完整 URL。
/// 目录递归：远程逐级 mkdir（已存在并入）、本地逐级遍历；空目录也会在远端创建。
/// 顶层名冲突语义由调用方决定（拖拽先经覆盖确认、粘贴沿用既有静默覆盖）。
pub async fn upload_path(
    pool: &SessionPool,
    local: &str,
    remote_dir: &str,
    name: &str,
    cb: XferCb<'_>,
) -> Result<String, String> {
    let (authority, rdir) = parse_sftp_path(remote_dir)?;
    let (user, host, port) = parse_authority(&authority)?;
    let sess = get_session(pool, &pool_key(&user, &host, port)).await?;
    let src = Path::new(local);
    let meta = std::fs::metadata(src).map_err(|e| format!("读取本地失败：{e}"))?;
    let mut g = sess.lock().await;
    let remote = join_remote(&rdir, name);
    if meta.is_dir() {
        ensure_remote_dir(&mut g, &remote).await?;
        upload_dir_boxed(&mut g, src, &remote, src, cb).await?;
    } else {
        if !cb(XferEvent::Start(name.to_string())) {
            return Err(crate::ERR_CANCELLED.into());
        }
        let mut fcb = |done, total| cb(XferEvent::Bytes(done, total));
        g.upload(src, &remote, &mut fcb).await?;
        if !cb(XferEvent::EntryDone) {
            return Err(crate::ERR_CANCELLED.into());
        }
    }
    Ok(format!("sftp://{authority}{remote}"))
}

/// 递归上传目录内容到已存在的远程目录（remote 必须已由调用方建好）
fn upload_dir_boxed<'a>(
    g: &'a mut session::SftpSession,
    dir: &'a Path,
    remote: &'a str,
    top: &'a Path,
    cb: XferCb<'a>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
    Box::pin(async move {
        let rd = std::fs::read_dir(dir).map_err(|e| format!("读取本地失败：{e}"))?;
        for entry in rd {
            let entry = entry.map_err(|e| format!("读取本地失败：{e}"))?;
            let child = entry.path();
            // metadata() 跟随软链：软链文件按文件上传、软链目录按目录递归
            let meta = entry.metadata().map_err(|e| format!("读取本地失败：{e}"))?;
            let name = entry.file_name().to_string_lossy().to_string();
            let remote_child = join_remote(remote, &name);
            if meta.is_dir() {
                ensure_remote_dir(g, &remote_child).await?;
                upload_dir_boxed(g, &child, &remote_child, top, &mut *cb).await?;
            } else if meta.is_file() {
                let rel = child
                    .strip_prefix(top)
                    .unwrap_or(&child)
                    .to_string_lossy()
                    .to_string();
                if !cb(XferEvent::Start(rel)) {
                    return Err(crate::ERR_CANCELLED.into());
                }
                let mut fcb = |done, total| cb(XferEvent::Bytes(done, total));
                g.upload(&child, &remote_child, &mut fcb).await?;
                if !cb(XferEvent::EntryDone) {
                    return Err(crate::ERR_CANCELLED.into());
                }
            }
            // 其余类型（套接字等非常规条目）跳过
        }
        Ok(())
    })
}

/// 顶层落盘文件名策略（v0.44.0）：
/// - `Sanitized`：各平台安全的保守名（空格/括号/中文标点等 → `_`），
///   粘贴/拖拽 远程→本地 的既有行为，磁盘布局历史可预期。
/// - `Preserve`：仅替换本地文件系统存不下的字符（[`crate::remote_temp::local_safe_name`]），
///   名称尽量原样落盘——SFTP↔SFTP 中转的上传回程要保持源文件名（含子文件）。
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum NameMode {
    Sanitized,
    Preserve,
}

/// 下载远程路径（文件或目录）到指定本地目录（粘贴/拖拽 远程→本地）。
/// overwrite=false：顶层同名自动加 " (n)" 后缀（粘贴的既有行为）；
/// overwrite=true：直接覆盖同名文件/并入同名目录（粘贴冲突裁决或拖拽经用户覆盖
/// 确认后使用，v0.22.0；粘贴流程先经冲突弹窗裁决）。
/// 目录递归：本地逐级 create_dir_all、远程逐级 list_dir；空目录也会在本地创建。
/// 返回本地落点路径。
pub async fn download_to(
    pool: &SessionPool,
    local_dir: &str,
    path: &str,
    overwrite: bool,
    cb: XferCb<'_>,
) -> Result<String, String> {
    download_to_named(pool, local_dir, path, overwrite, NameMode::Sanitized, cb).await
}

/// [`download_to`] 的文件名策略版（v0.44.0 SFTP↔SFTP 中转用 Preserve 模式）
pub async fn download_to_named(
    pool: &SessionPool,
    local_dir: &str,
    path: &str,
    overwrite: bool,
    mode: NameMode,
    cb: XferCb<'_>,
) -> Result<String, String> {
    download_to_as(pool, local_dir, path, None, overwrite, mode, cb).await
}

/// [`download_to_named`] 的显式落点名版：粘贴冲突裁决「改名」时由用户输入新名。
/// 显式名按本地文件系统安全规则归一（保留空格/中文等合法字符），且不再自动
/// 追加 " (n)" 后缀——撞名直接报 EXISTS 错误（前端已在传输前判重）。
/// overwrite=true 时同时处理顶层与递归下钻的类型冲突（远程文件 vs 本地目录、
/// 远程目录 vs 本地文件），先移除本地目标再落盘，避免 File::create /
/// create_dir_all 在类型不符时失败。
#[allow(clippy::too_many_arguments)]
pub async fn download_to_as(
    pool: &SessionPool,
    local_dir: &str,
    path: &str,
    name_override: Option<&str>,
    overwrite: bool,
    mode: NameMode,
    cb: XferCb<'_>,
) -> Result<String, String> {
    let (authority, remote) = parse_sftp_path(path)?;
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let name = Path::new(&remote)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "download".into());
    let top = match name_override {
        Some(custom) => crate::remote_temp::local_safe_name(custom),
        None => match mode {
            NameMode::Sanitized => sanitize_name(&name),
            NameMode::Preserve => crate::remote_temp::local_safe_name(&name),
        },
    };
    let mut dest = PathBuf::from(local_dir).join(&top);
    // 顶层同名冲突：显式名撞名直接报错；自动名追加 " (1)"、" (2)"…（overwrite
    // 时直接覆盖/并入）
    if dest.exists() && !overwrite {
        if name_override.is_some() {
            return Err(format!("EXISTS|改名目标已存在：{top}"));
        }
        let mut n = 1;
        while dest.exists() {
            dest = PathBuf::from(local_dir).join(format!("{} ({})", top, n));
            n += 1;
        }
    }
    let mut g = sess.lock().await;
    let a = g.stat(&remote).await?;
    if a.is_dir {
        if overwrite && dest.exists() && !dest.is_dir() {
            remove_local_entry(&dest)?;
        }
        std::fs::create_dir_all(&dest).map_err(|e| format!("创建本地目录失败：{e}"))?;
        download_dir_boxed(&mut g, &remote, &dest, mode, overwrite, cb).await?;
    } else {
        if overwrite && dest.is_dir() {
            remove_local_entry(&dest)?;
        }
        if !cb(XferEvent::Start(name)) {
            return Err(crate::ERR_CANCELLED.into());
        }
        let mut fcb = |done, total| cb(XferEvent::Bytes(done, total));
        g.download(&remote, &dest, &mut fcb).await?;
        if !cb(XferEvent::EntryDone) {
            return Err(crate::ERR_CANCELLED.into());
        }
    }
    Ok(dest.to_string_lossy().to_string())
}

/// 覆盖落盘前移除本地目标（文件/目录/符号链接）：符号链接只移除链接本身，
/// 不递归删除其指向的内容。
fn remove_local_entry(path: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(path)
        .map_err(|e| format!("读取本地目标失败（{}）：{e}", path.display()))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        std::fs::remove_file(path)
            .map_err(|e| format!("覆盖本地文件失败（{}）：{e}", path.display()))
    } else {
        std::fs::remove_dir_all(path)
            .map_err(|e| format!("覆盖本地目录失败（{}）：{e}", path.display()))
    }
}

/// 递归下载远程目录到已存在的本地目录（dest 必须已由调用方建好）。
/// 名称按 mode：Sanitized=保守清洗（粘贴/拖拽既有行为）；Preserve=仅替换本地
/// 非法字符（中转场景，上传回程保持源文件名——远端名含 Windows 保留字符时，
/// Windows 本地暂存仍会被改写，属本地暂存的固有限制）。
fn download_dir_boxed<'a>(
    g: &'a mut session::SftpSession,
    remote: &'a str,
    dest: &'a Path,
    mode: NameMode,
    overwrite: bool,
    cb: XferCb<'a>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
    Box::pin(async move {
        let entries = g.list_dir(remote).await?;
        for (name, attrs) in entries {
            let safe = match mode {
                NameMode::Sanitized => sanitize_name(&name),
                NameMode::Preserve => crate::remote_temp::local_safe_name(&name),
            };
            let dest_child = dest.join(&safe);
            let remote_child = join_remote(remote, &name);
            if attrs.is_dir {
                // 类型冲突（远程目录 vs 本地文件）：顶层目录「覆盖」裁决后才允许移除
                if overwrite && dest_child.exists() && !dest_child.is_dir() {
                    remove_local_entry(&dest_child)?;
                }
                std::fs::create_dir_all(&dest_child)
                    .map_err(|e| format!("创建本地目录失败：{e}"))?;
                download_dir_boxed(g, &remote_child, &dest_child, mode, overwrite, &mut *cb)
                    .await?;
            } else {
                // 类型冲突（远程文件 vs 本地目录）：同上，先移除目录再写文件
                if overwrite && dest_child.is_dir() {
                    remove_local_entry(&dest_child)?;
                }
                if !cb(XferEvent::Start(name)) {
                    return Err(crate::ERR_CANCELLED.into());
                }
                let mut fcb = |done, total| cb(XferEvent::Bytes(done, total));
                g.download(&remote_child, &dest_child, &mut fcb).await?;
                if !cb(XferEvent::EntryDone) {
                    return Err(crate::ERR_CANCELLED.into());
                }
            }
        }
        Ok(())
    })
}

/// 远程新建目录。撞名产出 EXISTS 码（与本地新建同契约；前端自动顺延编号重试）
pub async fn mkdir(pool: &SessionPool, remote_dir: &str, name: &str) -> Result<String, String> {
    let (authority, rdir) = parse_sftp_path(remote_dir)?;
    let remote = join_remote(&rdir, name);
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let mut g = sess.lock().await;
    if g.stat(&remote).await.is_ok() {
        return Err(format!("EXISTS|同名条目已存在：{name}"));
    }
    g.mkdir(&remote).await?;
    Ok(format!("sftp://{authority}{remote}"))
}

/// 远程新建空文件。撞名产出 EXISTS 码（同 mkdir）
pub async fn create_file(
    pool: &SessionPool,
    remote_dir: &str,
    name: &str,
) -> Result<String, String> {
    let (authority, rdir) = parse_sftp_path(remote_dir)?;
    let remote = join_remote(&rdir, name);
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let mut g = sess.lock().await;
    if g.stat(&remote).await.is_ok() {
        return Err(format!("EXISTS|同名文件已存在：{name}"));
    }
    g.touch(&remote).await?;
    Ok(format!("sftp://{authority}{remote}"))
}

/// 远程删除：目录（rmdir，仅空）或文件（remove）
pub async fn delete_entries(pool: &SessionPool, paths: &[String]) -> Result<(), String> {
    let (authority, _) = parse_sftp_path(&paths[0])?;
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let mut g = sess.lock().await;
    for p in paths {
        let (_, r) = parse_sftp_path(p)?;
        let a = g.stat(&r).await?;
        if a.is_dir {
            g.remove_recursive(&r).await?;
        } else {
            g.remove(&r).await?;
        }
    }
    Ok(())
}

/// 远程重命名/移动
pub async fn rename_entry(
    pool: &SessionPool,
    old_path: &str,
    new_name: &str,
) -> Result<String, String> {
    let (authority, old_remote) = parse_sftp_path(old_path)?;
    let (user, host, port) = parse_authority(&authority)?;
    let key = pool_key(&user, &host, port);
    let sess = get_session(pool, &key).await?;
    let parent = Path::new(&old_remote)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "/".to_string());
    let new_remote = join_remote(&parent, new_name);
    let mut g = sess.lock().await;
    g.rename(&old_remote, &new_remote).await?;
    Ok(format!("sftp://{authority}{new_remote}"))
}

/// 远程移动（剪切粘贴到同一台服务器）：src 移动到 dest_dir/name。同一会话内
/// 一次 `rename_over`（posix-rename@openssh.com）完成——目标存在 = 原子覆盖
/// 替换，不存在 = 纯移动；不支持该扩展的服务器在 session 层内部回退
/// 「删目标 + 普通 rename」。不经临时目录中转（中转见 sftp_relay_staged）。
/// 源与目标必须同服务器（pool_key 归一比较，端口缺省与显式 22 视为同一台）。
pub async fn move_entry(
    pool: &SessionPool,
    src: &str,
    dest_dir: &str,
    name: &str,
) -> Result<String, String> {
    let (src_authority, src_remote) = parse_sftp_path(src)?;
    let (src_user, src_host, src_port) = parse_authority(&src_authority)?;
    let src_key = pool_key(&src_user, &src_host, src_port);
    let (dst_authority, dst_dir_remote) = parse_sftp_path(dest_dir)?;
    let (dst_user, dst_host, dst_port) = parse_authority(&dst_authority)?;
    let dst_key = pool_key(&dst_user, &dst_host, dst_port);
    if src_key != dst_key {
        return Err("跨服务器移动不支持：请用复制粘贴走中转".into());
    }
    let sess = get_session(pool, &src_key).await?;
    let new_remote = join_remote(&dst_dir_remote, name);
    let mut g = sess.lock().await;
    g.rename_over(&src_remote, &new_remote).await?;
    Ok(format!("sftp://{dst_authority}{new_remote}"))
}

/// 递归下钻深度上限：远程目录软链可成环（list_dir 跟随软链），无限下钻会把
/// 粘贴前的冲突扫描挂死在网络上。到顶即停（该层不再报冲突，落盘仍按覆盖合并）。
const SCAN_MAX_DEPTH: usize = 64;

/// 扫描粘贴到远程目录前需用户裁决的同名冲突（结构与本地 `ops::scan_conflicts` 同构）。
/// 源条目可为本地路径（本地→远程粘贴）或 sftp:// URL（远程→远程粘贴），目标恒为
/// sftp:// URL。规则：文件 vs 文件、文件 vs 目录、目录 vs 文件均为冲突，逐条返回；
/// 目录 vs 目录报一条目录冲突行（「覆盖」= 递归合并）并递归下钻找文件级冲突——
/// 目录行是有意偏离本地语义的点（本地跨目录复制目录沿用 v0.28.0 静默合并不询问）：
/// 静默合并的保护强度倒挂，顶层文件问了、目录内的同名文件却不问就覆盖，故远程
/// 粘贴在目录合并前询问一次（v0.48 用户决策）。
/// 冲突结构直接复用 [`crate::ops::Conflict`]，前端经同一 ConflictDialog 与裁决
/// 纯函数处理。dest 字段为 sftp:// 完整 URL（plan 以 dest 为 key 的契约不变）。
///
/// 实现注记：目标侧每层一次 list_dir（同名判定 + 类型 + 建议名判重，一次 list
/// 顶 N 次 stat）；源侧类型探测与子项列举失败时按「文件 / 无子项」处理（对齐
/// 本地 `scan_into` 的 `if let Ok(rd)` 容错）。会话锁即取即放、绝不嵌套持两把，
/// 跨服务器扫描不与并发传输反序持锁互等。目标目录不存在/列失败向上传错
/// （目标侧信息不可靠时无法判定冲突，粘贴本身也必失败）。
/// pool 收 `tokio::Mutex<SessionPool>` 引用：内部每个远程操作各自短暂取锁，
/// 调用方不得预先持锁——扫描是网络级长操作（每层 2 次 list_dir RTT），持池锁
/// 进行会把所有并发 SFTP 命令串行卡住（v0.50 评审 P2）。
pub async fn scan_conflicts(
    pool: &tokio::sync::Mutex<SessionPool>,
    paths: &[String],
    dest: &str,
) -> Result<Vec<crate::ops::Conflict>, String> {
    let (dest_authority, dest_dir) = parse_sftp_path(dest)?;
    let (du, dh, dp) = parse_authority(&dest_authority)?;
    let dest_key = pool_key(&du, &dh, dp);
    // 目标目录列表取一次：全部顶层条目的同名判定 / 类型 / 建议名判重共用
    let entries = remote_list(pool, &dest_key, &dest_dir).await?;
    let taken: std::collections::HashSet<String> = entries.iter().map(|(n, _)| n.clone()).collect();
    let mut out = Vec::new();
    for p in paths {
        let name = src_base_name(p)?;
        let Some(dest_is_dir) = entries.iter().find(|(n, _)| *n == name).map(|(_, d)| *d) else {
            continue; // 目标无同名 → 无冲突
        };
        let s_is_dir = src_is_dir(pool, p).await;
        let dst_remote = join_remote(&dest_dir, &name);
        if s_is_dir && dest_is_dir {
            // 顶层同名目录：目录本身也报一条冲突行（覆盖 = 递归合并 / 改名 / 停止，
            // 见函数注释），并继续下钻报文件级冲突——合并分支的类型冲突预删除仍需
            // 这份清单；用户选「改名」时子树落新名（无冲突），其下钻行由前端按顶层
            // 裁决作废（transfer.ts drilledTypeClashes），预删除不会误伤原目录。
            push_conflict(
                &mut out,
                &dest_authority,
                p,
                &name,
                &dst_remote,
                true,
                true,
                &taken,
            );
            scan_pair(
                pool,
                &dest_key,
                &dest_authority,
                p,
                &dst_remote,
                &mut out,
                1,
            )
            .await?;
        } else {
            push_conflict(
                &mut out,
                &dest_authority,
                p,
                &name,
                &dst_remote,
                s_is_dir,
                dest_is_dir,
                &taken,
            );
        }
    }
    Ok(out)
}

/// 扫描「远程 → 本地」粘贴前的同名冲突（源为 sftp:// URL，目标为本地目录）。
/// 语义对齐 [`scan_conflicts`]，仅方向相反：顶层文件/类型冲突逐条返回；顶层
/// 同名目录报一条目录行（「覆盖」= 递归合并）并下钻找内部冲突。本地落盘名按
/// [`sanitize_name`] 归一（与 [`download_to`] 的 Sanitized 模式一致），冲突的
/// dest 字段为本地完整路径，供前端经同一 ConflictDialog 裁决。
pub async fn scan_download_conflicts(
    pool: &tokio::sync::Mutex<SessionPool>,
    paths: &[String],
    dest: &str,
) -> Result<Vec<crate::ops::Conflict>, String> {
    let dest_dir = PathBuf::from(dest);
    if !dest_dir.is_dir() {
        return Err(format!("目标不是目录：{}", dest_dir.display()));
    }
    let entries = local_list(&dest_dir)?;
    let taken: std::collections::HashSet<String> = entries.iter().map(|(n, _)| n.clone()).collect();
    let mut out = Vec::new();
    for p in paths {
        let name = src_base_name(p)?;
        let top = sanitize_name(&name);
        let Some(dest_is_dir) = entries.iter().find(|(n, _)| *n == top).map(|(_, d)| *d) else {
            continue; // 本地无同名 → 无冲突
        };
        let s_is_dir = src_is_dir(pool, p).await;
        let dst = dest_dir.join(&top);
        if s_is_dir && dest_is_dir {
            push_download_conflict(&mut out, p, &top, &dst, true, true, &taken);
            scan_download_pair(pool, p, &dst, &mut out, 1).await?;
        } else {
            push_download_conflict(&mut out, p, &top, &dst, s_is_dir, dest_is_dir, &taken);
        }
    }
    Ok(out)
}

/// [`scan_download_conflicts`] 的同名目录下钻递归：源侧列远程子项，目标侧列
/// 本地子目录；同名且两侧都是目录继续下钻，其余同名组合报冲突。本地列目录
/// 失败按无子项容错（与远程扫描一致，子树冲突漏报不阻塞粘贴）。
fn scan_download_pair<'a>(
    pool: &'a tokio::sync::Mutex<SessionPool>,
    src_dir: &'a str,
    local_dir: &'a Path,
    out: &'a mut Vec<crate::ops::Conflict>,
    depth: usize,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
    Box::pin(async move {
        if depth > SCAN_MAX_DEPTH {
            return Ok(());
        }
        let Ok(entries) = local_list(local_dir) else {
            return Ok(());
        };
        let taken: std::collections::HashSet<String> =
            entries.iter().map(|(n, _)| n.clone()).collect();
        for (child_name, child_path, child_is_dir) in src_children(pool, src_dir).await {
            let safe = sanitize_name(&child_name);
            let Some(dest_child_is_dir) = entries.iter().find(|(n, _)| *n == safe).map(|(_, d)| *d)
            else {
                continue; // 本地无同名子项 → 无冲突
            };
            let child_dst = local_dir.join(&safe);
            if child_is_dir && dest_child_is_dir {
                scan_download_pair(pool, &child_path, &child_dst, out, depth + 1).await?;
            } else {
                push_download_conflict(
                    out,
                    &child_path,
                    &safe,
                    &child_dst,
                    child_is_dir,
                    dest_child_is_dir,
                    &taken,
                );
            }
        }
        Ok(())
    })
}

/// 生成本地下载冲突记录（dest 拼本地完整路径；建议名以目标目录已知名判重）
#[allow(clippy::too_many_arguments)]
fn push_download_conflict(
    out: &mut Vec<crate::ops::Conflict>,
    src: &str,
    name: &str,
    dest_path: &Path,
    src_is_dir: bool,
    dest_is_dir: bool,
    taken: &std::collections::HashSet<String>,
) {
    out.push(crate::ops::Conflict {
        src: src.to_string(),
        dest: dest_path.to_string_lossy().to_string(),
        src_kind: if src_is_dir { "dir" } else { "file" }.into(),
        dest_kind: if dest_is_dir { "dir" } else { "file" }.into(),
        suggest: suggest_remote_name(name, taken),
    });
}

/// 本地目录列表 → (名字, 是否目录)。元数据跟随符号链接（与 src_is_dir 同口径，
/// 指向目录的链接按可合并目录处理）。
fn local_list(dir: &Path) -> Result<Vec<(String, bool)>, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("读取本地目录失败：{e}"))?;
    Ok(rd
        .flatten()
        .map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let is_dir = e.metadata().map(|m| m.is_dir()).unwrap_or(false);
            (name, is_dir)
        })
        .collect())
}

/// [`scan_conflicts`] 的同名目录下钻递归（Box::pin，模式同 [`upload_dir_boxed`]）。
/// `src_dir` 为完整源目录（本地路径或 sftp URL），`dst_remote` 为目标侧同名的
/// 完整远程路径（不含 authority）。
fn scan_pair<'a>(
    pool: &'a tokio::sync::Mutex<SessionPool>,
    dest_key: &'a str,
    dest_authority: &'a str,
    src_dir: &'a str,
    dst_remote: &'a str,
    out: &'a mut Vec<crate::ops::Conflict>,
    depth: usize,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
    Box::pin(async move {
        if depth > SCAN_MAX_DEPTH {
            return Ok(());
        }
        // 目标侧列表：子项同名/类型判定 + 建议名判重
        let entries = remote_list(pool, dest_key, dst_remote).await?;
        let taken: std::collections::HashSet<String> =
            entries.iter().map(|(n, _)| n.clone()).collect();
        for (child_name, child_path, child_is_dir) in src_children(pool, src_dir).await {
            let Some(dest_child_is_dir) = entries
                .iter()
                .find(|(n, _)| *n == child_name)
                .map(|(_, d)| *d)
            else {
                continue; // 目标无同名子项 → 无冲突
            };
            let child_dst = join_remote(dst_remote, &child_name);
            if child_is_dir && dest_child_is_dir {
                scan_pair(
                    pool,
                    dest_key,
                    dest_authority,
                    &child_path,
                    &child_dst,
                    out,
                    depth + 1,
                )
                .await?;
            } else {
                push_conflict(
                    out,
                    dest_authority,
                    &child_path,
                    &child_name,
                    &child_dst,
                    child_is_dir,
                    dest_child_is_dir,
                    &taken,
                );
            }
        }
        Ok(())
    })
}

/// 生成一条冲突记录（dest 拼 sftp:// 完整 URL；建议名以目标目录已知名判重）
#[allow(clippy::too_many_arguments)]
fn push_conflict(
    out: &mut Vec<crate::ops::Conflict>,
    dest_authority: &str,
    src: &str,
    name: &str,
    dst_remote: &str,
    src_is_dir: bool,
    dest_is_dir: bool,
    taken: &std::collections::HashSet<String>,
) {
    out.push(crate::ops::Conflict {
        src: src.to_string(),
        dest: format!("sftp://{dest_authority}{dst_remote}"),
        src_kind: if src_is_dir { "dir" } else { "file" }.into(),
        dest_kind: if dest_is_dir { "dir" } else { "file" }.into(),
        suggest: suggest_remote_name(name, taken),
    });
}

/// 目标侧目录列表 → (名字, 是否目录)。
async fn remote_list(
    pool: &tokio::sync::Mutex<SessionPool>,
    key: &str,
    dir: &str,
) -> Result<Vec<(String, bool)>, String> {
    let guard = pool.lock().await;
    let sess = get_session(&guard, key).await?;
    let mut g = sess.lock().await;
    let entries = g.list_dir(dir).await?;
    Ok(entries.into_iter().map(|(n, a)| (n, a.is_dir)).collect())
}

/// 源条目是否目录：sftp URL → 对应会话 stat（stat 失败按文件，对齐本地
/// `scan_into` 的 `src.is_dir()` 不可读即 false）；本地路径 → fs metadata。
async fn src_is_dir(pool: &tokio::sync::Mutex<SessionPool>, src: &str) -> bool {
    if src.starts_with("sftp://") {
        let Ok((authority, remote)) = parse_sftp_path(src) else {
            return false;
        };
        let Ok((u, h, p)) = parse_authority(&authority) else {
            return false;
        };
        let guard = pool.lock().await;
        let Ok(sess) = get_session(&guard, &pool_key(&u, &h, p)).await else {
            return false;
        };
        let mut g = sess.lock().await;
        g.stat(&remote).await.map(|a| a.is_dir).unwrap_or(false)
    } else {
        std::fs::metadata(src).map(|m| m.is_dir()).unwrap_or(false)
    }
}

/// 列源目录子项 → (名字, 完整子路径, 是否目录)。本地路径走 fs，sftp URL 走对应
/// 会话；列失败返回空（对齐本地 `scan_into` 的容错——子树冲突漏报不阻塞粘贴）。
async fn src_children(
    pool: &tokio::sync::Mutex<SessionPool>,
    src: &str,
) -> Vec<(String, String, bool)> {
    if src.starts_with("sftp://") {
        let Ok((authority, remote)) = parse_sftp_path(src) else {
            return Vec::new();
        };
        let Ok((u, h, p)) = parse_authority(&authority) else {
            return Vec::new();
        };
        let guard = pool.lock().await;
        let Ok(sess) = get_session(&guard, &pool_key(&u, &h, p)).await else {
            return Vec::new();
        };
        let mut g = sess.lock().await;
        match g.list_dir(&remote).await {
            Ok(entries) => entries
                .into_iter()
                .map(|(n, a)| {
                    let child_remote = join_remote(&remote, &n);
                    (n, format!("sftp://{authority}{child_remote}"), a.is_dir)
                })
                .collect(),
            Err(_) => Vec::new(),
        }
    } else {
        let Ok(rd) = std::fs::read_dir(src) else {
            return Vec::new();
        };
        rd.flatten()
            .filter_map(|e| {
                let meta = e.metadata().ok()?;
                let name = e.file_name().to_string_lossy().to_string();
                Some((name, e.path().to_string_lossy().to_string(), meta.is_dir()))
            })
            .collect()
    }
}

/// 源路径末段名：sftp URL 取远程路径最后一段，本地路径走 `Path::file_name`。
fn src_base_name(src: &str) -> Result<String, String> {
    if src.starts_with("sftp://") {
        let (_, remote) = parse_sftp_path(src)?;
        let name = remote
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("");
        if name.is_empty() {
            return Err(format!("非法路径：{src}"));
        }
        Ok(name.to_string())
    } else {
        Path::new(src)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .ok_or_else(|| format!("非法路径：{src}"))
    }
}

/// 目标已存在时生成 `name_1.ext` 式默认改名——契约对齐本地 `ops::suggest_name`
/// （`name_1.ext` 风格），判重基于调用方提供的目标目录已知名集合（远程扫描与
/// 「远程 → 本地」下载扫描共用）。
fn suggest_remote_name(name: &str, taken: &std::collections::HashSet<String>) -> String {
    let (stem, ext) = crate::ops::split_ext(name);
    for i in 1..10000u32 {
        let cand = format!("{stem}_{i}{ext}");
        if !taken.contains(&cand) {
            return cand;
        }
    }
    name.to_string()
}

fn sanitize_name(name: &str) -> String {
    let mut s = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
            s.push(c);
        } else {
            s.push('_');
        }
    }
    if s.is_empty() {
        s = "download".into();
    }
    s
}

/// 服务器清单视图（前端展示用）
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServerView {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub root: Option<String>,
    /// 连接后默认进入的远程绝对路径（配置 root 优先，否则会话 home）
    pub default_remote: String,
    pub group: String,
    pub auth: String,
    /// 私钥路径（PublicKey 且非空才有值；路径非凭据，明文下发供编辑回填）
    pub key_path: Option<String>,
    /// 密码/口令已保存
    pub has_secret: bool,
    pub connected: bool,
}

/// 规范化远程目录：确保以 "/" 开头
pub fn normalize_remote(r: &str) -> String {
    if r.starts_with('/') {
        r.to_string()
    } else {
        format!("/{r}")
    }
}

/// 默认远程目录：会话 home（未连接时返回 "/"）
fn session_home(pool: &SessionPool, key: &str) -> String {
    match pool.get(key) {
        Some(s) => s
            .try_lock()
            .map(|g| {
                if g.home.is_empty() {
                    "/".to_string()
                } else {
                    g.home.clone()
                }
            })
            .unwrap_or_else(|_| "/".to_string()),
        None => "/".to_string(),
    }
}

/// 计算默认远程路径：root 非空 → root；否则 → 会话 home
pub fn default_remote_for(cfg: &servers::ServerConfigFile, pool: &SessionPool) -> String {
    let key = pool_key(&cfg.user, &cfg.host, cfg.port);
    match cfg.root.as_deref() {
        Some(r) if !r.is_empty() => normalize_remote(r),
        _ => session_home(pool, &key),
    }
}

pub fn to_view(cfg: &servers::ServerConfigFile, pool: &SessionPool) -> ServerView {
    let key = pool_key(&cfg.user, &cfg.host, cfg.port);
    let (auth, has_secret) = match &cfg.auth {
        servers::AuthConfig::Password {
            password,
            save_password,
        } => (
            "password".to_string(),
            *save_password && !password.is_empty(),
        ),
        servers::AuthConfig::PublicKey {
            passphrase,
            save_passphrase,
            ..
        } => (
            "key".to_string(),
            *save_passphrase && passphrase.as_deref().unwrap_or("").is_empty() == false,
        ),
    };
    let key_path = match &cfg.auth {
        servers::AuthConfig::PublicKey { key_path, .. } if !key_path.is_empty() => {
            Some(key_path.clone())
        }
        _ => None,
    };
    ServerView {
        id: cfg.id.clone(),
        name: cfg.name.clone(),
        host: cfg.host.clone(),
        port: cfg.port,
        user: cfg.user.clone(),
        root: cfg.root.clone(),
        default_remote: default_remote_for(cfg, pool),
        group: cfg.group.clone(),
        auth,
        key_path,
        has_secret,
        connected: pool.get(&key).is_some(),
    }
}

/// master-key 状态（前端启动时查询）
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MasterKeyStatus {
    /// 是否已设置过 master-key（servers.json 里有校验值）
    pub configured: bool,
    /// 当前内存中是否有 master-key（本次会话已输入过）
    pub active: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upload_plan_single_file() {
        let dir = std::env::temp_dir().join("rdir-test-plan-single");
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.txt");
        std::fs::write(&f, "hello").unwrap();
        let plan = upload_plan(f.to_str().unwrap()).unwrap();
        assert_eq!(plan.files, 1);
        assert_eq!(plan.bytes, 5);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn upload_plan_counts_nested_tree_and_skips_unreadable() {
        let root = std::env::temp_dir().join("rdir-test-plan-tree");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("sub/deep")).unwrap();
        std::fs::write(root.join("top.txt"), "12345").unwrap(); // 5B
        std::fs::write(root.join("sub/b.bin"), [0u8; 10]).unwrap(); // 10B
        std::fs::write(root.join("sub/deep/c.txt"), "xyz").unwrap(); // 3B
                                                                     // 空目录不计数
        std::fs::create_dir_all(root.join("empty")).unwrap();
        let plan = upload_plan(root.to_str().unwrap()).unwrap();
        assert_eq!(plan.files, 3);
        assert_eq!(plan.bytes, 18);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn upload_plan_rejects_missing_path() {
        assert!(upload_plan("/nonexistent/rdir/definitely-missing").is_err());
    }

    /// v0.44.0 临时目录按服务器分类用：从 sftp:// 路径取主机名（端口/用户/远程路径不影响）
    #[test]
    fn host_of_extracts_host() {
        assert_eq!(
            host_of("sftp://root@10.0.0.5:2222/var/log").unwrap(),
            "10.0.0.5"
        );
        assert_eq!(host_of("sftp://me@example.com/").unwrap(), "example.com");
        assert_eq!(host_of("sftp://me@example.com").unwrap(), "example.com");
        assert!(host_of("/local/path").is_err());
        assert!(host_of("sftp://nouser/").is_err());
    }

    /// to_view 的 key_path 回填：PublicKey 非空路径明文下发（编辑回填用）、
    /// 空路径与 Password 恒为 None（凭据字段不外泄）
    #[test]
    fn to_view_backfills_key_path() {
        let pool = SessionPool::default();
        let cfg = |auth: servers::AuthConfig| servers::ServerConfigFile {
            id: "u@h:22".into(),
            name: "测试".into(),
            host: "h".into(),
            port: 22,
            user: "u".into(),
            root: None,
            group: String::new(),
            auth,
        };
        let with_key = cfg(servers::AuthConfig::PublicKey {
            key_path: "~/.ssh/id_ed25519".into(),
            passphrase: None,
            save_passphrase: false,
        });
        let v = to_view(&with_key, &pool);
        assert_eq!(v.auth, "key");
        assert_eq!(v.key_path.as_deref(), Some("~/.ssh/id_ed25519"));

        let empty_key = cfg(servers::AuthConfig::PublicKey {
            key_path: String::new(),
            passphrase: None,
            save_passphrase: false,
        });
        assert_eq!(to_view(&empty_key, &pool).key_path, None);

        let with_pwd = cfg(servers::AuthConfig::Password {
            password: "p".into(),
            save_password: false,
        });
        let v = to_view(&with_pwd, &pool);
        assert_eq!(v.auth, "password");
        assert_eq!(v.key_path, None);
    }

    /// ---- v0.28.1 SFTP 流水线上传：真实链路集成验证（本机 sshd；不可用时静默跳过） ----

    /// 探测本机 sshd + 免密公钥是否可用（CI / 无 sshd 环境返回 false 跳过用例）
    fn localhost_sshd_available() -> bool {
        std::process::Command::new("ssh")
            .args([
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=3",
                "-o",
                "StrictHostKeyChecking=no",
                "localhost",
                "true",
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    #[test]
    fn sftp_pipelined_upload_roundtrip_and_cancel() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过 SFTP 流水线集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let cfg = session::ServerConfig {
            name: "it".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut g = match session::SftpSession::connect(&cfg).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            // 8MB 随机数据
            let size = 8 * 1024 * 1024usize;
            let mut data = vec![0u8; size];
            let mut seed = 0x12345678u32;
            for b in data.iter_mut() {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                *b = (seed >> 24) as u8;
            }
            let dir = std::env::temp_dir().join(format!("rdir-sftp-it-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let local = dir.join("big.bin");
            std::fs::write(&local, &data).unwrap();

            // 1) 流水线上传 + 内容回读对账 + 吞吐打印
            let remote = format!("/tmp/rdir-sftp-it-{}.bin", std::process::id());
            let t0 = std::time::Instant::now();
            let mut last: u64 = 0;
            let n = g
                .upload(&local, &remote, |done, _total| {
                    assert!(done >= last, "进度必须单调递增");
                    last = done;
                    true
                })
                .await
                .expect("上传成功");
            let elapsed = t0.elapsed().as_secs_f64();
            assert_eq!(n as usize, size);
            eprintln!(
                "[perf] 流水线上传 8MB（本机回环）：{:.1} MB/s",
                size as f64 / 1024.0 / 1024.0 / elapsed
            );
            let mut back = Vec::new();
            g.download(&remote, &dir.join("back.bin"), |_, _| true)
                .await
                .expect("回读成功");
            back = std::fs::read(dir.join("back.bin")).unwrap();
            assert_eq!(back.len(), size, "回读长度一致");
            assert!(back == data, "回读内容一致");

            // 2) 取消：首个进度即中止 → 报「已取消」且远端无半成品
            let remote2 = format!("/tmp/rdir-sftp-it-{}-cancel.bin", std::process::id());
            let r = g.upload(&local, &remote2, |_done, _total| false).await;
            assert!(r.is_err(), "取消应报错");
            assert!(format!("{:?}", r.unwrap_err()).contains("CANCELLED"));
            assert!(g.stat(&remote2).await.is_err(), "远端半成品应被删除");

            // 3) 覆盖上传暂存化（v0.50 评审）：写失败/取消不得毁目标原内容
            let remote3 = format!("/tmp/rdir-sftp-it-{}-over.bin", std::process::id());
            let small = dir.join("small.bin");
            std::fs::write(&small, b"PRECIOUS").unwrap();
            g.upload(&small, &remote3, |_, _| true)
                .await
                .expect("首写成功");
            // 取消覆盖上传：目标原内容必须完好（旧实现 OPEN 即截断 → 变 0 字节）
            let r = g.upload(&local, &remote3, |_done, _total| false).await;
            assert!(r.is_err(), "取消应报错");
            g.download(&remote3, &dir.join("over-back.bin"), |_, _| true)
                .await
                .expect("取消后目标仍可读");
            assert_eq!(
                std::fs::read(dir.join("over-back.bin")).unwrap(),
                b"PRECIOUS",
                "取消覆盖上传不得毁目标原内容"
            );
            // 成功覆盖：内容替换为新内容 + 无 .part 残留
            g.upload(&local, &remote3, |_, _| true)
                .await
                .expect("覆盖上传成功");
            g.download(&remote3, &dir.join("over-back2.bin"), |_, _| true)
                .await
                .expect("覆盖后可读");
            assert_eq!(
                std::fs::read(dir.join("over-back2.bin")).unwrap().len(),
                size,
                "覆盖上传内容 = 新内容"
            );
            let entries = g.list_dir("/tmp").await.expect("list /tmp");
            assert!(
                !entries
                    .iter()
                    .any(|(n, _)| n.contains(".rdir-") && n.ends_with(".part")),
                "覆盖上传成功后不得残留 .part 暂存文件"
            );

            // 清理
            let _ = g.remove(&remote).await;
            let _ = g.remove(&remote3).await;
            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    /// v0.44.0 流式中转链路（本机 sshd；不可用时静默跳过）：
    /// download_pipe（读窗口）→ channel → upload_pipe（写窗口）→ rename_over 落地；
    /// 双会话（同机两条独立 SSH 连接，等价跨服务器场景）：多 chunk 内容对账、
    /// 覆盖改名（目标已存在）、取消删 B 端暂存。
    #[test]
    fn sftp_relay_stream_roundtrip_overwrite_and_cancel() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过流式中转集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let mk_cfg = |name: &str| session::ServerConfig {
            name: name.into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut s1 = match session::SftpSession::connect(&mk_cfg("a")).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let mut s2 = match session::SftpSession::connect(&mk_cfg("b")).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] 第二条 SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let base = format!("/tmp/rdir-relay-stream-{}", std::process::id());
            let src = format!("{base}/src.bin");
            let final_path = format!("{base}/dst.bin");
            let partial = format!("{final_path}.rdir-test.part");
            for d in [&base] {
                s1.mkdir(d).await.unwrap();
            }
            // 300KB 源文件 = 2 个整 chunk + 1 个短 chunk；伪随机可复现
            let size = 300 * 1024usize;
            let data: Vec<u8> = (0..size).map(|i| (i * 31 % 251) as u8).collect();
            let local =
                std::env::temp_dir().join(format!("rdir-relay-stream-src-{}", std::process::id()));
            std::fs::write(&local, &data).unwrap();
            s1.upload(&local, &src, |_, _| true).await.expect("备源");

            let s1 = std::sync::Arc::new(tokio::sync::Mutex::new(s1));
            let s2 = std::sync::Arc::new(tokio::sync::Mutex::new(s2));

            // 1) 流式往返：交付 = 确认 = 总长，改名落地后内容逐字节对账
            {
                let (tx, rx) = tokio::sync::mpsc::channel(session::RELAY_WINDOW);
                let r = {
                    let g = s1.clone();
                    let src = src.clone();
                    async move {
                        g.lock()
                            .await
                            .download_pipe(&src, size as u64, tx, |_, _| true)
                            .await
                    }
                };
                let w = {
                    let g = s2.clone();
                    let partial = partial.clone();
                    async move {
                        g.lock()
                            .await
                            .upload_pipe(&partial, size as u64, rx, |_, _| true)
                            .await
                    }
                };
                let (delivered, acked) = tokio::join!(r, w);
                assert_eq!(delivered.unwrap(), size as u64, "A 端交付字节数");
                assert_eq!(acked.unwrap(), size as u64, "B 端确认字节数");
                s2.lock()
                    .await
                    .rename_over(&partial, &final_path)
                    .await
                    .expect("覆盖改名落地");
                let back = std::env::temp_dir()
                    .join(format!("rdir-relay-stream-back-{}", std::process::id()));
                s2.lock()
                    .await
                    .download(&final_path, &back, |_, _| true)
                    .await
                    .expect("回读");
                assert_eq!(std::fs::read(&back).unwrap(), data, "流式中转内容一致");
                let _ = std::fs::remove_file(&back);
            }

            // 2) 覆盖：目标已存在时流式 + rename_over 再跑一轮（写入期旧文件仍在，
            //    改名瞬间原子替换——posix-rename 扩展；OpenSSH 不支持时回退删+改名）
            {
                let (tx, rx) = tokio::sync::mpsc::channel(session::RELAY_WINDOW);
                let r = {
                    let g = s1.clone();
                    let src = src.clone();
                    async move {
                        g.lock()
                            .await
                            .download_pipe(&src, size as u64, tx, |_, _| true)
                            .await
                    }
                };
                let w = {
                    let g = s2.clone();
                    let partial = partial.clone();
                    async move {
                        g.lock()
                            .await
                            .upload_pipe(&partial, size as u64, rx, |_, _| true)
                            .await
                    }
                };
                let (delivered, acked) = tokio::join!(r, w);
                assert_eq!(delivered.unwrap(), size as u64);
                assert_eq!(acked.unwrap(), size as u64);
                s2.lock()
                    .await
                    .rename_over(&partial, &final_path)
                    .await
                    .expect("二次覆盖改名");
                assert!(
                    s2.lock().await.stat(&partial).await.is_err(),
                    "暂存名应已消失"
                );
            }

            // 3) 取消：旗标预置 → 首个数据即中止；B 端暂存按编排层语义清理
            {
                let (tx, rx) = tokio::sync::mpsc::channel(session::RELAY_WINDOW);
                let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
                let r = {
                    let g = s1.clone();
                    let src = src.clone();
                    let f = flag.clone();
                    async move {
                        g.lock()
                            .await
                            .download_pipe(&src, size as u64, tx, |_, _| {
                                !f.load(std::sync::atomic::Ordering::Relaxed)
                            })
                            .await
                    }
                };
                let w = {
                    let g = s2.clone();
                    let partial = partial.clone();
                    async move {
                        g.lock()
                            .await
                            .upload_pipe(&partial, size as u64, rx, |_, _| true)
                            .await
                    }
                };
                let (r, _w) = tokio::join!(r, w);
                let err = r.expect_err("取消应报错");
                assert!(crate::is_cancelled(&err), "取消错误：{err}");
                let partial_exists = s2.lock().await.stat(&partial).await.is_ok();
                if partial_exists {
                    let _ = s2.lock().await.remove(&partial).await;
                }
            }

            // 清理
            {
                let mut g = s2.lock().await;
                let _ = g.remove(&final_path).await;
                let _ = g.remove(&src).await;
                let _ = g.rmdir(&base).await;
            }
            s1.lock().await.close().await;
            s2.lock().await.close().await;
            let _ = std::fs::remove_file(&local);
        });
    }

    /// v0.44.0 SFTP↔SFTP 中转链路（本机 sshd；不可用时静默跳过）：
    /// Preserve 下载（含目录、空格名）→ 暂存树文件名保真 → 上传回程内容对账；
    /// 同机场景（源=目标服务器）照常工作，不依赖多台服务器。
    #[test]
    fn sftp_relay_pipeline_roundtrip() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过 SFTP 中转集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let cfg = session::ServerConfig {
            name: "it".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut g = match session::SftpSession::connect(&cfg).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let tag = std::process::id();
            // 远端源树：带空格的目录名 + 空格/括号/中文文件名 + 子目录（Preserve 不得清洗）
            let base = format!("/tmp/rdir-relay-it-{tag}");
            let src_dir = format!("{base}/src dir");
            let sub_dir = format!("{src_dir}/sub dir");
            let dest_dir = format!("{base}/dest");
            for d in [&base, &src_dir, &sub_dir, &dest_dir] {
                g.mkdir(d).await.expect("建远端目录");
            }
            let local_src = std::env::temp_dir().join(format!("rdir-relay-it-src-{tag}"));
            std::fs::create_dir_all(&local_src).unwrap();
            std::fs::write(local_src.join("top"), [7u8; 4096]).unwrap();
            std::fs::write(local_src.join("nested"), "nested").unwrap();
            g.upload(
                &local_src.join("top"),
                &format!("{src_dir}/报告 (终).bin"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &local_src.join("nested"),
                &format!("{sub_dir}/n.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");

            let key = pool_key(&user, "127.0.0.1", 22);
            let mut pool = pool::SessionPool::default();
            pool.put(&key, g);
            let authority = format!("{user}@127.0.0.1");

            // 中转暂存目录：<root>/sftp/127.0.0.1/relay-<pid>-<序号>
            let root = std::env::temp_dir().join(format!("rdir-relay-it-root-{tag}"));
            let stage = crate::remote_temp::relay_stage_dir(&root, "127.0.0.1");
            std::fs::create_dir_all(&stage).unwrap();

            // 下载段：Preserve 模式，目录名与子文件名原样落盘
            let downloaded = download_to_named(
                &pool,
                stage.to_str().unwrap(),
                &format!("sftp://{authority}{src_dir}"),
                true,
                NameMode::Preserve,
                &mut |_ev: XferEvent| true,
            )
            .await
            .expect("下载段成功");
            let staged = stage.join("src dir");
            assert_eq!(std::path::PathBuf::from(&downloaded), staged);
            assert_eq!(
                std::fs::read(staged.join("报告 (终).bin")).unwrap(),
                vec![7u8; 4096]
            );
            assert_eq!(
                std::fs::read(staged.join("sub dir").join("n.txt")).unwrap(),
                b"nested"
            );

            // 上传段：传回同机另一目录（同一会话先下后上，不死锁）
            let uploaded = upload_path(
                &pool,
                &downloaded,
                &format!("sftp://{authority}{dest_dir}"),
                "src dir",
                &mut |_ev: XferEvent| true,
            )
            .await
            .expect("上传段成功");
            assert_eq!(uploaded, format!("sftp://{authority}{dest_dir}/src dir"));

            let sess = get_session(&pool, &key).await.unwrap();
            let mut g = sess.lock().await;
            let names = |v: Vec<(String, proto::SftpAttrs)>| {
                let mut n: Vec<String> = v.into_iter().map(|(n, _)| n).collect();
                n.sort();
                n
            };
            assert_eq!(
                names(g.list_dir(&format!("{dest_dir}/src dir")).await.unwrap()),
                vec!["sub dir".to_string(), "报告 (终).bin".to_string()],
                "目标端文件名与源一致"
            );
            assert_eq!(
                names(
                    g.list_dir(&format!("{dest_dir}/src dir/sub dir"))
                        .await
                        .unwrap()
                ),
                vec!["n.txt".to_string()]
            );

            // 清理：远端两棵树 + 本地暂存与备料
            for f in [
                format!("{dest_dir}/src dir/sub dir/n.txt"),
                format!("{dest_dir}/src dir/报告 (终).bin"),
                format!("{sub_dir}/n.txt"),
                format!("{src_dir}/报告 (终).bin"),
            ] {
                let _ = g.remove(&f).await;
            }
            for d in [
                format!("{dest_dir}/src dir/sub dir"),
                format!("{dest_dir}/src dir"),
                dest_dir.clone(),
                sub_dir.clone(),
                src_dir.clone(),
                base.clone(),
            ] {
                let _ = g.rmdir(&d).await;
            }
            drop(g);
            assert_eq!(
                crate::remote_temp::remove_tree_best_effort(&root),
                4096 + 6,
                "暂存树释放量对账"
            );
            assert!(!root.exists());
            let _ = std::fs::remove_dir_all(&local_src);
        });
    }

    /// 同服务器剪切粘贴的 move_entry（本机 sshd；不可用时静默跳过）：
    /// 文件跨目录移动（旧路径消失、内容保留）→ 撞名覆盖（rename_over 内容替换）
    /// → 目录整棵移动（旧根消失、子项可查）→ 跨服务器拒绝。
    #[test]
    fn sftp_move_entry_roundtrip() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过 SFTP 移动集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let cfg = session::ServerConfig {
            name: "it".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut g = match session::SftpSession::connect(&cfg).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let tag = std::process::id();
            let base = format!("/tmp/rdir-move-it-{tag}");
            let dir_a = format!("{base}/a");
            let dir_b = format!("{base}/b");
            let tree = format!("{dir_a}/tree");
            let tree_sub = format!("{tree}/sub");
            for d in [&base, &dir_a, &dir_b, &tree, &tree_sub] {
                g.mkdir(d).await.expect("建远端目录");
            }
            let local_src = std::env::temp_dir().join(format!("rdir-move-it-src-{tag}"));
            std::fs::create_dir_all(&local_src).unwrap();
            std::fs::write(local_src.join("f"), [7u8; 1024]).unwrap();
            g.upload(&local_src.join("f"), &format!("{dir_a}/m.txt"), |_, _| true)
                .await
                .expect("备源文件");
            std::fs::write(local_src.join("n"), "nested").unwrap();
            g.upload(
                &local_src.join("n"),
                &format!("{tree_sub}/n.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");

            let key = pool_key(&user, "127.0.0.1", 22);
            let mut pool = pool::SessionPool::default();
            pool.put(&key, g);
            let authority = format!("{user}@127.0.0.1");

            // 1) 文件跨目录移动：旧路径消失、新路径内容保留
            let moved = move_entry(
                &pool,
                &format!("sftp://{authority}{dir_a}/m.txt"),
                &format!("sftp://{authority}{dir_b}"),
                "m.txt",
            )
            .await
            .expect("文件移动成功");
            assert_eq!(moved, format!("sftp://{authority}{dir_b}/m.txt"));
            {
                let sess = get_session(&pool, &key).await.unwrap();
                let mut g = sess.lock().await;
                assert!(
                    g.stat(&format!("{dir_a}/m.txt")).await.is_err(),
                    "旧路径已不存在"
                );
                assert_eq!(g.stat(&format!("{dir_b}/m.txt")).await.unwrap().size, 1024);
            }

            // 2) 撞名移动 = rename_over 原子覆盖（内容替换为新源）
            std::fs::write(local_src.join("f"), [9u8; 10]).unwrap();
            {
                let sess = get_session(&pool, &key).await.unwrap();
                let mut g = sess.lock().await;
                g.upload(&local_src.join("f"), &format!("{dir_a}/m.txt"), |_, _| true)
                    .await
                    .expect("备第二个源");
            }
            move_entry(
                &pool,
                &format!("sftp://{authority}{dir_a}/m.txt"),
                &format!("sftp://{authority}{dir_b}"),
                "m.txt",
            )
            .await
            .expect("覆盖移动成功");
            {
                let sess = get_session(&pool, &key).await.unwrap();
                let mut g = sess.lock().await;
                assert_eq!(
                    g.stat(&format!("{dir_b}/m.txt")).await.unwrap().size,
                    10,
                    "目标内容被新源替换"
                );
            }

            // 3) 目录整棵移动：旧根消失、子项可查（本优化最大收益场景）
            move_entry(
                &pool,
                &format!("sftp://{authority}{tree}"),
                &format!("sftp://{authority}{dir_b}"),
                "tree",
            )
            .await
            .expect("目录移动成功");
            {
                let sess = get_session(&pool, &key).await.unwrap();
                let mut g = sess.lock().await;
                assert!(
                    g.stat(&format!("{dir_a}/tree")).await.is_err(),
                    "旧根已不存在"
                );
                let names: Vec<String> = g
                    .list_dir(&format!("{dir_b}/tree/sub"))
                    .await
                    .unwrap()
                    .into_iter()
                    .map(|(n, _)| n)
                    .collect();
                assert_eq!(names, vec!["n.txt".to_string()], "子项随整棵树移动");
            }

            // 4) 跨服务器（不同 pool_key）防御性拒绝
            let other = move_entry(
                &pool,
                &format!("sftp://other@127.0.0.1:22{dir_b}/m.txt"),
                &format!("sftp://{authority}{dir_b}"),
                "m.txt",
            )
            .await;
            assert!(other.is_err(), "跨服务器移动必须拒绝");

            // 清理远端
            let sess = get_session(&pool, &key).await.unwrap();
            let mut g = sess.lock().await;
            for f in [
                format!("{dir_b}/m.txt"),
                format!("{dir_b}/tree/sub/n.txt"),
                format!("{dir_a}/m.txt"),
            ] {
                let _ = g.remove(&f).await;
            }
            for d in [
                format!("{dir_b}/tree/sub"),
                format!("{dir_b}/tree"),
                dir_a.clone(),
                dir_b.clone(),
                base.clone(),
            ] {
                let _ = g.rmdir(&d).await;
            }
            let _ = std::fs::remove_dir_all(&local_src);
        });
    }

    /// ---- 粘贴冲突扫描（v0.48）：纯函数 + 本机 sshd 集成（不可用时静默跳过） ----

    /// 路径末段/父目录/建议名生成的纯函数契约（对齐本地 ops::suggest_name 风格）
    #[test]
    fn scan_pure_helpers() {
        assert_eq!(src_base_name("sftp://u@h:22/a/b/f.txt").unwrap(), "f.txt");
        assert_eq!(src_base_name("sftp://u@h:22/a/b/").unwrap(), "b");
        assert!(src_base_name("sftp://u@h:22/").is_err());
        assert_eq!(src_base_name("/tmp/x/name.ext").unwrap(), "name.ext");
        let taken: std::collections::HashSet<String> = ["f_1.txt".to_string()].into();
        assert_eq!(suggest_remote_name("f.txt", &taken), "f_2.txt");
        assert_eq!(suggest_remote_name("f.txt", &Default::default()), "f_1.txt");
        // 无扩展名（目录）与点开头文件（.bashrc）
        assert_eq!(suggest_remote_name("tree", &Default::default()), "tree_1");
        assert_eq!(
            suggest_remote_name(".bashrc", &Default::default()),
            ".bashrc_1"
        );
    }

    /// 目标远程同名冲突扫描：文件 vs 文件 / 类型冲突 / 目录合并下钻 / 无同名跳过 /
    /// 本地源条目混扫（本地→远程粘贴路径）。语义对齐本地 ops::scan_conflicts。
    #[test]
    fn sftp_scan_conflicts_roundtrip() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过 SFTP 冲突扫描集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let cfg = session::ServerConfig {
            name: "it".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut g = match session::SftpSession::connect(&cfg).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let tag = std::process::id();
            let base = format!("/tmp/rdir-scan-it-{tag}");
            let dir_a = format!("{base}/a");
            let dir_b = format!("{base}/b");
            for d in [
                &base,
                &dir_a,
                &dir_b,
                &format!("{dir_a}/tree"),
                &format!("{dir_a}/tree/sub"),
                &format!("{dir_a}/typeclash"),
                &format!("{dir_b}/tree"),
                &format!("{dir_b}/tree/sub"),
            ] {
                g.mkdir(d).await.expect("建远端目录");
            }
            let local_src = std::env::temp_dir().join(format!("rdir-scan-it-src-{tag}"));
            let _ = std::fs::remove_dir_all(&local_src);
            std::fs::create_dir_all(&local_src).unwrap();
            std::fs::write(local_src.join("f.txt"), "local").unwrap();
            std::fs::write(local_src.join("localonly.txt"), "unique").unwrap();
            let seed_local = |name: &str, bytes: &[u8]| {
                let tmp = local_src.join(format!("seed-{name}"));
                std::fs::write(&tmp, bytes).unwrap();
                tmp
            };
            g.upload(
                &seed_local("f", b"remote-src"),
                &format!("{dir_a}/f.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &seed_local("same", b"xx"),
                &format!("{dir_a}/same.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &seed_local("n", b"nested"),
                &format!("{dir_a}/tree/sub/n.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &seed_local("clash", b"d"),
                &format!("{dir_b}/typeclash"),
                |_, _| true,
            )
            .await
            .expect("备目标文件");
            g.upload(
                &seed_local("f2", b"dest"),
                &format!("{dir_b}/f.txt"),
                |_, _| true,
            )
            .await
            .expect("备目标文件");
            g.upload(
                &seed_local("n2", b"dest-n"),
                &format!("{dir_b}/tree/sub/n.txt"),
                |_, _| true,
            )
            .await
            .expect("备目标文件");

            let key = pool_key(&user, "127.0.0.1", 22);
            let mut pool = pool::SessionPool::default();
            pool.put(&key, g);
            let authority = format!("{user}@127.0.0.1");
            let pool = tokio::sync::Mutex::new(pool);

            let conflicts = scan_conflicts(
                &pool,
                &[
                    format!("sftp://{authority}{dir_a}/f.txt"),
                    format!("sftp://{authority}{dir_a}/same.txt"),
                    format!("sftp://{authority}{dir_a}/tree"),
                    format!("sftp://{authority}{dir_a}/typeclash"),
                    local_src.join("f.txt").to_string_lossy().to_string(),
                    local_src
                        .join("localonly.txt")
                        .to_string_lossy()
                        .to_string(),
                ],
                &format!("sftp://{authority}{dir_b}"),
            )
            .await
            .expect("扫描成功");

            let find = |src_suffix: &str| {
                conflicts
                    .iter()
                    .find(|c| c.src.ends_with(src_suffix))
                    .unwrap_or_else(|| panic!("缺冲突条目 {src_suffix}: {conflicts:?}"))
            };
            // 1) 文件 vs 文件：顶层冲突，建议名 f_1.txt
            let f = find("a/f.txt");
            assert_eq!(f.dest, format!("sftp://{authority}{dir_b}/f.txt"));
            assert_eq!(f.src_kind, "file");
            assert_eq!(f.dest_kind, "file");
            assert_eq!(f.suggest, "f_1.txt");
            // 2) 无同名不报冲突
            assert!(
                !conflicts.iter().any(|c| c.src.ends_with("same.txt")),
                "无同名不应报冲突: {conflicts:?}"
            );
            assert!(
                !conflicts.iter().any(|c| c.src.ends_with("localonly.txt")),
                "本地无同名不应报冲突: {conflicts:?}"
            );
            // 3) 目录合并：tree/ 本身报一条目录行（覆盖=合并），子目录 sub/ 不重复报，
            //    文件级 n.txt 报下钻行
            let tree = find("a/tree");
            assert_eq!(tree.dest, format!("sftp://{authority}{dir_b}/tree"));
            assert_eq!(tree.src_kind, "dir");
            assert_eq!(tree.dest_kind, "dir");
            assert_eq!(tree.suggest, "tree_1");
            assert!(
                !conflicts.iter().any(|c| c.src.ends_with("/a/tree/sub")),
                "子目录合并不重复报行: {conflicts:?}"
            );
            let n = find("tree/sub/n.txt");
            assert_eq!(n.dest, format!("sftp://{authority}{dir_b}/tree/sub/n.txt"));
            assert_eq!(n.suggest, "n_1.txt");
            // 4) 类型冲突：源目录 vs 目标同名文件
            let tc = find("a/typeclash");
            assert_eq!(tc.src_kind, "dir");
            assert_eq!(tc.dest_kind, "file");
            assert_eq!(tc.suggest, "typeclash_1");
            // 本地源文件冲突也在列（目录行 1 + 下钻行 1 + 顶层文件行 2 + 类型行 1，共 5 条）
            assert_eq!(conflicts.len(), 5, "应恰好 5 条冲突: {conflicts:?}");
            assert!(conflicts
                .iter()
                .any(|c| c.src == local_src.join("f.txt").to_string_lossy()));

            // 清理远端与本地
            let guard = pool.lock().await;
            let sess = get_session(&guard, &key).await.unwrap();
            let mut g = sess.lock().await;
            for f in [
                format!("{dir_a}/f.txt"),
                format!("{dir_a}/same.txt"),
                format!("{dir_a}/tree/sub/n.txt"),
                format!("{dir_b}/f.txt"),
                format!("{dir_b}/tree/sub/n.txt"),
                format!("{dir_b}/typeclash"),
            ] {
                let _ = g.remove(&f).await;
            }
            for d in [
                format!("{dir_a}/tree/sub"),
                format!("{dir_a}/tree"),
                format!("{dir_a}/typeclash"),
                format!("{dir_b}/tree/sub"),
                format!("{dir_b}/tree"),
                dir_a.clone(),
                dir_b.clone(),
                base.clone(),
            ] {
                let _ = g.rmdir(&d).await;
            }
            let _ = std::fs::remove_dir_all(&local_src);
        });
    }
    /// 「远程 → 本地」同名冲突扫描 + 改名/类型覆盖落盘（本机 sshd；不可用时跳过）：
    /// 文件 vs 文件、目录合并下钻、类型冲突、无同名跳过、名称清洗后撞名；随后用
    /// download_to_as 验证「改名」落点与「覆盖」类型冲突（文件 ↔ 目录）替换。
    #[test]
    fn sftp_scan_download_conflicts_roundtrip() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过下载冲突扫描集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let cfg = session::ServerConfig {
            name: "it".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut g = match session::SftpSession::connect(&cfg).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let tag = std::process::id();
            let base = format!("/tmp/rdir-dl-scan-it-{tag}");
            let src = format!("{base}/src");
            let tree_sub = format!("{src}/tree/sub");
            let typeclash = format!("{src}/typeclash");
            for d in [&base, &src, &format!("{src}/tree"), &tree_sub, &typeclash] {
                g.mkdir(d).await.expect("建远端目录");
            }
            let local_src = std::env::temp_dir().join(format!("rdir-dl-scan-it-src-{tag}"));
            let dest_dir = std::env::temp_dir().join(format!("rdir-dl-scan-it-dest-{tag}"));
            let _ = std::fs::remove_dir_all(&local_src);
            let _ = std::fs::remove_dir_all(&dest_dir);
            std::fs::create_dir_all(&local_src).unwrap();
            std::fs::create_dir_all(dest_dir.join("tree/sub")).unwrap();
            let seed = |name: &str, bytes: &[u8]| {
                let tmp = local_src.join(format!("seed-{name}"));
                std::fs::write(&tmp, bytes).unwrap();
                tmp
            };
            g.upload(&seed("f", b"remote-f"), &format!("{src}/f.txt"), |_, _| {
                true
            })
            .await
            .expect("备源文件");
            g.upload(
                &seed("same", b"same"),
                &format!("{src}/same.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &seed("n", b"remote-n"),
                &format!("{tree_sub}/n.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &seed("c", b"remote-c"),
                &format!("{typeclash}/child.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");
            g.upload(
                &seed("space", b"remote-space"),
                &format!("{src}/a b.txt"),
                |_, _| true,
            )
            .await
            .expect("备源文件");

            // 本地目标：f.txt（文件）/ tree/sub/n.txt（文件）/ typeclash（文件）/
            // a_b.txt（远程 "a b.txt" 清洗后的同名）；same.txt 不存在。
            std::fs::write(dest_dir.join("f.txt"), "local-f").unwrap();
            std::fs::write(dest_dir.join("tree/sub/n.txt"), "local-n").unwrap();
            std::fs::write(dest_dir.join("typeclash"), "local-file").unwrap();
            std::fs::write(dest_dir.join("a_b.txt"), "local-space").unwrap();

            let key = pool_key(&user, "127.0.0.1", 22);
            let mut pool = pool::SessionPool::default();
            pool.put(&key, g);
            let authority = format!("{user}@127.0.0.1");
            let pool = tokio::sync::Mutex::new(pool);
            let dest_str = dest_dir.to_string_lossy().to_string();

            let conflicts = scan_download_conflicts(
                &pool,
                &[
                    format!("sftp://{authority}{src}/f.txt"),
                    format!("sftp://{authority}{src}/same.txt"),
                    format!("sftp://{authority}{src}/tree"),
                    format!("sftp://{authority}{src}/typeclash"),
                    format!("sftp://{authority}{src}/a b.txt"),
                ],
                &dest_str,
            )
            .await
            .expect("扫描成功");

            let find = |src_suffix: &str| {
                conflicts
                    .iter()
                    .find(|c| c.src.ends_with(src_suffix))
                    .unwrap_or_else(|| panic!("缺冲突条目 {src_suffix}: {conflicts:?}"))
            };
            let f = find("/src/f.txt");
            assert_eq!(f.dest, dest_dir.join("f.txt").to_string_lossy());
            assert_eq!(f.src_kind, "file");
            assert_eq!(f.dest_kind, "file");
            assert_eq!(f.suggest, "f_1.txt");
            assert!(
                !conflicts.iter().any(|c| c.src.ends_with("same.txt")),
                "本地无同名不应报冲突: {conflicts:?}"
            );
            let tree = find("/src/tree");
            assert_eq!(tree.dest, dest_dir.join("tree").to_string_lossy());
            assert_eq!(tree.src_kind, "dir");
            assert_eq!(tree.dest_kind, "dir");
            assert_eq!(tree.suggest, "tree_1");
            let n = find("tree/sub/n.txt");
            assert_eq!(n.dest, dest_dir.join("tree/sub/n.txt").to_string_lossy());
            assert_eq!(n.suggest, "n_1.txt");
            let tc = find("/src/typeclash");
            assert_eq!(tc.src_kind, "dir");
            assert_eq!(tc.dest_kind, "file");
            let sp = find("/src/a b.txt");
            assert_eq!(sp.dest, dest_dir.join("a_b.txt").to_string_lossy());
            assert_eq!(sp.suggest, "a_b_1.txt");

            // 改名：显式落点名保留空格/中文，不再自动加序号
            let renamed = download_to_as(
                &*pool.lock().await,
                &dest_str,
                &format!("sftp://{authority}{src}/f.txt"),
                Some("重命名 文件.txt"),
                false,
                NameMode::Sanitized,
                &mut |_ev: XferEvent| true,
            )
            .await
            .expect("改名下载成功");
            assert_eq!(renamed, dest_dir.join("重命名 文件.txt").to_string_lossy());
            assert_eq!(std::fs::read(&renamed).unwrap(), b"remote-f");

            // 覆盖类型冲突：远程目录 vs 本地同名文件 → 先删本地文件再递归建目录
            download_to_as(
                &*pool.lock().await,
                &dest_str,
                &format!("sftp://{authority}{src}/typeclash"),
                None,
                true,
                NameMode::Sanitized,
                &mut |_ev: XferEvent| true,
            )
            .await
            .expect("类型覆盖下载成功");
            assert!(dest_dir.join("typeclash").is_dir());
            assert_eq!(
                std::fs::read(dest_dir.join("typeclash/child.txt")).unwrap(),
                b"remote-c"
            );

            // 清理远端与本地
            let guard = pool.lock().await;
            let sess = get_session(&guard, &key).await.unwrap();
            let mut g = sess.lock().await;
            for f in [
                format!("{src}/f.txt"),
                format!("{src}/same.txt"),
                format!("{src}/a b.txt"),
                format!("{tree_sub}/n.txt"),
                format!("{typeclash}/child.txt"),
            ] {
                let _ = g.remove(&f).await;
            }
            for d in [
                tree_sub.clone(),
                format!("{src}/tree"),
                typeclash.clone(),
                src.clone(),
                base.clone(),
            ] {
                let _ = g.rmdir(&d).await;
            }
            drop(g);
            let _ = std::fs::remove_dir_all(&local_src);
            let _ = std::fs::remove_dir_all(&dest_dir);
        });
    }

    /// GBK 文件名全链路（本机 sshd）：远端按原始字节注入 GBK 编码的中文文件名，
    /// list_dir 解码出正确展示名（GB18030），stat/remove/rename 按会话内 raw
    /// 路径登记用原始字节操作成功。此前 parse_name 走 from_utf8_lossy，GBK 名
    /// 变成 U+FFFD 串，删除时按 EF BF BD 编码发回 → 「文件不存在」。
    #[test]
    fn sftp_gbk_name_list_stat_remove() {
        if !localhost_sshd_available() {
            eprintln!("[skip] 本机 sshd 不可用，跳过 GBK 文件名集成用例");
            return;
        }
        let user = std::env::var("USER").unwrap_or_else(|_| "root".into());
        let cfg = session::ServerConfig {
            name: "gbk".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth: session::AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let rt = tokio::runtime::Runtime::new().expect("async runtime");
        rt.block_on(async {
            let mut g = match session::SftpSession::connect(&cfg).await {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("[skip] SFTP 连接失败（{e}），跳过集成用例");
                    return;
                }
            };
            let base = format!("/tmp/rdir-gbk-{}", std::process::id());
            let _ = g.rmdir(&base).await; // 上轮残留（仅空目录）
            let _ = g.mkdir(&base).await;

            // 按原始字节注入 GBK 编码的中文文件名 + 一个常规 UTF-8 名对照
            let (gbk, _, had_err) = encoding_rs::GB18030.encode("中文文档.txt");
            assert!(!had_err);
            let mut gbk_full = base.clone().into_bytes();
            gbk_full.push(b'/');
            gbk_full.extend_from_slice(&gbk);
            g.touch_raw_for_test(&gbk_full)
                .await
                .expect("注入 GBK 名文件");
            g.touch(&format!("{base}/utf8.txt"))
                .await
                .expect("注入 UTF-8 名文件");

            // 1) list_dir：GBK 名解码为正确展示名（不再是 U+FFFD 串）
            let entries = g.list_dir(&base).await.expect("列目录");
            let names: Vec<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
            assert!(names.contains(&"中文文档.txt"), "实际条目: {names:?}");
            assert!(names.contains(&"utf8.txt"));

            // 2) stat / remove 按展示路径走 raw 登记成功（修复点：此前删除报不存在）
            let child = format!("{base}/中文文档.txt");
            let a = g.stat(&child).await.expect("GBK 名 stat");
            assert_eq!(a.size, 0);
            g.remove(&child).await.expect("GBK 名删除");

            // 3) 重新注入后走 rename：展示路径 → 新名，同样按原始字节操作
            g.touch_raw_for_test(&gbk_full).await.expect("再次注入");
            g.rename(&child, &format!("{base}/改名后.txt"))
                .await
                .expect("GBK 名改名");
            let names: Vec<String> = g
                .list_dir(&base)
                .await
                .expect("列目录")
                .into_iter()
                .map(|(n, _)| n)
                .collect();
            assert!(
                names.iter().any(|n| n == "改名后.txt"),
                "实际条目: {names:?}"
            );
            assert!(!names.iter().any(|n| n == "中文文档.txt"));

            // 清理
            let _ = g.remove(&format!("{base}/utf8.txt")).await;
            let _ = g.remove(&format!("{base}/改名后.txt")).await;
            let _ = g.rmdir(&base).await;
        });
    }
}
