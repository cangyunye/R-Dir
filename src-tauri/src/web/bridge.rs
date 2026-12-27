//! web 命令桥：POST /api/invoke 的分发表（首批 = 浏览/持久化/缩略图/预览）。
//!
//! 设计对齐：参数键名与前端 api.ts 的 camelCase 一致（等价于 Tauri 的
//! snake_case → camelCase 映射）；错误串沿用后端 `CODE|详情` 契约，前端
//! terr() 原样翻译；返回值 serde 序列化后与 tauri invoke 的 data 同构。
//!
//! 与 #[tauri::command] 的关系：持久化类命令（session/prefs/favorites/iconpos）
//! 在 lib.rs 中是「路径解析 + json_store 读写」薄包装，此处以 WebCtx 自己的
//! 目录镜像同一逻辑；纯逻辑类（fs_ops/themes/preview/thumbs/volumes/sizestat）
//! 直接复用模块函数。后续批次按需扩表（写操作、SFTP、搜索等）。
//!
//! 未收录命令统一返回 `WEB_UNSUPPORTED|...`——前端可见的明确降级信号，
//! 而非静默失败。

use serde::de::DeserializeOwned;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

/// web 运行时上下文（serve 构建一次，全部命令共享）
pub struct WebCtx {
    /// 与 GUI 同构的应用状态（SFTP 池/NFS 句柄/取消旗标/插件注册表）
    pub state: crate::AppState,
    /// 事件出口（WebEmitter；进度/变更事件经 WS 下发）
    pub sink: crate::events::EventSink,
    /// WebEmitter 持有者（WS 连接 subscribe 用）
    pub emitter: Arc<crate::events::WebEmitter>,
    /// 配置目录（session/prefs/favorites/themes/plugins 等落点）
    pub config_dir: PathBuf,
    /// 应用数据目录（thumbs/icon-positions 等缓存落点）
    pub data_dir: PathBuf,
    /// 访问令牌（cookie 交换与校验）
    pub token: String,
    /// 只读模式（首批桥无写类命令；后续批次接入时按此拒绝）
    pub read_only: bool,
}

/// 从 args 提取必填参数（键名 = 前端 camelCase）
fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T, String> {
    let v = args
        .get(key)
        .cloned()
        .ok_or_else(|| format!("ARG_MISSING|缺少参数 {key}"))?;
    serde_json::from_value(v).map_err(|e| format!("ARG_TYPE|参数 {key} 不合法：{e}"))
}

/// 从 args 提取可空参数：缺失或 null → None（前端对 Option 参数恒传 null 占位）
fn opt_arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<Option<T>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => Ok(Some(
            T::deserialize(v.clone()).map_err(|e| format!("ARG_TYPE|参数 {key} 不合法：{e}"))?,
        )),
    }
}

/// Result → Value（None → null；与 tauri invoke 的 Option 序列化一致）
fn val<T: serde::Serialize>(r: Result<T, String>) -> Result<Value, String> {
    r.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 命令读写标记的展开（宏内辅助）
macro_rules! web_flag {
    (write) => {
        true
    };
    (read) => {
        false
    };
}

/// 声明式分发表：单一来源同时生成 dispatch、命令清单与写类判定。
/// 新增桥接命令 = 加一行 `名称 => 处理函数 @ write` 或 `@ read`——**写标记与
/// 登记强制同时表态**：旧实现写类命令靠手维护独立清单，新增命令忘登记 =
/// 只读模式出现写通道，这个漂移面由宏消灭。
/// 口径 = 修改被浏览的文件系统（本地或远端）、写服务端用户指定路径（导出类）、
/// 改动服务器凭据库（保存/导入/删除/分组/主密钥——v0.50 评审纳入只读门禁）；
/// 缓存与配置类写入不算（@read）：缩略图缓存、sftp_download 落临时目录
/// （远程预览/打开的前置步骤）、session/prefs/theme/插件开关/索引配置等
/// 应用自身配置，只读模式下照常工作。
macro_rules! web_commands {
    ( $( $name:literal => $handler:ident @ $flag:ident ),* $(,)? ) => {
        /// 命令是否写类（由分发表标记生成，与登记同源无漂移）
        pub fn is_write_command(cmd: &str) -> bool {
            match cmd {
                $( $name => web_flag!($flag), )*
                _ => false,
            }
        }
        pub async fn dispatch(
            ctx: &WebCtx,
            cmd: &str,
            args: &Value,
        ) -> Result<Value, String> {
            // 服务端只读门禁：写类命令在进入处理函数前拒绝
            if ctx.read_only && is_write_command(cmd) {
                return Err("READ_ONLY|只读模式拒绝写操作".into());
            }
            match cmd {
                $( $name => $handler(ctx, args).await, )*
                _ => Err(format!("WEB_UNSUPPORTED|命令 {cmd} 未在 web 模式提供")),
            }
        }
        /// 已桥接命令清单（诊断/未来 /api/caps 用）
        pub const COMMANDS: &[&str] = &[ $( $name ),* ];
    };
}

// ==================== 处理函数 ====================

async fn c_get_home_dir(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "无法获取主目录".to_string()))
}

async fn c_get_volumes(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(Ok(crate::volumes::list_volumes()))
}

async fn c_get_quick_access(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(Ok(crate::volumes::quick_access()))
}

/// 镜像 lib.rs parent_dir（本地 + http autoindex；根返回自身）
async fn c_parent_dir(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    if path.starts_with("http://") || path.starts_with("https://") {
        return val(Ok(
            crate::http_autoindex::parent_http_url(&path).unwrap_or(path)
        ));
    }
    let p = std::path::Path::new(&path);
    match p.parent() {
        Some(parent) if parent.as_os_str() != p.as_os_str() => {
            val(Ok(parent.to_string_lossy().to_string()))
        }
        _ => val(Ok(path)),
    }
}

/// 全后端路由（smb/sftp/nfs/http/local），与 GUI list_dir 共用 list_side
async fn c_list_dir(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    val(crate::list_side(&ctx.state, &path).await)
}

async fn c_resolve_path(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let input: String = arg(args, "input")?;
    let cwd: String = arg(args, "cwd")?;
    val(Ok(crate::fs_ops::resolve_path(&input, &cwd)))
}

async fn c_complete_path(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let input: String = arg(args, "input")?;
    let cwd: String = arg(args, "cwd")?;
    tokio::task::spawn_blocking(move || crate::fs_ops::complete_path(&input, &cwd))
        .await
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 条目类型探测：全后端路由（与 GUI stat_path 共用 stat_path_core）
async fn c_stat_path(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    val(crate::stat_path_core(&ctx.state, path).await)
}

/// 镜像 lib.rs stat_paths（批量，等长 kind 列表）
async fn c_stat_paths(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let kinds: Vec<String> = paths
        .into_iter()
        .map(|p| match std::fs::metadata(&p) {
            Ok(m) if m.is_dir() => "dir".to_string(),
            Ok(m) if m.file_type().is_symlink() => "symlink".to_string(),
            Ok(_) => "file".to_string(),
            Err(_) => "missing".to_string(),
        })
        .collect();
    val(Ok(kinds))
}

async fn c_stat_entry(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    tokio::task::spawn_blocking(move || crate::fs_ops::stat_entry(&path))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_fs_watch_set(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dirs: Vec<String> = arg(args, "dirs")?;
    crate::fs_watch::fs_watch_set(dirs);
    Ok(Value::Null)
}

// ---- 会话 / 收藏夹 / 偏好（镜像 lib.rs 同名命令：路径换 WebCtx 目录） ----

async fn c_session_load(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let path = ctx.config_dir.join("session.json");
    tokio::task::spawn_blocking(move || {
        crate::json_store::read_json::<crate::SessionLayout>(&path, "读取会话失败", "解析会话失败")
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_session_save(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let layout: crate::SessionLayout = arg(args, "layout")?;
    let path = ctx.config_dir.join("session.json");
    tokio::task::spawn_blocking(move || {
        let json = serde_json::to_string_pretty(&layout).map_err(|e| e.to_string())?;
        crate::json_store::write_atomic(&path, &json, "写入会话失败", "保存会话失败")
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|_| Value::Null)
}

async fn c_session_clear(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let path = ctx.config_dir.join("session.json");
    tokio::task::spawn_blocking(move || match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        // 文件不存在时静默成功（镜像 lib.rs session_clear）
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("清除会话失败：{e}")),
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|_| Value::Null)
}

async fn c_favorites_load(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let path = ctx.config_dir.join("favorites.json");
    tokio::task::spawn_blocking(move || {
        crate::json_store::read_json::<crate::FavoritesFile>(
            &path,
            "读取收藏夹失败",
            "解析收藏夹失败",
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_favorites_save(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let items: Vec<crate::TabFavorite> = arg(args, "items")?;
    let path = ctx.config_dir.join("favorites.json");
    tokio::task::spawn_blocking(move || {
        let file = crate::FavoritesFile { version: 1, items };
        let json = serde_json::to_string_pretty(&file).map_err(|e| e.to_string())?;
        crate::json_store::write_atomic(&path, &json, "写入收藏夹失败", "保存收藏夹失败")
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|_| Value::Null)
}

async fn c_prefs_load(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let path = ctx.config_dir.join("prefs.json");
    tokio::task::spawn_blocking(move || {
        Ok(
            crate::json_store::read_json::<Value>(&path, "读取配置失败", "解析配置失败")?
                .unwrap_or_else(|| Value::Object(serde_json::Map::new())),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn c_prefs_save(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let value: Value = arg(args, "value")?;
    let path = ctx.config_dir.join("prefs.json");
    tokio::task::spawn_blocking(move || {
        let json = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
        crate::json_store::write_atomic(&path, &json, "写入配置失败", "保存配置失败")
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|_| Value::Null)
}

// ---- 图标位置 / 主题 / 插件 / 缩略图 / 预览 ----

async fn c_icon_positions_load(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let path = ctx.data_dir.join("icon-positions.json");
    tokio::task::spawn_blocking(move || {
        let raw = match std::fs::read_to_string(&path) {
            Ok(s) => s,
            Err(_) => return Ok(Value::Object(serde_json::Map::new())),
        };
        match serde_json::from_str::<Value>(&raw) {
            Ok(v @ Value::Object(_)) => Ok(v),
            _ => Ok(Value::Object(serde_json::Map::new())),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn c_icon_positions_save(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let positions: Value = arg(args, "positions")?;
    if !positions.is_object() {
        return Err("位置表格式错误".to_string());
    }
    let dir = ctx.data_dir.clone();
    tokio::task::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录: {e}"))?;
        let path = dir.join("icon-positions.json");
        let body = serde_json::to_string_pretty(&positions).map_err(|e| e.to_string())?;
        crate::json_store::write_atomic(&path, &body, "写入失败", "保存失败")
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|_| Value::Null)
}

/// 镜像 lib.rs themes_list（THEMES_DIR = config_dir/themes）
async fn c_themes_list(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let dir = ctx.config_dir.join("themes");
    tokio::task::spawn_blocking(move || crate::themes::list_in(&dir))
        .await
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs list_plugins（web 首批不桥接 NFS 伴生进程安装链路 → installed=false，
/// 已安装机器的 NFS 入口在 web 模式隐藏，属可接受降级）
async fn c_list_plugins(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let map = ctx.state.plugins.enabled.lock().unwrap().clone();
    val(Ok(crate::plugins::builtin_plugins(&map, false)))
}

/// 镜像 lib.rs git_status_brief（GUI 与 web 同走 gitinfo 核心，插件门禁同源）
async fn c_git_status_brief(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::status_brief_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_branch_list
async fn c_git_branch_list(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::branches_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_checkout_branch（切换分支写工作树 → @ write，--read-only 服务端拒绝）
async fn c_git_checkout_branch(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let branch: String = arg(args, "branch")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::checkout_core(enabled, &dir, &branch))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

// ---- v0.54 功能补全（读 4 条 @ read；写 6 条 @ write，--read-only 服务端拒绝） ----

/// 镜像 lib.rs git_log（提交历史分页）
async fn c_git_log(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let file: Option<String> = opt_arg(args, "file")?;
    let skip: u32 = opt_arg(args, "skip")?.unwrap_or(0);
    let limit: u32 = opt_arg(args, "limit")?.unwrap_or(200);
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || {
        crate::gitinfo::log_core(enabled, &dir, file.as_deref(), skip, limit)
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_commit_changes
async fn c_git_commit_changes(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let commit: String = arg(args, "commit")?;
    let against_worktree: bool = arg(args, "againstWorktree")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || {
        crate::gitinfo::commit_changes_core(enabled, &dir, &commit, against_worktree)
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_file_diff（unified diff 文本）
async fn c_git_file_diff(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let from: String = arg(args, "from")?;
    let to: Option<String> = opt_arg(args, "to")?;
    let file: Option<String> = opt_arg(args, "file")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || {
        crate::gitinfo::file_diff_core(enabled, &dir, &from, to.as_deref(), file.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_status_full（工作区完整状态）
async fn c_git_status_full(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::status_full_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_status_dir（目录级状态，路径相对所浏览目录）
async fn c_git_status_dir(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::status_dir_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_pull（网络写操作 → @ write）
async fn c_git_pull(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::pull_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_push（setUpstream 缺省 false；true = `push -u` 首推建上游）
async fn c_git_push(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let set_upstream: bool = opt_arg(args, "setUpstream")?.unwrap_or(false);
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::push_core(enabled, &dir, set_upstream))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_fetch（v0.66 Git 视图；web 无流式，完成时一次性返回）
async fn c_git_fetch(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::fetch_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_repo_info（仓库概览：分支详情 / 标签 / 远端 / 待推送）
async fn c_git_repo_info(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::repo_info_core(enabled, &dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_create_branch（新建分支并切换 → 写工作树 → @ write）
async fn c_git_create_branch(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let name: String = arg(args, "name")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::create_branch_core(enabled, &dir, &name))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

/// 镜像 lib.rs git_numstat（单文件增删行数）
async fn c_git_numstat(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let commit: Option<String> = opt_arg(args, "commit")?;
    let against_worktree: bool = opt_arg(args, "againstWorktree")?.unwrap_or(false);
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || {
        crate::gitinfo::numstat_core(enabled, &dir, commit.as_deref(), against_worktree)
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_untracked_diff（未跟踪文件的新增内容 diff）
async fn c_git_untracked_diff(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let file: String = arg(args, "file")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::untracked_diff_core(enabled, &dir, &file))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs git_file_fetch_restore（fetch + checkout 上游恢复单文件）
async fn c_git_file_fetch_restore(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let file: String = arg(args, "file")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || {
        crate::gitinfo::file_fetch_restore_core(enabled, &dir, &file)
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|_| Value::Null)
}

/// 镜像 lib.rs git_restore_head（强制恢复 HEAD，覆盖未提交修改）
async fn c_git_restore_head(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let paths: Vec<String> = arg(args, "paths")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::restore_head_core(enabled, &dir, &paths))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

/// 镜像 lib.rs git_stage（暂存/取消暂存）
async fn c_git_stage(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let paths: Vec<String> = arg(args, "paths")?;
    let unstage: bool = arg(args, "unstage")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::stage_core(enabled, &dir, &paths, unstage))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

/// 镜像 lib.rs git_commit（提交已暂存内容）
async fn c_git_commit(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let message: String = arg(args, "message")?;
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "git");
    tokio::task::spawn_blocking(move || crate::gitinfo::commit_core(enabled, &dir, &message))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs plugins_check_updates（纯网络读 + 本地 install.json 读 → @ read；
/// 实际安装动作仍走 NFS 伴生插件族豁免清单，web 不提供）
async fn c_plugins_check_updates(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    let config_dir = ctx.config_dir.clone();
    tokio::task::spawn_blocking(move || crate::plugin_registry::check_updates_in(&config_dir))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs paths::is_portable_mode（web 服务恒为非便携）
async fn c_is_portable_mode(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Ok(serde_json::Value::Bool(
        crate::paths::portable_data_root().is_some(),
    ))
}

async fn c_thumb_get(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let size: u32 = arg(args, "size")?;
    crate::thumbs::thumb_get_in(ctx.data_dir.join("thumbs"), path, size)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_preview_data(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    crate::preview::preview_data(path)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_probe_local_file(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    crate::preview::probe_local_file(path)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_sheet_info(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    crate::sheet_preview::sheet_info(path)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_sheet_read(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let sheet: String = arg(args, "sheet")?;
    let rowStart: u32 = arg(args, "rowStart")?;
    let rowEnd: u32 = arg(args, "rowEnd")?;
    let maxCols: u32 = arg(args, "maxCols")?;
    crate::sheet_preview::sheet_read(path, sheet, rowStart, rowEnd, maxCols)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_sheet_search(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let sheet: Option<String> = opt_arg(args, "sheet")?;
    let scope: Option<String> = opt_arg(args, "scope")?;
    let query: String = arg(args, "query")?;
    let maxHits: Option<u32> = opt_arg(args, "maxHits")?;
    let budgetBytes: Option<u64> = opt_arg(args, "budgetBytes")?;
    crate::sheet_preview::sheet_search(path, sheet, scope, query, maxHits, budgetBytes)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_xml_outline(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    crate::xml_preview::xml_outline(path)
        .await
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_native_icon_get(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let ext: String = arg(args, "ext")?;
    let path: Option<String> = arg(args, "path")?;
    let size: u32 = arg(args, "size")?;
    let dir = ctx.data_dir.join("icons");
    tauri::async_runtime::spawn_blocking(move || {
        serde_json::to_value(crate::native_icon::native_icon_get_in(
            dir,
            &ext,
            path.as_deref(),
            size,
        ))
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 镜像 lib.rs compute_size（取消旗标 + sink 进度事件与 GUI 同构）
async fn c_compute_size(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    let paths: Vec<String> = arg(args, "paths")?;
    let flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    ctx.state
        .size_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_for_task = id.clone();
    let sink = ctx.sink.clone();
    let result = tokio::task::spawn_blocking(move || {
        crate::sizestat::compute(&id_for_task, &paths, &flag, |p| {
            sink.emit("size-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string());
    ctx.state.size_cancels.lock().unwrap().remove(&id);
    val(result)
}

async fn c_cancel_size(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    if let Some(flag) = ctx.state.size_cancels.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(Value::Null)
}

// ==================== 写类命令（复制/移动/删除/改名/新建/压缩/解压） ====================
// 均镜像 lib.rs 同名命令语义：transfer_cancels 取消旗标 + sink 进度/收尾帧，
// 前端进度条与取消按钮经 WS 同帧工作。

/// 注册可取消传输（镜像 lib.rs register_transfer_cancel；prefix 供前端取消路由判别）
fn register_transfer_cancel(
    ctx: &WebCtx,
    prefix: &str,
) -> (String, Arc<std::sync::atomic::AtomicBool>) {
    let id = format!("{prefix}{}", crate::next_transfer_id());
    let flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    ctx.state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    (id, flag)
}

/// 镜像 lib.rs copy_entries / move_entries：同构进度回调 + 收尾帧，仅 phase 与
/// 回调产出不同（copy → Vec<String> 创建路径；move → (源,目标) 对）。
async fn run_local_transfer(
    ctx: &WebCtx,
    phase: &str,
    paths: Vec<String>,
    dest: String,
    plan: Option<std::collections::HashMap<String, crate::ops::Resolution>>,
) -> Result<Value, String> {
    let (id, flag) = register_transfer_cancel(ctx, "");
    let id_task = id.clone();
    let sink = ctx.sink.clone();
    let phase_owned = phase.to_string();
    let result = tokio::task::spawn_blocking(move || {
        let n = paths.len();
        let mut done_entries = 0usize;
        let mut label = String::from("复制中…");
        let mut file_done = 0u64;
        let mut file_total = 0u64;
        let mut throttle = crate::progress::Throttle::new();
        let cb = &mut |ev: crate::ops::CbEvent| -> bool {
            if flag.load(Ordering::Relaxed) {
                return false;
            }
            match ev {
                crate::ops::CbEvent::Start(name) => {
                    label = name.to_string();
                    file_done = 0;
                    file_total = 0;
                    throttle.reset();
                }
                crate::ops::CbEvent::Bytes(done, total) => {
                    file_done = done;
                    file_total = total;
                    // 中间帧限频；每个文件的最后一帧随 EntryDone 立即发出
                    if !throttle.ready() {
                        return true;
                    }
                }
                crate::ops::CbEvent::EntryDone => done_entries += 1,
            }
            let mut p = crate::progress::TransferProgress::start(&phase_owned, &label, n);
            p.done_files = done_entries;
            p.file_done = file_done;
            p.file_total = file_total;
            p.id = Some(id_task.clone());
            crate::progress::emit(&sink, &p);
            true
        };
        // 四种形态返回类型不同（Vec<String> / Vec<(String,String)>），统一序列化后走同一收尾帧
        let r: Result<Value, String> = match (phase_owned.as_str(), plan) {
            ("copy", None) => crate::ops::copy_entries(&paths, &dest, cb)
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            ("move", None) => crate::ops::move_entries(&paths, &dest, cb)
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
            ("copy", Some(resolutions)) => {
                crate::ops::copy_entries_plan(&paths, &dest, &resolutions, cb)
                    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
            }
            ("move", Some(resolutions)) => {
                crate::ops::move_entries_plan(&paths, &dest, &resolutions, cb)
                    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
            }
            _ => unreachable!("phase 恒为 copy/move"),
        };
        crate::emit_transfer_end(&sink, &phase_owned, &id_task, n, &r);
        r
    })
    .await
    .map_err(|e| e.to_string())?;
    ctx.state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

async fn c_copy_entries(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    run_local_transfer(ctx, "copy", paths, dest, None).await
}

async fn c_move_entries(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    run_local_transfer(ctx, "move", paths, dest, None).await
}

async fn c_copy_entries_plan(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    let resolutions = arg(args, "resolutions")?;
    run_local_transfer(ctx, "copy", paths, dest, Some(resolutions)).await
}

async fn c_move_entries_plan(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    let resolutions = arg(args, "resolutions")?;
    run_local_transfer(ctx, "move", paths, dest, Some(resolutions)).await
}

async fn c_scan_conflicts(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    tokio::task::spawn_blocking(move || crate::ops::scan_conflicts(&paths, &dest))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_scan_dir_duplicates(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    tokio::task::spawn_blocking(move || crate::ops::scan_dir_duplicates(&paths, &dest))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_rename_entry(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let new_name: String = arg(args, "newName")?;
    tokio::task::spawn_blocking(move || crate::ops::rename_entry(&path, &new_name))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_delete_entries(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    tokio::task::spawn_blocking(move || crate::ops::delete_entries(&paths))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

async fn c_permanent_delete_entries(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    tokio::task::spawn_blocking(move || crate::ops::permanent_delete_entries(&paths))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

async fn c_restore_from_trash(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    tokio::task::spawn_blocking(move || crate::ops::restore_from_trash(&paths))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_create_dir(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let parent: String = arg(args, "parent")?;
    let name: String = arg(args, "name")?;
    tokio::task::spawn_blocking(move || crate::ops::create_dir(&parent, &name))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_create_file(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let parent: String = arg(args, "parent")?;
    let name: String = arg(args, "name")?;
    tokio::task::spawn_blocking(move || crate::ops::create_file(&parent, &name))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_cancel_transfer(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    if let Some(flag) = ctx.state.transfer_cancels.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(Value::Null)
}

/// 镜像 lib.rs compress_items（无取消链路，进度/收尾帧在 blocking 内发出）
async fn c_compress_items(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let target_dir: String = arg(args, "targetDir")?;
    let format: String = arg(args, "format")?;
    let sink = ctx.sink.clone();
    tokio::task::spawn_blocking(move || {
        crate::compress::compress_items_blocking(&sink, paths, target_dir, format)
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs extract_archive（取消旗标 + NEED_PASSWORD 密码重试契约原样透传）
async fn c_extract_archive(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let target_dir: String = arg(args, "targetDir")?;
    let mode: Option<String> = opt_arg(args, "mode")?;
    let password: Option<String> = opt_arg(args, "password")?;
    let overwrite: Option<bool> = opt_arg(args, "overwrite")?;
    let only: Option<Vec<String>> = opt_arg(args, "only")?;
    let (id, flag) = register_transfer_cancel(ctx, "");
    let id_task = id.clone();
    let sink = ctx.sink.clone();
    let result = tokio::task::spawn_blocking(move || {
        crate::extract::run_extract(
            &sink,
            &id_task,
            &flag,
            &path,
            &target_dir,
            mode.as_deref().unwrap_or("smart"),
            password.as_deref(),
            overwrite.unwrap_or(false),
            only.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    ctx.state.transfer_cancels.lock().unwrap().remove(&id);
    result.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

// ==================== 压缩包查看插件（v0.54；门禁同 gitinfo 范式） ====================

async fn c_zip_list(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "archive");
    let path: String = arg(args, "path")?;
    let dir: Option<String> = opt_arg(args, "dir")?;
    let password: Option<String> = opt_arg(args, "password")?;
    tokio::task::spawn_blocking(move || {
        crate::archive::zip_list_core(
            enabled,
            &path,
            dir.as_deref().unwrap_or(""),
            password.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_zip_read_file(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "archive");
    let path: String = arg(args, "path")?;
    let index: usize = arg(args, "index")?;
    let password: Option<String> = opt_arg(args, "password")?;
    tokio::task::spawn_blocking(move || {
        crate::archive::zip_read_file_core(enabled, &path, index, password.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_zip_delete_entries(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "archive");
    let path: String = arg(args, "path")?;
    let names: Vec<String> = arg(args, "names")?;
    let password: Option<String> = opt_arg(args, "password")?;
    let (id, flag) = register_transfer_cancel(ctx, "");
    let id_task = id.clone();
    let sink = ctx.sink.clone();
    let result = tokio::task::spawn_blocking(move || {
        crate::archive::zip_delete_core(
            enabled,
            Some(&sink),
            &id_task,
            &flag,
            &path,
            &names,
            password.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    ctx.state.transfer_cancels.lock().unwrap().remove(&id);
    result.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_zip_add_files(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let enabled = crate::plugins::plugin_enabled(&ctx.state.plugins, "archive");
    let path: String = arg(args, "path")?;
    let dest_dir: Option<String> = opt_arg(args, "destDir")?;
    let paths: Vec<String> = arg(args, "paths")?;
    let overwrite: Option<bool> = opt_arg(args, "overwrite")?;
    let password: Option<String> = opt_arg(args, "password")?;
    let (id, flag) = register_transfer_cancel(ctx, "");
    let id_task = id.clone();
    let sink = ctx.sink.clone();
    let result = tokio::task::spawn_blocking(move || {
        crate::archive::zip_add_core(
            enabled,
            Some(&sink),
            &id_task,
            &flag,
            &path,
            dest_dir.as_deref().unwrap_or(""),
            &paths,
            overwrite.unwrap_or(false),
            password.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    ctx.state.transfer_cancels.lock().unwrap().remove(&id);
    result.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

// ==================== SFTP（第三批；NFS 插件链路不桥接） ====================
// servers.json 落 WebCtx.config_dir（与 GUI 共用同一份清单）；服务器管理/连接/传输
// 全部调 lib.rs 的 *_core 共享实现（合并/解密/主密钥回填逻辑单一来源）。

#[cfg(feature = "sftp")]
fn sftp_servers_path(ctx: &WebCtx) -> PathBuf {
    ctx.config_dir.join(crate::sftp::servers::SERVERS_FILE)
}

#[cfg(feature = "sftp")]
async fn c_sftp_list_servers(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(crate::sftp_list_servers_core(&ctx.state, &sftp_servers_path(ctx)).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_save_server(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let server = arg(args, "server")?;
    val(crate::sftp_save_server_core(&ctx.state, &sftp_servers_path(ctx), server).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_remove_server(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    val(crate::sftp_remove_server_core(&ctx.state, &sftp_servers_path(ctx), id).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_set_server_group(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let ids: Vec<String> = arg(args, "ids")?;
    let group: String = arg(args, "group")?;
    val(crate::sftp_set_server_group_core(&ctx.state, &sftp_servers_path(ctx), ids, group).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_master_key_status(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(crate::sftp_master_key_status_core(&ctx.state, &sftp_servers_path(ctx)).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_set_master_key(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let key: String = arg(args, "key")?;
    val(crate::sftp_set_master_key_core(&ctx.state, &sftp_servers_path(ctx), key).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_reset_master_key(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(crate::sftp_reset_master_key_core(&ctx.state, &sftp_servers_path(ctx)).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_connect(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let server = arg(args, "server")?;
    let request_id: Option<String> = opt_arg(args, "requestId")?;
    val(crate::sftp_connect_core(&ctx.state, &sftp_servers_path(ctx), server, request_id).await)
}

/// 掐断在途建连（与桌面连接框「取消」同构；requestId = 发起 sftp_connect 时传的同值）
#[cfg(feature = "sftp")]
async fn c_sftp_cancel_connect(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let request_id: String = arg(args, "requestId")?;
    crate::sftp_cancel_connect_core(&ctx.state, &request_id);
    Ok(Value::Null)
}

#[cfg(feature = "sftp")]
async fn c_sftp_disconnect(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    crate::sftp_disconnect_core(&ctx.state, &sftp_servers_path(ctx), id).await?;
    Ok(Value::Null)
}

#[cfg(feature = "sftp")]
async fn c_sftp_download(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let local_dir: Option<String> = opt_arg(args, "localDir")?;
    val(crate::sftp_download_core(&ctx.state, &ctx.sink, path, local_dir).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_download_to(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let local_dir: String = arg(args, "localDir")?;
    let path: String = arg(args, "path")?;
    let overwrite: Option<bool> = opt_arg(args, "overwrite")?;
    let name: Option<String> = opt_arg(args, "name")?;
    val(crate::sftp_download_to_core(&ctx.state, &ctx.sink, local_dir, path, overwrite, name).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_upload(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let local: String = arg(args, "local")?;
    let dest: String = arg(args, "dest")?;
    let name: String = arg(args, "name")?;
    val(crate::sftp_upload_core(&ctx.state, &ctx.sink, local, dest, name, None).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_relay(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let src: String = arg(args, "src")?;
    let dest_dir: String = arg(args, "destDir")?;
    let name: String = arg(args, "name")?;
    let local_dir: Option<String> = opt_arg(args, "localDir")?;
    val(crate::sftp_relay_core(&ctx.state, &ctx.sink, src, dest_dir, name, local_dir).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_mkdir(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let name: String = arg(args, "name")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    val(crate::sftp::mkdir(&ctx.state.sftp_pool, &dir, &name).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_create_file(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let dir: String = arg(args, "dir")?;
    let name: String = arg(args, "name")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    val(crate::sftp::create_file(&ctx.state.sftp_pool, &dir, &name).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_delete(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    crate::sftp::delete_entries(&ctx.state.sftp_pool, &paths)
        .await
        .map(|_| Value::Null)
}

#[cfg(feature = "sftp")]
async fn c_sftp_rename(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let new_name: String = arg(args, "newName")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    val(crate::sftp::rename_entry(&ctx.state.sftp_pool, &path, &new_name).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_move_entry(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let src: String = arg(args, "src")?;
    let dest_dir: String = arg(args, "destDir")?;
    let name: String = arg(args, "name")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    val(crate::sftp::move_entry(&ctx.state.sftp_pool, &src, &dest_dir, &name).await)
}

/// 粘贴到远程前的同名冲突扫描（只读，不写目标；语义同本地 scan_conflicts）
#[cfg(feature = "sftp")]
async fn c_sftp_scan_conflicts(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    // 不预持池锁：扫描内部各远程操作即取即放
    val(crate::sftp::scan_conflicts(&ctx.state.sftp_pool, &paths, &dest).await)
}

/// 粘贴到本地前的同名冲突扫描（只读：列本地目标目录 + 远程源树）
#[cfg(feature = "sftp")]
async fn c_sftp_scan_download_conflicts(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    let dest: String = arg(args, "dest")?;
    crate::ensure_plugin(&ctx.state, "sftp")?;
    val(crate::sftp::scan_download_conflicts(&ctx.state.sftp_pool, &paths, &dest).await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_export_servers(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let target: String = arg(args, "target")?;
    let exported_at: String = arg(args, "exportedAt")?;
    let master_key: Option<String> = opt_arg(args, "masterKey")?;
    val(crate::sftp_export_servers_core(
        &ctx.state,
        &sftp_servers_path(ctx),
        target,
        exported_at,
        master_key,
    )
    .await)
}

#[cfg(feature = "sftp")]
async fn c_sftp_import_servers(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let file_path: String = arg(args, "filePath")?;
    let master_key: Option<String> = opt_arg(args, "masterKey")?;
    val(
        crate::sftp_import_servers_core(&ctx.state, &sftp_servers_path(ctx), file_path, master_key)
            .await,
    )
}

/// 未编译 sftp feature 的构建：全部 SFTP 命令统一拒绝（与 GUI「SFTP 插件未编译」同文案）
#[cfg(not(feature = "sftp"))]
macro_rules! sftp_stubs {
    ( $( $name:ident ),* $(,)? ) => {
        $(
            async fn $name(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
                Err("SFTP 插件未编译（该构建已拔出远程功能）".into())
            }
        )*
    };
}
#[cfg(not(feature = "sftp"))]
sftp_stubs!(
    c_sftp_list_servers,
    c_sftp_save_server,
    c_sftp_remove_server,
    c_sftp_set_server_group,
    c_sftp_master_key_status,
    c_sftp_set_master_key,
    c_sftp_reset_master_key,
    c_sftp_connect,
    c_sftp_disconnect,
    c_sftp_download,
    c_sftp_download_to,
    c_sftp_upload,
    c_sftp_relay,
    c_sftp_mkdir,
    c_sftp_create_file,
    c_sftp_delete,
    c_sftp_rename,
    c_sftp_move_entry,
    c_sftp_scan_conflicts,
    c_sftp_scan_download_conflicts,
    c_sftp_export_servers,
    c_sftp_import_servers,
);

// ==================== 比对 / 文本 / 搜索 / 杂项 ====================

/// 目录差异比对（两侧任意后端组合；diff-progress 经 sink，层级按后端能力钳制）
async fn c_diff_dirs(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    let left: String = arg(args, "left")?;
    let right: String = arg(args, "right")?;
    let level: u8 = arg(args, "level")?;
    let case_sensitive: bool = arg(args, "caseSensitive")?;
    let mtime_tolerance_ms: i64 = arg(args, "mtimeToleranceMs")?;
    val(crate::diff_dirs_core(
        &ctx.state,
        &ctx.sink,
        id,
        left,
        right,
        level,
        case_sensitive,
        mtime_tolerance_ms,
    )
    .await)
}

async fn c_cancel_diff(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    if let Some(flag) = ctx.state.diff_cancels.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(Value::Null)
}

async fn c_diff_text_files(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let left: String = arg(args, "left")?;
    let right: String = arg(args, "right")?;
    let encoding: Option<String> = opt_arg(args, "encoding")?;
    // v0.46 忽略正则（可选字符串数组）：与 GUI 命令同一掩码语义
    let ignore_patterns: Option<Vec<String>> = args
        .get("ignorePatterns")
        .map(|v| match v {
            Value::Null => Ok(Vec::new()),
            Value::Array(a) => a
                .iter()
                .map(|x| {
                    x.as_str()
                        .map(String::from)
                        .ok_or_else(|| format!("ARG_TYPE|ignorePatterns 应为字符串数组：{}", x))
                })
                .collect(),
            other => Err(format!("ARG_TYPE|ignorePatterns 应为字符串数组：{other}")),
        })
        .transpose()?;
    val(crate::diff_text_files_core(&ctx.state, left, right, encoding, ignore_patterns).await)
}

async fn c_read_text_file(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    val(crate::read_text_file_core(&ctx.state, path).await)
}

async fn c_write_text_file(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let lines: Vec<String> = arg(args, "lines")?;
    let eol: String = arg(args, "eol")?;
    let encoding: Option<String> = opt_arg(args, "encoding")?;
    crate::write_text_file_core(&ctx.state, path, lines, eol, encoding)
        .await
        .map(|_| Value::Null)
}

async fn c_search_content(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let query: String = arg(args, "query")?;
    let dir: String = arg(args, "dir")?;
    let recursive: bool = arg(args, "recursive")?;
    let case_sensitive: bool = arg(args, "caseSensitive")?;
    let include_hidden: bool = arg(args, "includeHidden")?;
    let use_regex: bool = arg(args, "useRegex")?;
    let max_depth: Option<usize> = opt_arg(args, "maxDepth")?;
    let exclude_globs: Option<Vec<String>> = opt_arg(args, "excludeGlobs")?;
    tokio::task::spawn_blocking(move || {
        crate::search::search_content(
            &query,
            &dir,
            recursive,
            case_sensitive,
            include_hidden,
            use_regex,
            max_depth,
            &exclude_globs.unwrap_or_default(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_find_files(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let pattern: String = arg(args, "pattern")?;
    let dir: String = arg(args, "dir")?;
    let show_hidden: bool = arg(args, "showHidden")?;
    let max_depth: Option<usize> = opt_arg(args, "maxDepth")?;
    let glob: bool = arg(args, "glob")?;
    let case_sensitive: bool = arg(args, "caseSensitive")?;
    let is_dir: Option<bool> = opt_arg(args, "isDir")?;
    let exts: Option<Vec<String>> = opt_arg(args, "exts")?;
    let min_size: Option<u64> = opt_arg(args, "minSize")?;
    let max_size: Option<u64> = opt_arg(args, "maxSize")?;
    let after_ms: Option<i64> = opt_arg(args, "afterMs")?;
    let before_ms: Option<i64> = opt_arg(args, "beforeMs")?;
    tokio::task::spawn_blocking(move || {
        crate::find::find_files_filtered(
            &pattern,
            &dir,
            show_hidden,
            max_depth,
            glob,
            case_sensitive,
            is_dir,
            exts,
            min_size,
            max_size,
            after_ms,
            before_ms,
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

// ==================== 全盘索引（v0.45） ====================

/// 惰性启动共享索引器（web 模式无 setup 钩子，首条 index_* 命令启动）；
/// 同时同步插件开关（设置分区/搜索面板轮询状态即完成同步）。
/// feature = "index" 关闭时五个 c_index_* 处理函数由下方桩替身（INDEX_DISABLED），
/// 分发表登记保持不变——前端插件面板本就把未启用插件灰置。
#[cfg(feature = "index")]
fn index_with_ctx(ctx: &WebCtx) -> &'static std::sync::Arc<crate::indexer::Indexer> {
    let ix = crate::indexer::ensure(&ctx.config_dir, {
        crate::plugins::plugin_enabled(&ctx.state.plugins, "index-search")
    });
    ix.sync_enabled(&ctx.state.plugins);
    ix
}

#[cfg(feature = "index")]
async fn c_index_status(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(Ok(index_with_ctx(ctx).status()))
}

// feature = "index" 关闭时的桩替身：分发表登记不变，调用统一返回码化错误
// （前端插件面板未启用索引时本就不发起这些命令；直呼得明确错误而非 WEB_UNSUPPORTED）
#[cfg(not(feature = "index"))]
async fn c_index_status(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("INDEX_DISABLED|全盘索引未编译（构建缺 index feature）".into())
}
#[cfg(not(feature = "index"))]
async fn c_index_search(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("INDEX_DISABLED|全盘索引未编译（构建缺 index feature）".into())
}
#[cfg(not(feature = "index"))]
async fn c_index_rebuild(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("INDEX_DISABLED|全盘索引未编译（构建缺 index feature）".into())
}
#[cfg(not(feature = "index"))]
async fn c_index_get_config(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("INDEX_DISABLED|全盘索引未编译（构建缺 index feature）".into())
}
#[cfg(not(feature = "index"))]
async fn c_index_set_config(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("INDEX_DISABLED|全盘索引未编译（构建缺 index feature）".into())
}

/// v0.46 启动路径拉取（桌面端 Explorer/Finder 右键集成）；web 模式无「带路径启动」语义，恒空
async fn c_launch_paths_take(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Ok(Value::Array(vec![]))
}

/// v0.46 外壳右键集成（Windows 注册表）：web 模式无浏览器右键集成语义
async fn c_shell_integration_status(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    serde_json::to_value(crate::shellint::status()).map_err(|e| e.to_string())
}

async fn c_shell_integration_register(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("WEB_UNSUPPORTED|web 模式不支持系统右键集成".into())
}

async fn c_shell_integration_unregister(_ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    Err("WEB_UNSUPPORTED|web 模式不支持系统右键集成".into())
}

/// v0.46 快捷方式创建（服务端本地磁盘真实落盘）
async fn c_create_shortcuts(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    if ctx.read_only {
        return Err("READ_ONLY|只读模式禁止写入".into());
    }
    let paths: Vec<String> = opt_arg(args, "paths")?.unwrap_or_default();
    let to_desktop: bool = opt_arg(args, "toDesktop")?.unwrap_or(false);
    let link_suffix: String = opt_arg(args, "linkSuffix")?.unwrap_or_else(|| "链接".into());
    tokio::task::spawn_blocking(move || {
        crate::shortcut::create_shortcuts(&paths, to_desktop, &link_suffix)
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

#[cfg(feature = "index")]
async fn c_index_search(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let query: String = arg(args, "query")?;
    let case_sensitive: bool = arg(args, "caseSensitive")?;
    let glob: bool = arg(args, "glob")?;
    let regex: bool = arg(args, "regex")?;
    let is_dir: Option<bool> = opt_arg(args, "isDir")?;
    let exts: Option<Vec<String>> = opt_arg(args, "exts")?;
    let show_hidden: bool = opt_arg(args, "showHidden")?.unwrap_or(false);
    let min_size: Option<u64> = opt_arg(args, "minSize")?;
    let max_size: Option<u64> = opt_arg(args, "maxSize")?;
    let after_ms: Option<i64> = opt_arg(args, "afterMs")?;
    let before_ms: Option<i64> = opt_arg(args, "beforeMs")?;
    let ix = index_with_ctx(ctx);
    // spawn_blocking 需要owned 数据：插件开关表克隆一份（PluginState.enabled 是 pub 字段）
    let enabled_map = ctx.state.plugins.enabled.lock().unwrap().clone();
    tokio::task::spawn_blocking(move || {
        let ps = crate::plugins::PluginState {
            enabled: std::sync::Mutex::new(enabled_map),
        };
        crate::indexer::search_checked(
            &ps,
            &ix,
            &query,
            case_sensitive,
            glob,
            regex,
            is_dir,
            exts,
            show_hidden,
            min_size,
            max_size,
            after_ms,
            before_ms,
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

#[cfg(feature = "index")]
async fn c_index_rebuild(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    index_with_ctx(ctx).rebuild();
    val(Ok(()))
}

#[cfg(feature = "index")]
async fn c_index_get_config(ctx: &WebCtx, _args: &Value) -> Result<Value, String> {
    val(Ok(index_with_ctx(ctx).get_config()))
}

#[cfg(feature = "index")]
async fn c_index_set_config(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let roots: Vec<String> = arg(args, "roots")?;
    let exclusions: Vec<String> = arg(args, "exclusions")?;
    // v3/v4 新字段：旧前端不传时按缺省值（设置页保存总是带全量字段）
    let name_exclusions: Vec<String> = opt_arg(args, "nameExclusions")?.unwrap_or_default();
    let index_hidden: bool = opt_arg(args, "indexHidden")?.unwrap_or(true);
    let file_mode: String = opt_arg(args, "fileMode")?.unwrap_or_else(|| "all".to_string());
    let exclude_exts: Vec<String> = opt_arg(args, "excludeExts")?.unwrap_or_default();
    let include_exts: Vec<String> = opt_arg(args, "includeExts")?.unwrap_or_default();
    let rescan_interval_secs: u64 = arg(args, "rescanIntervalSecs")?;
    let watch_enabled: bool = arg(args, "watchEnabled")?;
    index_with_ctx(ctx).set_config(
        roots,
        exclusions,
        name_exclusions,
        index_hidden,
        file_mode,
        exclude_exts,
        include_exts,
        rescan_interval_secs,
        watch_enabled,
    )?;
    val(Ok(()))
}

async fn c_file_fingerprints(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let paths: Vec<String> = arg(args, "paths")?;
    tokio::task::spawn_blocking(move || crate::fs_ops::file_fingerprints(&paths))
        .await
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// 镜像 lib.rs remote_temp_info（camelCase 载荷：path/files/bytes）
async fn c_remote_temp_info(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let local_dir: Option<String> = opt_arg(args, "localDir")?;
    let dir = crate::remote_temp::resolve_temp_dir(local_dir.as_deref());
    let (bytes, files) = crate::remote_temp::temp_usage(&dir);
    Ok(serde_json::json!({
        "path": dir.to_string_lossy(),
        "files": files,
        "bytes": bytes,
    }))
}

async fn c_remote_temp_clear(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let local_dir: Option<String> = opt_arg(args, "localDir")?;
    val(crate::remote_temp::clear_temp(
        &crate::remote_temp::resolve_temp_dir(local_dir.as_deref()),
    ))
}

async fn c_http_download_to(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let local_dir: String = arg(args, "localDir")?;
    let url: String = arg(args, "url")?;
    val(crate::http_autoindex::http_download_to_core(&ctx.state, &ctx.sink, local_dir, url).await)
}

async fn c_cancel_http_download(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let url: String = arg(args, "url")?;
    crate::http_autoindex::cancel_http_download(url);
    Ok(Value::Null)
}

// ==================== 主题管理 / 插件开关 ====================
// 与 GUI 共用 config_dir/themes 与 plugins.json（主题调色盘保存、插件开关即改即生效）

async fn c_theme_install(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let path: String = arg(args, "path")?;
    let dir = crate::themes::themes_dir_in(&ctx.config_dir);
    tokio::task::spawn_blocking(move || {
        crate::themes::install_into(&dir, std::path::Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_theme_delete(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    let dir = crate::themes::themes_dir_in(&ctx.config_dir);
    tokio::task::spawn_blocking(move || crate::themes::delete_in(&dir, &id))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

async fn c_theme_save(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let pack = arg(args, "pack")?;
    let dir = crate::themes::themes_dir_in(&ctx.config_dir);
    tokio::task::spawn_blocking(move || crate::themes::save_into(&dir, pack))
        .await
        .map_err(|e| e.to_string())?
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

async fn c_theme_export(_ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let pack = arg(args, "pack")?;
    let path: String = arg(args, "path")?;
    tokio::task::spawn_blocking(move || crate::themes::export_to(std::path::Path::new(&path), pack))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| Value::Null)
}

async fn c_set_plugin_enabled(ctx: &WebCtx, args: &Value) -> Result<Value, String> {
    let id: String = arg(args, "id")?;
    let enabled: bool = arg(args, "enabled")?;
    val(crate::set_plugin_enabled_core(
        &ctx.state,
        &ctx.config_dir,
        id,
        enabled,
    ))
}

// ==================== 分发表 ====================
// 首批：浏览/持久化/缩略图/预览/属性统计；第二批：写类（复制/移动/删除/改名/新建/压缩/解压）。

web_commands! {
    "get_home_dir" => c_get_home_dir @ read,
    "get_volumes" => c_get_volumes @ read,
    "get_quick_access" => c_get_quick_access @ read,
    "parent_dir" => c_parent_dir @ read,
    "list_dir" => c_list_dir @ read,
    "resolve_path" => c_resolve_path @ read,
    "complete_path" => c_complete_path @ read,
    "stat_path" => c_stat_path @ read,
    "stat_paths" => c_stat_paths @ read,
    "stat_entry" => c_stat_entry @ read,
    "fs_watch_set" => c_fs_watch_set @ read,
    "session_load" => c_session_load @ read,
    "session_save" => c_session_save @ read,
    "session_clear" => c_session_clear @ read,
    "favorites_load" => c_favorites_load @ read,
    "favorites_save" => c_favorites_save @ read,
    "prefs_load" => c_prefs_load @ read,
    "prefs_save" => c_prefs_save @ read,
    "icon_positions_load" => c_icon_positions_load @ read,
    "icon_positions_save" => c_icon_positions_save @ read,
    "themes_list" => c_themes_list @ read,
    "list_plugins" => c_list_plugins @ read,
    "plugins_check_updates" => c_plugins_check_updates @ read,
    "is_portable_mode" => c_is_portable_mode @ read,
    "git_status_brief" => c_git_status_brief @ read,
    "git_branch_list" => c_git_branch_list @ read,
    // v0.54 Git 功能补全：读 4 条 @ read，写 6 条 @ write（--read-only 拒后 6 条）
    "git_log" => c_git_log @ read,
    "git_commit_changes" => c_git_commit_changes @ read,
    "git_file_diff" => c_git_file_diff @ read,
    "git_status_full" => c_git_status_full @ read,
    "git_status_dir" => c_git_status_dir @ read,
    "git_pull" => c_git_pull @ write,
    "git_push" => c_git_push @ write,
    "git_file_fetch_restore" => c_git_file_fetch_restore @ write,
    "git_restore_head" => c_git_restore_head @ write,
    "git_stage" => c_git_stage @ write,
    "git_commit" => c_git_commit @ write,
    // v0.66 Git 视图（git://）：读 2 条（仓库概览 / 增删行数 / 未跟踪 diff），写 3 条
    // （fetch 改远端跟踪引用、新建分支切工作树、push -u 写上游配置）
    "git_repo_info" => c_git_repo_info @ read,
    "git_numstat" => c_git_numstat @ read,
    "git_untracked_diff" => c_git_untracked_diff @ read,
    "git_fetch" => c_git_fetch @ write,
    "git_create_branch" => c_git_create_branch @ write,
    "thumb_get" => c_thumb_get @ read,
    "preview_data" => c_preview_data @ read,
    "probe_local_file" => c_probe_local_file @ read,
    "sheet_info" => c_sheet_info @ read,
    "sheet_read" => c_sheet_read @ read,
    "sheet_search" => c_sheet_search @ read,
    "xml_outline" => c_xml_outline @ read,
    "native_icon_get" => c_native_icon_get @ read,
    "compute_size" => c_compute_size @ read,
    "cancel_size" => c_cancel_size @ read,
    // ---- 写类：修改被浏览的文件系统（--read-only 时服务端拒绝） ----
    "copy_entries" => c_copy_entries @ write,
    "move_entries" => c_move_entries @ write,
    "copy_entries_plan" => c_copy_entries_plan @ write,
    "move_entries_plan" => c_move_entries_plan @ write,
    // 只读扫描（沿用既有口径：扫描不写盘）
    "scan_conflicts" => c_scan_conflicts @ read,
    "scan_dir_duplicates" => c_scan_dir_duplicates @ read,
    "rename_entry" => c_rename_entry @ write,
    "git_checkout_branch" => c_git_checkout_branch @ write,
    "delete_entries" => c_delete_entries @ write,
    "permanent_delete_entries" => c_permanent_delete_entries @ write,
    "restore_from_trash" => c_restore_from_trash @ write,
    "create_dir" => c_create_dir @ write,
    "create_file" => c_create_file @ write,
    "cancel_transfer" => c_cancel_transfer @ read,
    "compress_items" => c_compress_items @ write,
    "extract_archive" => c_extract_archive @ write,
    // v0.54 压缩包查看插件：list/read @ read，编辑（删/加，全量重写落盘）@ write
    "zip_list" => c_zip_list @ read,
    "zip_read_file" => c_zip_read_file @ read,
    "zip_delete_entries" => c_zip_delete_entries @ write,
    "zip_add_files" => c_zip_add_files @ write,
    // ---- 第三批：SFTP（NFS 插件链路不桥接） ----
    "sftp_list_servers" => c_sftp_list_servers @ read,
    // 服务器凭据库改动（v0.50 评审纳入只读门禁）
    "sftp_save_server" => c_sftp_save_server @ write,
    "sftp_remove_server" => c_sftp_remove_server @ write,
    "sftp_set_server_group" => c_sftp_set_server_group @ write,
    "sftp_master_key_status" => c_sftp_master_key_status @ read,
    "sftp_set_master_key" => c_sftp_set_master_key @ write,
    "sftp_reset_master_key" => c_sftp_reset_master_key @ write,
    "sftp_connect" => c_sftp_connect @ read,
    "sftp_cancel_connect" => c_sftp_cancel_connect @ read,
    "sftp_disconnect" => c_sftp_disconnect @ read,
    // 落临时目录（远程预览前置）= 缓存类，只读可用
    "sftp_download" => c_sftp_download @ read,
    "sftp_download_to" => c_sftp_download_to @ write,
    "sftp_upload" => c_sftp_upload @ write,
    "sftp_relay" => c_sftp_relay @ write,
    "sftp_mkdir" => c_sftp_mkdir @ write,
    "sftp_create_file" => c_sftp_create_file @ write,
    "sftp_delete" => c_sftp_delete @ write,
    "sftp_rename" => c_sftp_rename @ write,
    // v0.46 同服务器剪切粘贴：服务器端一次 rename（不走中转）
    "sftp_move_entry" => c_sftp_move_entry @ write,
    "sftp_scan_conflicts" => c_sftp_scan_conflicts @ read,
    "sftp_scan_download_conflicts" => c_sftp_scan_download_conflicts @ read,
    // 导出/导入凭据库：写用户指定路径 / 导入写凭据库
    "sftp_export_servers" => c_sftp_export_servers @ write,
    "sftp_import_servers" => c_sftp_import_servers @ write,
    // ---- 比对 / 文本 / 搜索 / 杂项 ----
    "diff_dirs" => c_diff_dirs @ read,
    "cancel_diff" => c_cancel_diff @ read,
    "diff_text_files" => c_diff_text_files @ read,
    "read_text_file" => c_read_text_file @ read,
    "write_text_file" => c_write_text_file @ write,
    "search_content" => c_search_content @ read,
    "find_files" => c_find_files @ read,
    "index_status" => c_index_status @ read,
    "launch_paths_take" => c_launch_paths_take @ read,
    // 系统集成：处理函数内无条件 WEB_UNSUPPORTED（比门禁更强），标记只作声明
    "shell_integration_status" => c_shell_integration_status @ read,
    "shell_integration_register" => c_shell_integration_register @ read,
    "shell_integration_unregister" => c_shell_integration_unregister @ read,
    // v0.46 快捷方式创建（.lnk / 符号链接落盘）
    "create_shortcuts" => c_create_shortcuts @ write,
    "index_search" => c_index_search @ read,
    // 索引重建/配置 = 应用自身配置与缓存（既有口径：只读可用）
    "index_rebuild" => c_index_rebuild @ read,
    "index_get_config" => c_index_get_config @ read,
    "index_set_config" => c_index_set_config @ read,
    "file_fingerprints" => c_file_fingerprints @ read,
    // 远端临时目录 = 应用缓存，清理属缓存类
    "remote_temp_info" => c_remote_temp_info @ read,
    "remote_temp_clear" => c_remote_temp_clear @ read,
    "http_download_to" => c_http_download_to @ write,
    "cancel_http_download" => c_cancel_http_download @ read,
    // ---- 主题管理 / 插件开关（应用自身配置，既有口径只读可用；导出落用户指定路径 = 写） ----
    "theme_install" => c_theme_install @ read,
    "theme_delete" => c_theme_delete @ read,
    "theme_save" => c_theme_save @ read,
    "theme_export" => c_theme_export @ write,
    "set_plugin_enabled" => c_set_plugin_enabled @ read,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dispatch_rejects_unknown_with_coded_error() {
        // 未收录命令 → WEB_UNSUPPORTED 码化错误（terr 剥前缀显示详情）
        let ctx = WebCtx {
            state: crate::AppState::default(),
            sink: crate::events::EventSink::new(Arc::new(test_emitter())),
            emitter: Arc::new(crate::events::WebEmitter::new()),
            config_dir: std::env::temp_dir(),
            data_dir: std::env::temp_dir(),
            token: "t".into(),
            read_only: false,
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        // 用永远不会成为真实命令的名字：桥表扩容不会再让本用例失效
        let err = rt
            .block_on(dispatch(&ctx, "__no_such_command__", &json!({})))
            .unwrap_err();
        assert!(err.starts_with("WEB_UNSUPPORTED|"), "{err}");
        assert!(err.contains("__no_such_command__"));
    }

    #[test]
    fn read_only_rejects_write_commands_before_handlers() {
        let ctx = WebCtx {
            state: crate::AppState::default(),
            sink: crate::events::EventSink::new(Arc::new(test_emitter())),
            emitter: Arc::new(crate::events::WebEmitter::new()),
            config_dir: std::env::temp_dir(),
            data_dir: std::env::temp_dir(),
            token: "t".into(),
            read_only: true,
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        // 写类命令（含缺参数形态）：门禁在参数提取前拒绝 → READ_ONLY 码
        for cmd in ["delete_entries", "extract_archive", "create_dir"] {
            let err = rt.block_on(dispatch(&ctx, cmd, &json!({}))).unwrap_err();
            assert!(err.starts_with("READ_ONLY|"), "{cmd}: {err}");
        }
        // 非写命令不受只读影响
        let ok = rt.block_on(dispatch(&ctx, "get_home_dir", &json!({})));
        assert!(ok.is_ok());
        // 写标记与登记同源（宏生成）：is_write_command 对未登记命令恒 false，
        // 不存在「写清单含未桥接命令」与「写命令漏标记」两类漂移面
        assert!(!is_write_command("__no_such_command__"));
        assert!(!is_write_command("list_dir"));
    }

    #[test]
    fn arg_extraction_camel_case_and_errors() {
        let args = json!({ "path": "/tmp", "size": 64 });
        let p: String = arg(&args, "path").unwrap();
        assert_eq!(p, "/tmp");
        let s: u32 = arg(&args, "size").unwrap();
        assert_eq!(s, 64);
        // camelCase 键（newName）与缺失键错误码
        let args2 = json!({ "newName": "b.txt" });
        let n: String = arg(&args2, "newName").unwrap();
        assert_eq!(n, "b.txt");
        let err = arg::<String>(&args, "newName").unwrap_err();
        assert!(err.starts_with("ARG_MISSING|"), "{err}");
        let err = arg::<u32>(&args, "path").unwrap_err();
        assert!(err.starts_with("ARG_TYPE|"), "{err}");
    }

    #[test]
    fn command_list_covers_first_slice() {
        // 首批桥接的锚点命令在场（防手滑改名导致前端静默降级）
        for must in [
            "list_dir",
            "get_volumes",
            "get_home_dir",
            "session_load",
            "prefs_load",
            "favorites_load",
            "themes_list",
            "list_plugins",
            "thumb_get",
            "preview_data",
            "sheet_info",
            "sheet_read",
            "sheet_search",
            "xml_outline",
            "native_icon_get",
            "fs_watch_set",
            // 第二批写类锚点
            "copy_entries",
            "move_entries",
            "delete_entries",
            "rename_entry",
            "create_dir",
            "compress_items",
            "extract_archive",
            // 第三批：SFTP / 比对 / 文本 / 搜索锚点
            "sftp_list_servers",
            "sftp_connect",
            "sftp_cancel_connect",
            "sftp_upload",
            "sftp_relay",
            "sftp_download_to",
            "diff_dirs",
            "diff_text_files",
            "read_text_file",
            "write_text_file",
            "search_content",
            "find_files",
            "index_search",
            "index_status",
            "theme_save",
            "set_plugin_enabled",
        ] {
            assert!(COMMANDS.contains(&must), "缺少桥接命令 {must}");
        }
    }

    #[test]
    fn read_only_keeps_remote_preview_but_blocks_remote_writes() {
        // 只读口径：sftp_download（落临时目录，远程预览前置）不是写类；
        // 远端写、落用户目录的下载、凭据库改动是写类
        assert!(!is_write_command("sftp_download"));
        assert!(!is_write_command("read_text_file"));
        assert!(!is_write_command("diff_dirs"));
        // 配置/缓存类写入按既有口径只读可用
        assert!(!is_write_command("session_save"));
        assert!(!is_write_command("theme_save"));
        assert!(!is_write_command("set_plugin_enabled"));
        assert!(!is_write_command("index_set_config"));
        assert!(!is_write_command("remote_temp_clear"));
        for w in [
            "sftp_upload",
            "sftp_relay",
            "sftp_delete",
            "sftp_rename",
            "sftp_move_entry",
            "sftp_mkdir",
            "sftp_create_file",
            "sftp_download_to",
            "write_text_file",
            "http_download_to",
            // v0.50 评审纳入：凭据库与导出类
            "sftp_save_server",
            "sftp_import_servers",
            "sftp_remove_server",
            "sftp_set_server_group",
            "sftp_set_master_key",
            "sftp_export_servers",
            "theme_export",
        ] {
            assert!(is_write_command(w), "写类标记缺失 {w}");
        }
    }

    // ---- 测试辅助 ----

    struct NopEmitter;
    impl crate::events::Emitter for NopEmitter {
        fn emit_json(&self, _event: &str, _payload: Value) {}
    }
    fn test_emitter() -> NopEmitter {
        NopEmitter
    }
}
