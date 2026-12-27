mod archive;
mod clipboard;
mod cmdrun;
mod compress;
mod diff;
mod drag_out;
pub mod events;
mod extract;
mod find;
mod fs_ops;
mod fs_watch;
mod fslock;
mod gitinfo;
mod iconpos;
#[cfg(feature = "index")]
mod indexer;
mod json_store;
mod native_icon;
mod ops;
mod preview;
mod progress;
mod remote_temp;
mod search;
mod sheet_preview;
mod sizestat;
mod text_diff;
mod themes;
mod thumbs;
mod volumes;
mod xml_preview;

mod nfs_backend;
#[cfg(feature = "nfs-sidecar")]
mod nfs_plugin;
mod plugin_registry;
#[cfg(feature = "sftp")]
mod sftp;
mod smb;

mod http_autoindex;
mod elevate;
mod opener;
pub mod paths;
mod plugins;
#[cfg(feature = "share")]
mod share;
mod shellint;
mod shellmode;
mod shortcut;
/// v0.43 web 服务（rdir-web bin 专用，web feature 门控）
#[cfg(feature = "web")]
pub mod web;

use events::EventSink;
use find::FindEntry;
use fs_ops::FileEntry;
use search::SearchMatch;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use volumes::{QuickAccessItem, VolumeInfo};

/// 取消错误码：各取消路径（解压/复制/移动/SFTP 传输）统一产出，前端按码判定取消
/// 并本地化展示（i18n 方案 §4.3，替代旧的中文字符串契约「已取消/传输已取消」）。
pub(crate) const ERR_CANCELLED: &str = "CANCELLED";

/// 判定错误串是否为取消（纯码或 "CANCELLED|详情"）
pub(crate) fn is_cancelled(err: &str) -> bool {
    err == ERR_CANCELLED || err.starts_with("CANCELLED|")
}

/// 占用错误码：删除/移动/改名撞到进程占用（Windows 共享冲突 / Unix EBUSY）时产出，
/// 格式 "IN_USE|人话详情"。前端据此弹出占用详情对话框（fslock::probe_file_lock 列占用者）。
pub(crate) const ERR_IN_USE: &str = "IN_USE";

/// 应用全局状态
#[derive(Default)]
pub struct AppState {
    /// SFTP 会话池（内置插件，feature = "sftp" 编译期门控，可随时拔出）
    #[cfg(feature = "sftp")]
    pub sftp_pool: sftp::pool::SessionPool,
    /// NFS 后端句柄（v0.40）：InProcess（feature = "nfs"）或伴生进程插件（nfs-sidecar），
    /// 无 cfg 双分支——所有 nfs:// 路由统一经此；init 在 setup 阶段定型
    pub nfs: nfs_backend::NfsHandle,
    /// master-key（AES-256-GCM 加密保存密码用）：仅内存、不落盘；会话期间复用
    #[cfg(feature = "sftp")]
    pub master_key: tokio::sync::Mutex<Option<Vec<u8>>>,
    /// 插件注册表启用状态（v0.5，plugins.json 持久化）
    pub plugins: plugins::PluginState,
    /// SFTP 建连取消令牌（requestId → watch 发送端，连接框「取消」掐断在途握手）
    #[cfg(feature = "sftp")]
    pub sftp_connect_cancels:
        std::sync::Mutex<std::collections::HashMap<String, tokio::sync::watch::Sender<bool>>>,
    /// 目录大小统计的取消标记（id → flag，右键「属性」用）
    pub size_cancels: std::sync::Mutex<
        std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
    >,
    /// 差异比对的取消标记（id → flag，v0.18 差异比对窗口用）
    pub diff_cancels: std::sync::Mutex<
        std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
    >,
    /// 本地复制/移动的取消标记（id → flag，id 随 transfer-progress 事件下发）
    pub transfer_cancels: std::sync::Mutex<
        std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
    >,
    /// 地址栏命令：PATH 可执行扫描缓存（v0.22.0；Arc 供后台重建线程与启动预热共享，
    /// 重建不阻塞补全调用——见 cmdrun::ensure_fresh）
    pub cmd_cache: std::sync::Arc<std::sync::Mutex<cmdrun::ExecCache>>,
    /// v0.23 应用退出守卫：前端确认对话框放行后置位，下一次 ExitRequested 不再拦截
    pub exit_allowed: std::sync::atomic::AtomicBool,
    /// v0.44.0 本次会话用过的远程临时根目录（SFTP 打开下载 / 中转时登记）：
    /// 退出时清理各根目录下的 sftp/ 子树（自定义根目录只在前端，故由后端按实际使用记住）
    pub temp_roots: remote_temp::TempRoots,
    /// 窗口分享管理器（v0.7，feature = "share"）
    #[cfg(feature = "share")]
    pub share: share::ShareState,
}

// ==================== 系统打开转发（v0.46 Explorer/Finder 右键集成） ====================

/// 一条待打开的路径：is_dir 决定前端开目录标签还是「父目录标签 + 选中」
/// （camelCase 直出前端，与同批 ShellIntegrationStatus/ShortcutOutcome 一致）
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPathEntry {
    pub path: String,
    pub is_dir: bool,
}

/// 启动/二次启动路径队列（v0.46）：冷启动 argv、macOS odoc、二次实例 argv 统一入队；
/// 前端挂载后 `launch_paths_take` 拉取一次，此后经 `open://paths` 事件推送。
/// pulled 标志避免「入队 + 事件」双通道导致同一路径被打开两次。
#[derive(Default)]
pub struct LaunchPaths {
    pending: std::sync::Mutex<Vec<OpenPathEntry>>,
    pulled: std::sync::atomic::AtomicBool,
}

impl LaunchPaths {
    fn enqueue(&self, app: &tauri::AppHandle, entries: Vec<OpenPathEntry>) {
        if entries.is_empty() {
            return;
        }
        if !self.pulled.load(std::sync::atomic::Ordering::Relaxed) {
            // 前端尚未拉取：入队兜底（事件监听可能还没挂上），拉取时一并取走
            self.pending.lock().unwrap().extend(entries.clone());
        }
        use tauri::Emitter;
        let _ = app.emit("open://paths", &entries);
    }
}

/// 统一入口：二次实例 argv / macOS odoc 的路径转发（入队兜底 + 事件推送）
fn forward_open_paths(app: &tauri::AppHandle, entries: Vec<OpenPathEntry>) {
    if entries.is_empty() {
        return;
    }
    if let Some(lp) = app.try_state::<LaunchPaths>() {
        lp.enqueue(app, entries);
    }
}

/// 从参数里过滤出真实存在的文件/目录（跳过旗标与 macOS `-psn` 残留；`file://` URL 转本地路径）
fn collect_path_args<I: IntoIterator<Item = String>>(args: I) -> Vec<OpenPathEntry> {
    let mut out = Vec::new();
    for a in args {
        let p = if a.starts_with("file://") {
            match a
                .parse::<tauri::Url>()
                .ok()
                .and_then(|u| u.to_file_path().ok())
            {
                Some(p) => p,
                None => continue,
            }
        } else {
            if a.is_empty() || a.starts_with('-') {
                continue;
            }
            std::path::PathBuf::from(&a)
        };
        if !p.exists() {
            continue;
        }
        out.push(OpenPathEntry {
            path: p.to_string_lossy().into_owned(),
            is_dir: p.is_dir(),
        });
    }
    out
}

/// 取走启动路径（前端挂载时拉取一次；此后二次启动 / Finder 打开走 open://paths 事件）
#[tauri::command]
fn launch_paths_take(state: tauri::State<'_, LaunchPaths>) -> Vec<OpenPathEntry> {
    state
        .pulled
        .store(true, std::sync::atomic::Ordering::Relaxed);
    std::mem::take(&mut *state.pending.lock().unwrap())
}

/// v0.46 外壳右键集成状态（Explorer 三处动词键；非 Windows 恒为不支持）
#[tauri::command]
fn shell_integration_status() -> shellint::ShellIntegrationStatus {
    shellint::status()
}

/// 注册 Explorer 右键「用 R-Dir 打开」（HKCU 免管理员；label 随前端语言）
#[tauri::command]
fn shell_integration_register(label: String) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    shellint::register(&exe.to_string_lossy(), &label)
}

/// 注销 Explorer 右键集成
#[tauri::command]
fn shell_integration_unregister() -> Result<(), String> {
    shellint::unregister()
}

// ==================== v0.63 右键「以管理员身份运行」 ====================

/// 当前进程是否以管理员身份运行（仅 Windows 可能为 true）
#[tauri::command]
fn app_is_elevated() -> bool {
    elevate::is_elevated()
}

/// 以管理员身份启动本地可执行文件（exe/bat/cmd/com/msi；需 R-Dir 自身已提权）
#[tauri::command]
fn open_as_admin(path: String) -> Result<(), String> {
    elevate::open_as_admin(path)
}

// ==================== v0.60 默认文件管理器 / Win+E 接管 ====================

/// Win+E 全局热键（Windows 专用；仅 DisabledHotkeys 释放后注册才会成功）
#[cfg(target_os = "windows")]
const WIN_E_ACCEL: &str = "Super+E";

#[cfg(target_os = "windows")]
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn emit_shell_mode_changed(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("shell-mode://changed", ());
}

/// v0.60 托盘菜单文案（由前端语言包同步；空串 = 用中文默认）
#[derive(Default)]
struct TrayLabels {
    open: std::sync::Mutex<String>,
    quit: std::sync::Mutex<String>,
    /// 当前托盘的菜单项句柄（仅 Windows；更新文案时只改文字，不重建托盘）
    #[cfg(target_os = "windows")]
    items: std::sync::Mutex<Option<TrayMenuItems>>,
}

#[cfg(target_os = "windows")]
struct TrayMenuItems {
    open: tauri::menu::MenuItem<tauri::Wry>,
    quit: tauri::menu::MenuItem<tauri::Wry>,
}

/// 托盘创建/删除/改文案必须串行：启动线程、前端语言同步、Win+E 开关会并发触发。
/// 且所有托盘删除都必须在主线程执行（tray-icon 的 Drop 会 DestroyWindow）。
#[cfg(target_os = "windows")]
static TRAY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(target_os = "windows")]
fn tray_lock() -> std::sync::MutexGuard<'static, ()> {
    TRAY_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(target_os = "windows")]
fn tray_label(app: &tauri::AppHandle, open: bool, fallback: &str) -> String {
    app.try_state::<TrayLabels>()
        .and_then(|state| {
            let slot = if open { &state.open } else { &state.quit };
            slot.lock().ok().map(|v| v.clone())
        })
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

#[cfg(target_os = "windows")]
fn ensure_tray(app: &tauri::AppHandle) {
    let _guard = tray_lock();
    if app.tray_by_id("shell-mode").is_some() {
        return;
    }
    let open = tray_label(app, true, "打开 R-Dir");
    let quit = tray_label(app, false, "退出");
    ensure_tray_locked(app, &open, &quit);
}

/// 创建托盘（调用方必须持有 TRAY_LOCK，且当前不在主线程；
/// TrayIconBuilder::build 会阻塞等待主线程完成创建）。
#[cfg(target_os = "windows")]
fn ensure_tray_locked(app: &tauri::AppHandle, open_label: &str, quit_label: &str) {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::Emitter;

    if app.tray_by_id("shell-mode").is_some() {
        return;
    }
    let Ok(open) = MenuItem::with_id(app, "open", open_label, true, None::<&str>) else {
        return;
    };
    let Ok(quit) = MenuItem::with_id(app, "quit", quit_label, true, None::<&str>) else {
        return;
    };
    let Ok(menu) = Menu::with_items(app, &[&open, &quit]) else {
        return;
    };
    let mut builder = TrayIconBuilder::with_id("shell-mode")
        .tooltip("R-Dir")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "quit" => {
                show_main_window(app);
                let _ = app.emit("app-exit-requested", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    if builder.build(app).is_ok() {
        if let Some(state) = app.try_state::<TrayLabels>() {
            if let Ok(mut items) = state.items.lock() {
                *items = Some(TrayMenuItems { open, quit });
            }
        }
    }
}

/// 更新托盘菜单文案：复用现有托盘，只改菜单项文字（不删除/重建，避免换 hwnd 与泄漏）。
#[cfg(target_os = "windows")]
fn apply_tray_labels(app: &tauri::AppHandle, open: &str, quit: &str) {
    use tauri::menu::{Menu, MenuItem};

    let open = if open.trim().is_empty() {
        "打开 R-Dir"
    } else {
        open
    };
    let quit = if quit.trim().is_empty() {
        "退出"
    } else {
        quit
    };
    if let Some(state) = app.try_state::<TrayLabels>() {
        if let Ok(mut v) = state.open.lock() {
            *v = open.to_string();
        }
        if let Ok(mut v) = state.quit.lock() {
            *v = quit.to_string();
        }
    }
    let _guard = tray_lock();
    let Some(tray) = app.tray_by_id("shell-mode") else {
        // 托盘尚未创建：启动线程稍后会读取 TrayLabels 的最新文案
        return;
    };
    let existing = app.try_state::<TrayLabels>().and_then(|state| {
        state
            .items
            .lock()
            .ok()
            .and_then(|items| items.as_ref().map(|i| (i.open.clone(), i.quit.clone())))
    });
    if let Some((open_item, quit_item)) = existing {
        let _ = open_item.set_text(open);
        let _ = quit_item.set_text(quit);
        return;
    }
    // 兜底：句柄缺失时只替换菜单，不删除托盘图标
    let Ok(open_item) = MenuItem::with_id(app, "open", open, true, None::<&str>) else {
        return;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "quit", quit, true, None::<&str>) else {
        return;
    };
    let Ok(menu) = Menu::with_items(app, &[&open_item, &quit_item]) else {
        return;
    };
    if tray.set_menu(Some(menu)).is_ok() {
        if let Some(state) = app.try_state::<TrayLabels>() {
            if let Ok(mut items) = state.items.lock() {
                *items = Some(TrayMenuItems {
                    open: open_item,
                    quit: quit_item,
                });
            }
        }
    }
}

/// 删除托盘：调用方在后台线程，必须把 TrayIcon 的 drop 投递回主线程
/// （tray-icon 的 Windows Drop 会 DestroyWindow，跨线程调用会失败并泄漏旧隐藏窗口，
/// Explorer 重启后 TaskbarCreated 会让它重新注册，出现两个托盘图标）。
#[cfg(target_os = "windows")]
fn remove_tray_blocking(app: &tauri::AppHandle) {
    let _guard = tray_lock();
    if let Some(state) = app.try_state::<TrayLabels>() {
        if let Ok(mut items) = state.items.lock() {
            *items = None;
        }
    }
    if app.tray_by_id("shell-mode").is_none() {
        return;
    }
    let handle = app.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    if app
        .run_on_main_thread(move || {
            let _ = handle.remove_tray_by_id("shell-mode");
            let _ = tx.send(());
        })
        .is_ok()
    {
        let _ = rx.recv();
    }
}

#[cfg(target_os = "windows")]
fn register_win_e(app: &tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    if app.global_shortcut().is_registered(WIN_E_ACCEL) {
        return Ok(());
    }
    app.global_shortcut()
        .on_shortcut(WIN_E_ACCEL, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                show_main_window(app);
            }
        })
        .map_err(|e| format!("HOTKEY_CONFLICT|注册 Win+E 失败：{e}"))
}

#[cfg(target_os = "windows")]
fn unregister_win_e(app: &tauri::AppHandle) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    if app.global_shortcut().is_registered(WIN_E_ACCEL) {
        let _ = app.global_shortcut().unregister(WIN_E_ACCEL);
    }
}

/// 默认文件管理器 / Win+E / 自启状态（hotkeyRegistered 为本次运行实时值）
/// 同步托盘菜单文案（语言切换时由前端调用）
#[tauri::command]
async fn shell_mode_set_tray_labels(
    app: tauri::AppHandle,
    open_label: String,
    quit_label: String,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            apply_tray_labels(&handle, &open_label, &quit_label);
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, open_label, quit_label);
    }
    Ok(())
}

#[tauri::command]
fn shell_mode_status(app: tauri::AppHandle) -> shellmode::ShellModeStatus {
    let mut status = shellmode::status();
    #[cfg(target_os = "windows")]
    {
        use tauri_plugin_global_shortcut::GlobalShortcutExt;
        status.hotkey_registered = app.global_shortcut().is_registered(WIN_E_ACCEL);
    }
    status
}

/// 设为默认文件管理器（HKCU Directory/Drive open 动词，免管理员）
#[tauri::command]
fn default_manager_enable(app: tauri::AppHandle) -> Result<(), String> {
    shellmode::enable_default_manager(&shellmode::exe_path())?;
    emit_shell_mode_changed(&app);
    Ok(())
}

/// 取消默认文件管理器（按备份逐值还原）
#[tauri::command]
fn default_manager_disable(app: tauri::AppHandle) -> Result<(), String> {
    shellmode::disable_default_manager()?;
    emit_shell_mode_changed(&app);
    Ok(())
}

/// 接管 Win+E：写 DisabledHotkeys + 登录自启，并尝试注册 Super+E
///
/// 注意：托盘/热键 API 内部经 run_on_main_thread + 阻塞等待实现，**不能在主线程调用**
/// （同步命令与 setup 都在主线程），因此统一放到 spawn_blocking。
#[tauri::command]
async fn win_e_enable(app: tauri::AppHandle) -> Result<(), String> {
    shellmode::enable_win_e(&shellmode::exe_path())?;
    #[cfg(target_os = "windows")]
    {
        let handle = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            ensure_tray(&handle);
            // 注册失败不回滚：DisabledHotkeys 已写入，重启资源管理器后可重试
            let _ = register_win_e(&handle);
        })
        .await;
    }
    emit_shell_mode_changed(&app);
    Ok(())
}

/// 取消 Win+E：注销热键、还原注册表、移除托盘（先把窗口显示出来）
#[tauri::command]
async fn win_e_disable(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let handle = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            unregister_win_e(&handle);
            show_main_window(&handle);
            remove_tray_blocking(&handle);
        })
        .await;
    }
    shellmode::disable_win_e()?;
    emit_shell_mode_changed(&app);
    Ok(())
}

/// 重启资源管理器后重试注册 Win+E
#[tauri::command]
async fn win_e_retry(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || register_win_e(&handle))
            .await
            .map_err(|e| format!("HOTKEY_CONFLICT|{e}"))??;
        emit_shell_mode_changed(&app);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Err("HOTKEY_CONFLICT|仅 Windows 支持".into())
    }
}

/// 重启资源管理器（释放/收回 Win+E 后自动重试注册）
#[tauri::command]
async fn restart_explorer(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(shellmode::restart_explorer_blocking)
        .await
        .map_err(|e| format!("EXPLORER_RESTART_FAILED|{e}"))??;
    #[cfg(target_os = "windows")]
    {
        if shellmode::status().win_e {
            let handle = app.clone();
            tauri::async_runtime::spawn_blocking(move || register_win_e(&handle))
                .await
                .map_err(|e| format!("HOTKEY_CONFLICT|{e}"))??;
        }
    }
    emit_shell_mode_changed(&app);
    Ok(())
}

/// v0.46 创建快捷方式（快捷链接右键组）：Windows `.lnk` / unix 符号链接；
/// toDesktop 落桌面否则同级；linkSuffix 供 unix 命名随前端语言（如「链接」）
#[tauri::command]
async fn create_shortcuts(
    paths: Vec<String>,
    to_desktop: bool,
    link_suffix: String,
) -> Result<shortcut::ShortcutOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        shortcut::create_shortcuts(&paths, to_desktop, &link_suffix)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ==================== 后端能力抽象（v0.18 同步比对） ====================

/// 后端分类（按路径前缀）。新后端（S3/网盘等）接入点：
/// ① 增加分类臂 ② 在 [`BackendKind::caps`] 注册能力 ③ 在 [`list_side`] 提供 list 分支。
/// 比对内核（diff::compare_entries）与同步浏览/面板 UI 对后端无感知。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BackendKind {
    Local,
    /// SMB（UNC 委托本地引擎，能力等同本地）
    Smb,
    Sftp,
    Http,
    /// NFS（nfs-rs 直连，能力对齐 SFTP）
    Nfs,
}

/// 后端能力声明
#[derive(Clone, Copy, Debug)]
struct BackendCaps {
    /// 参与比对的最大层级：1 名称 / 2 +大小 / 3 +hash（hash 需本地文件读取，仅 Local 为 3）
    max_diff_level: u8,
    /// 是否支持创建目录（同步浏览「在对侧新建并进入」按钮的门控）
    can_mkdir: bool,
}

impl BackendKind {
    fn classify(path: &str) -> Self {
        if path.starts_with("sftp://") {
            BackendKind::Sftp
        } else if path.starts_with("smb://") {
            BackendKind::Smb
        } else if path.starts_with("nfs://") {
            BackendKind::Nfs
        } else if path.starts_with("http://") || path.starts_with("https://") {
            BackendKind::Http
        } else {
            BackendKind::Local
        }
    }

    fn caps(self) -> BackendCaps {
        match self {
            BackendKind::Local => BackendCaps {
                max_diff_level: 3,
                can_mkdir: true,
            },
            // SMB：UNC 委托本地引擎，hash 也可执行，能力等同本地
            BackendKind::Smb => BackendCaps {
                max_diff_level: 3,
                can_mkdir: true,
            },
            BackendKind::Sftp => BackendCaps {
                max_diff_level: 2,
                can_mkdir: true,
            },
            BackendKind::Http => BackendCaps {
                max_diff_level: 1,
                can_mkdir: false,
            },
            BackendKind::Nfs => BackendCaps {
                max_diff_level: 2,
                can_mkdir: true,
            },
        }
    }
}

/// 列目录的统一后端调度：`list_dir` 命令与 `diff_dirs` 共用，
/// 「哪些后端能列目录」只有这一个权威答案。
/// 全后端目录列表路由（smb/sftp/nfs/http/local）；GUI 命令与 web 桥共用
pub(crate) async fn list_side(state: &AppState, path: &str) -> Result<Vec<FileEntry>, String> {
    if smb::is_smb_path(path) || smb::is_unc_server_root(path) {
        if !plugins::plugin_enabled(&state.plugins, "smb") {
            return Err("SMB 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        let p = path.to_string();
        return tauri::async_runtime::spawn_blocking(move || smb::list_dir(&p))
            .await
            .map_err(|e| format!("SMB 列目录任务失败：{e}"))?;
    }
    if path.starts_with("sftp://") {
        if !plugins::plugin_enabled(&state.plugins, "sftp") {
            return Err("SFTP 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        #[cfg(feature = "sftp")]
        {
            return sftp::list_dir(&state.sftp_pool, path).await;
        }
        #[cfg(not(feature = "sftp"))]
        return Err("SFTP 插件未编译（该构建已拔出远程功能）".into());
    }
    if path.starts_with("nfs://") {
        if !plugins::plugin_enabled(&state.plugins, "nfs") {
            return Err("NFS 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        // v0.40：InProcess / 伴生进程插件 / 未安装统一由 NfsHandle 分发
        return state.nfs.list_dir(path.to_string()).await;
    }
    if path.starts_with("http://") || path.starts_with("https://") {
        if !plugins::plugin_enabled(&state.plugins, "http") {
            return Err("HTTP autoindex 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        let url = path.to_string();
        return tauri::async_runtime::spawn_blocking(move || http_autoindex::list_http_dir(&url))
            .await
            .map_err(|e| format!("HTTP 请求任务失败：{e}"))?;
    }
    let p = path.to_string();
    tauri::async_runtime::spawn_blocking(move || fs_ops::list_dir(&p))
        .await
        .map_err(|e| e.to_string())?
}

/// 列出目录内容（目录优先、名称排序）。
/// 本地路径走 fs_ops；sftp:// 前缀路由到 SFTP 插件。
#[tauri::command]
async fn list_dir(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<Vec<FileEntry>, String> {
    list_side(&state, &path).await
}

/// 条目类型探测：返回 "dir" / "file" / "symlink"（标签/远程虚拟目录双击跳转用）。
#[tauri::command]
async fn stat_path(state: tauri::State<'_, AppState>, path: String) -> Result<String, String> {
    stat_path_core(&state, path).await
}

/// stat_path 核心（全后端路由；GUI 命令与 web 桥共用）
pub(crate) async fn stat_path_core(state: &AppState, path: String) -> Result<String, String> {
    // smb:// → UNC 后按本地处理；UNC 服务器根（\\host）= 共享列表视图，恒为目录
    let path = smb::normalize_for_local(&path)?;
    if smb::is_unc_server_root(&path) {
        return Ok("dir".into());
    }
    if path.starts_with("sftp://") {
        if !plugins::plugin_enabled(&state.plugins, "sftp") {
            return Err("SFTP 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        #[cfg(feature = "sftp")]
        {
            return sftp::stat_path(&state.sftp_pool, &path).await;
        }
        #[cfg(not(feature = "sftp"))]
        return Err("SFTP 插件未编译".into());
    }
    if path.starts_with("nfs://") {
        if !plugins::plugin_enabled(&state.plugins, "nfs") {
            return Err("NFS 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        return state.nfs.stat_path(path).await;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.is_dir() {
            Ok("dir".to_string())
        } else if meta.file_type().is_symlink() {
            Ok("symlink".to_string())
        } else {
            Ok("file".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 批量条目类型探测：返回与输入等长的 kind 列表（"dir"/"file"/"symlink"/"missing"）。
/// 标签视图等批量场景一次 IPC 完成，避免逐条 stat_path 往返。
#[tauri::command]
async fn stat_paths(paths: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|p| match std::fs::metadata(&p) {
                Ok(m) if m.is_dir() => "dir".to_string(),
                Ok(m) if m.file_type().is_symlink() => "symlink".to_string(),
                Ok(_) => "file".to_string(),
                Err(_) => "missing".to_string(),
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

// ==================== 插件注册表命令（v0.5） ====================

/// 校验插件启用状态（返回 Err 时插件已禁用）。SFTP / NFS 命令共用。
pub(crate) fn ensure_plugin(state: &AppState, id: &str) -> Result<(), String> {
    if plugins::plugin_enabled(&state.plugins, id) {
        Ok(())
    } else {
        Err(format!("插件已禁用（设置 → 插件中可重新启用）：{id}"))
    }
}

/// NFS 插件安装态（插件面板清单用）：内嵌构建恒为已安装；伴生插件构建查 install.json；
/// 两者皆无的极简构建无关紧要（面板无 NFS 行）。cfg! 不能短路模块路径，必须 cfg 块分派。
fn nfs_plugin_installed(app: &tauri::AppHandle) -> bool {
    #[cfg(feature = "nfs")]
    {
        let _ = app;
        true
    }
    #[cfg(all(not(feature = "nfs"), feature = "nfs-sidecar"))]
    {
        nfs_plugin::installed_info(app).is_some()
    }
    #[cfg(not(any(feature = "nfs", feature = "nfs-sidecar")))]
    {
        let _ = app;
        true
    }
}

/// 插件清单（内置插件注册表 + 启用状态 + 外置插件安装态）
#[tauri::command]
fn list_plugins(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Vec<plugins::PluginInfo> {
    let map = state.plugins.enabled.lock().unwrap().clone();
    let nfs_installed = nfs_plugin_installed(&app);
    plugins::builtin_plugins(&map, nfs_installed)
}

/// 启用 / 禁用插件并持久化；返回最新清单
#[tauri::command]
fn set_plugin_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<Vec<plugins::PluginInfo>, String> {
    set_plugin_enabled_core(&state, &paths::config_dir(&app)?, id, enabled)
}

/// set_plugin_enabled 核心（GUI 命令与 web 桥共用；web 桥恒 nfs_installed=false）
pub(crate) fn set_plugin_enabled_core(
    state: &AppState,
    config_dir: &std::path::Path,
    id: String,
    enabled: bool,
) -> Result<Vec<plugins::PluginInfo>, String> {
    plugins::set_enabled(&state.plugins, &id, enabled);
    // 全盘索引插件开关同步进后台线程（关 → 线程转 disabled 不再构建/重扫）
    #[cfg(feature = "index")]
    if id == "index-search" {
        if let Some(ix) = indexer::shared() {
            ix.sync_enabled(&state.plugins);
        }
    }
    let file = plugins::to_file(&state.plugins);
    plugins::save_file_in(config_dir, &file)?;
    let map = state.plugins.enabled.lock().unwrap().clone();
    Ok(plugins::builtin_plugins(&map, false))
}

// ==================== SFTP 插件命令（feature = "sftp"） ====================

#[cfg(feature = "sftp")]
fn sftp_servers_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = paths::config_dir(app)?;
    Ok(dir.join(sftp::servers::SERVERS_FILE))
}

/// 服务器清单
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_list_servers(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<sftp::ServerView>, String> {
    sftp_list_servers_core(&state, &sftp_servers_path(&app)?).await
}

/// sftp_list_servers 核心（servers.json 路径显式传入；GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_list_servers_core(
    state: &AppState,
    path: &std::path::PathBuf,
) -> Result<Vec<sftp::ServerView>, String> {
    ensure_plugin(&state, "sftp")?;
    let file = sftp::servers::load_file(&path);
    Ok(file
        .servers
        .iter()
        .map(|s| sftp::to_view(s, &state.sftp_pool))
        .collect())
}

/// 保存（新增或更新）服务器；返回最新清单。
/// 勾选"记住密码"时加密存储：已设置并解锁 master-key → AES-256-GCM 密文；
/// 未设置 → 明文原样存盘（v0.22.2 起首次创建不强制设置主密码，主密码只用于解锁
/// 既有密文；之后在 ⋮ 菜单设置主密钥时自动把明文回填加密）。
/// 编辑已有服务器时，密码/口令/密钥留空 = 保留原值（不覆盖）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_save_server(
    app: tauri::AppHandle,
    server: sftp::servers::ServerConfigFile,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<sftp::ServerView>, String> {
    sftp_save_server_core(&state, &sftp_servers_path(&app)?, server).await
}

/// sftp_save_server 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_save_server_core(
    state: &AppState,
    path: &std::path::PathBuf,
    mut server: sftp::servers::ServerConfigFile,
) -> Result<Vec<sftp::ServerView>, String> {
    ensure_plugin(&state, "sftp")?;
    use sftp::servers::AuthConfig;
    let mut file = sftp::servers::load_file(&path);
    let id = sftp::servers::server_id(&server.user, &server.host, server.port);
    // id 归一：存盘 id 恒为 user@host:port（= 连接池键 = disconnect 的入参）。
    // 前端三条路径（对话框/地址栏直连/会话恢复）都发派生 id，但外部调用方
    // 可能带自定义 id——不归一的话 upsert 匹配不到派生 id，每次保存都追加重复。
    server.id = id.clone();
    // 编辑保留：已存在服务器且对应字段留空 → 沿用旧值（密文原样保留）
    if let Some(old) = file.servers.iter().find(|s| s.id == id) {
        match (&mut server.auth, &old.auth) {
            (
                AuthConfig::Password { password, .. },
                AuthConfig::Password {
                    password: old_pw, ..
                },
            ) => {
                if password.is_empty() {
                    *password = old_pw.clone();
                }
            }
            (
                AuthConfig::PublicKey {
                    key_path,
                    passphrase,
                    save_passphrase,
                },
                AuthConfig::PublicKey {
                    key_path: old_kp,
                    passphrase: old_pp,
                    ..
                },
            ) => {
                if key_path.is_empty() {
                    *key_path = old_kp.clone();
                }
                if passphrase.is_none() && *save_passphrase {
                    *passphrase = old_pp.clone();
                }
            }
            _ => {}
        }
    }
    // 需要落盘的密码/口令 → 有主密钥则加密，没有则明文存盘（不阻断首次创建）
    sftp::servers::seal_auth_secrets(&mut server.auth, state.master_key.lock().await.as_deref())?;
    if let Some(existing) = file.servers.iter_mut().find(|s| s.id == id) {
        *existing = server;
    } else {
        file.servers.push(server);
    }
    sftp::servers::save_file(&path, &file)?;
    Ok(file
        .servers
        .iter()
        .map(|s| sftp::to_view(s, &state.sftp_pool))
        .collect())
}

/// 删除服务器配置（连接不断开）
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_remove_server(
    app: tauri::AppHandle,
    id: String,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<sftp::ServerView>, String> {
    sftp_remove_server_core(&state, &sftp_servers_path(&app)?, id).await
}

/// sftp_remove_server 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_remove_server_core(
    state: &AppState,
    path: &std::path::PathBuf,
    id: String,
) -> Result<Vec<sftp::ServerView>, String> {
    ensure_plugin(&state, "sftp")?;
    let mut file = sftp::servers::load_file(&path);
    file.servers.retain(|s| s.id != id);
    sftp::servers::save_file(&path, &file)?;
    Ok(file
        .servers
        .iter()
        .map(|s| sftp::to_view(s, &state.sftp_pool))
        .collect())
}

/// 批量设置服务器分组（侧边栏拖拽换组 / 分组整体重命名共用）。
/// 只动 group 字段，凭据与连接状态不受影响；返回最新清单。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_set_server_group(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    ids: Vec<String>,
    group: String,
) -> Result<Vec<sftp::ServerView>, String> {
    sftp_set_server_group_core(&state, &sftp_servers_path(&app)?, ids, group).await
}

/// sftp_set_server_group 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_set_server_group_core(
    state: &AppState,
    path: &std::path::PathBuf,
    ids: Vec<String>,
    group: String,
) -> Result<Vec<sftp::ServerView>, String> {
    ensure_plugin(&state, "sftp")?;
    let mut file = sftp::servers::load_file(&path);
    let mut changed = false;
    for srv in file.servers.iter_mut() {
        if ids.iter().any(|id| *id == srv.id) && srv.group != group {
            srv.group = group.clone();
            changed = true;
        }
    }
    if changed {
        sftp::servers::save_file(&path, &file)?;
    }
    Ok(file
        .servers
        .iter()
        .map(|s| sftp::to_view(s, &state.sftp_pool))
        .collect())
}

/// master-key 状态：是否设置过（有校验值）+ 当前内存是否已输入
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_master_key_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<sftp::MasterKeyStatus, String> {
    sftp_master_key_status_core(&state, &sftp_servers_path(&app)?).await
}

/// sftp_master_key_status 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_master_key_status_core(
    state: &AppState,
    path: &std::path::PathBuf,
) -> Result<sftp::MasterKeyStatus, String> {
    let file = sftp::servers::load_file(&path);
    let configured = file.master_key_check.is_some();
    let active = state.master_key.lock().await.is_some();
    Ok(sftp::MasterKeyStatus { configured, active })
}

/// 设置 master-key（仅内存）。首次设置写入校验值，并把清单中已有的
/// 明文密码/口令回填加密（v0.22.2：首次创建不再强制设主密码，明文在此时升级为密文）；
/// 已设置则校验输入是否匹配。
///
/// v0.31.1：解锁分支同样回填——主密钥在内存里只活一个会话，重启后「记住密码」保存的
/// 服务器会以明文落盘；此前解锁只写内存不动文件，导出一直被「存在明文密码」拦住，
/// 用户按提示去菜单设了主密钥也「没生效」。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_set_master_key(
    app: tauri::AppHandle,
    key: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    sftp_set_master_key_core(&state, &sftp_servers_path(&app)?, key).await
}

/// sftp_set_master_key 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_set_master_key_core(
    state: &AppState,
    path: &std::path::PathBuf,
    key: String,
) -> Result<(), String> {
    if key.is_empty() {
        return Err("主密钥不能为空".into());
    }
    let mut file = sftp::servers::load_file(&path);
    if let Some(check) = &file.master_key_check {
        if *check != sftp::servers::master_key_check(key.as_bytes()) {
            return Err("主密钥不正确".into());
        }
        if sftp::servers::encrypt_all_plaintext(&mut file, key.as_bytes())? > 0 {
            sftp::servers::save_file(&path, &file)?;
        }
    } else {
        file.master_key_check = Some(sftp::servers::master_key_check(key.as_bytes()));
        sftp::servers::encrypt_all_plaintext(&mut file, key.as_bytes())?;
        sftp::servers::save_file(&path, &file)?;
    }
    *state.master_key.lock().await = Some(key.into_bytes());
    Ok(())
}

/// 重置主密钥：清除校验值和所有已加密密码（密钥连接不受影响）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_reset_master_key(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    sftp_reset_master_key_core(&state, &sftp_servers_path(&app)?).await
}

/// sftp_reset_master_key 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_reset_master_key_core(
    state: &AppState,
    path: &std::path::PathBuf,
) -> Result<(), String> {
    let mut file = sftp::servers::load_file(&path);
    file.master_key_check = None;
    // 清空所有 enc:v1: 开头的密码（无法解密的密文）
    for srv in file.servers.iter_mut() {
        if let sftp::servers::AuthConfig::Password {
            password,
            save_password,
            ..
        } = &mut srv.auth
        {
            if password.starts_with(sftp::servers::ENC_PREFIX) {
                password.clear();
                *save_password = false;
            }
        }
    }
    *state.master_key.lock().await = None;
    sftp::servers::save_file(&path, &file)?;
    Ok(())
}

/// 连接服务器（密码/密钥认证；存盘的加密密码在此时用 master-key 解密）。
/// 密码/口令/密钥留空时回退到 servers.json 中已保存的配置（供"断开后一键重连"）。
/// request_id 非空时该次建连可经 [`sftp_cancel_connect`] 掐断（连接框「取消」）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_connect(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    server: sftp::servers::ServerConfigFile,
    request_id: Option<String>,
) -> Result<sftp::ServerView, String> {
    sftp_connect_core(&state, &sftp_servers_path(&app)?, server, request_id).await
}

/// sftp_connect 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_connect_core(
    state: &AppState,
    path: &std::path::PathBuf,
    server: sftp::servers::ServerConfigFile,
    request_id: Option<String>,
) -> Result<sftp::ServerView, String> {
    // 取消令牌先于一切登记：建连与取消是两条独立 IPC，用户点得到「取消」时令牌
    // 必须已在表里（IPC 按序送达，本命令开始执行即登记，远早于下一次点击）。
    // 已被抢先取消（令牌已是 true）→ connect_with_deadline 的取消分支首次轮询即胜出
    let cancel = register_connect_cancel(state, request_id.as_deref());
    let result = sftp_connect_inner(state, path, server, request_id.as_deref(), cancel).await;
    clear_connect_cancel(state, request_id.as_deref());
    result
}

/// 登记建连取消令牌，返回供建连 select 轮询的接收端（request_id 为空 = 不可取消）
#[cfg(feature = "sftp")]
fn register_connect_cancel(
    state: &AppState,
    request_id: Option<&str>,
) -> Option<sftp::session::CancelSignal> {
    let id = request_id?;
    let tx = state
        .sftp_connect_cancels
        .lock()
        .unwrap()
        .entry(id.to_string())
        .or_insert_with(|| tokio::sync::watch::channel(false).0)
        .clone();
    Some(tx.subscribe())
}

/// 建连结束（成功/失败/取消）后摘除令牌；之后的取消调用为空操作
#[cfg(feature = "sftp")]
fn clear_connect_cancel(state: &AppState, request_id: Option<&str>) {
    if let Some(id) = request_id {
        state.sftp_connect_cancels.lock().unwrap().remove(id);
    }
}

/// 该次建连是否已被取消（与 [`sftp_cancel_connect_core`] 抢同一把注册表锁 → 判定原子）
#[cfg(feature = "sftp")]
fn is_connect_cancelled(state: &AppState, request_id: Option<&str>) -> bool {
    request_id
        .and_then(|id| {
            state
                .sftp_connect_cancels
                .lock()
                .unwrap()
                .get(id)
                .map(|tx| *tx.borrow())
        })
        .unwrap_or(false)
}

/// sftp_connect 主体（令牌已登记）：回退存盘配置 → 解密 → 建连 → 入池
#[cfg(feature = "sftp")]
async fn sftp_connect_inner(
    state: &AppState,
    path: &std::path::PathBuf,
    mut server: sftp::servers::ServerConfigFile,
    cancel_id: Option<&str>,
    cancel: Option<sftp::session::CancelSignal>,
) -> Result<sftp::ServerView, String> {
    ensure_plugin(&state, "sftp")?;
    // 回退到已保存配置：host 留空 = 只传 id（会话恢复），整条回退存盘配置；
    // 字段留空 → 用存盘值（可能为 enc: 密文，下方统一解密）
    let file = sftp::servers::load_file(&path);
    if let Some(stored) = file.servers.iter().find(|s| s.id == server.id) {
        if server.host.is_empty() {
            server = stored.clone();
        } else {
            match (&mut server.auth, &stored.auth) {
                (
                    sftp::servers::AuthConfig::Password { password, .. },
                    sftp::servers::AuthConfig::Password { password: sp, .. },
                ) => {
                    if password.is_empty() && !sp.is_empty() {
                        *password = sp.clone();
                    }
                }
                (
                    sftp::servers::AuthConfig::PublicKey {
                        key_path,
                        passphrase,
                        ..
                    },
                    sftp::servers::AuthConfig::PublicKey {
                        key_path: skp,
                        passphrase: spp,
                        ..
                    },
                ) => {
                    if key_path.is_empty() {
                        *key_path = skp.clone();
                    }
                    if passphrase.is_none() {
                        *passphrase = spp.clone();
                    }
                }
                _ => {}
            }
        }
    }
    // 密文密码 → 用 master-key 解密（内存无 key 时要求先输入）
    match &mut server.auth {
        sftp::servers::AuthConfig::Password { password, .. } => {
            if password.starts_with(sftp::servers::ENC_PREFIX) {
                let mk = state.master_key.lock().await;
                let Some(key) = mk.as_deref() else {
                    return Err("NEED_MASTER_KEY: 需要输入主密钥以解密已保存的密码".into());
                };
                *password = sftp::servers::decrypt_password(key, password)?;
            }
        }
        sftp::servers::AuthConfig::PublicKey { passphrase, .. } => {
            if let Some(p) = passphrase.as_deref() {
                if p.starts_with(sftp::servers::ENC_PREFIX) {
                    let mk = state.master_key.lock().await;
                    let Some(key) = mk.as_deref() else {
                        return Err("NEED_MASTER_KEY: 需要输入主密钥以解密已保存的口令".into());
                    };
                    *passphrase = Some(sftp::servers::decrypt_password(key, p)?);
                }
            }
        }
    }
    let cfg = sftp::to_server_config(
        &server.user,
        &server.host,
        server.port,
        server.root.clone(),
        &server.auth,
    );
    let key = sftp::pool_key(&cfg.user, &cfg.host, cfg.port);
    // 已连接：直接返回，不重新握手（侧栏重连/会话恢复/自动连接会对同一台反复 connect）
    if state.sftp_pool.contains(&key) {
        return Ok(sftp::to_view(&server, &state.sftp_pool));
    }
    // 握手期间不持会话池锁（见 sftp::connect_session 文档），建好再入池
    let session = sftp::connect_session(&cfg, cancel).await?;
    // 取消与入池在此定序：取消先到 → 丢弃刚建好的会话（不出现在池里）；
    // 入池先到 → 取消落空，调用方按成功处理
    if is_connect_cancelled(state, cancel_id) {
        return Err(ERR_CANCELLED.into());
    }
    // 握手期间另一路已把同一台连进池（并发 connect）：保留先到者，后到的会话直接丢弃
    if !state.sftp_pool.contains(&key) {
        state.sftp_pool.put(&key, cfg, session);
    }
    Ok(sftp::to_view(&server, &state.sftp_pool))
}

/// 取消进行中的 SFTP 建连（连接框「取消」/关闭时调用）。request_id = 发起连接时
/// 传的同值；该次连接已结束（令牌已清理）则为空操作。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_cancel_connect(
    state: tauri::State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    sftp_cancel_connect_core(&state, &request_id);
    Ok(())
}

/// sftp_cancel_connect 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) fn sftp_cancel_connect_core(state: &AppState, request_id: &str) {
    if let Some(tx) = state.sftp_connect_cancels.lock().unwrap().get(request_id) {
        // send_replace：无论此刻有无接收端都把值写入（建连侧 select 首次轮询即可见）
        tx.send_replace(true);
    }
}

/// 断开服务器连接
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_disconnect(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    sftp_disconnect_core(&state, &sftp_servers_path(&app)?, id).await
}

/// sftp_disconnect 核心（GUI 命令与 web 桥共用）。id 按活连接池键（user@host:port）
/// 直断；不是池键时回退按存盘清单解析（兼容旧自定义 id 存盘的清单）。
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_disconnect_core(
    state: &AppState,
    path: &std::path::PathBuf,
    id: String,
) -> Result<(), String> {
    ensure_plugin(state, "sftp")?;
    if state.sftp_pool.contains(&id) {
        state.sftp_pool.remove(&id);
        return Ok(());
    }
    let file = sftp::servers::load_file(path);
    if let Some(s) = file.servers.iter().find(|s| s.id == id) {
        let key = sftp::pool_key(&s.user, &s.host, s.port);
        if state.sftp_pool.contains(&key) {
            state.sftp_pool.remove(&key);
        }
    }
    Ok(())
}

// ==================== 会话保存 / 恢复（v0.3.0） ====================

/// 单个窗格的会话快照：只存路径与类型标识，SFTP 仅存 serverId，不含任何凭据
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionPane {
    pub id: u32,
    pub path: String,
    /// "local" | "sftp" | "tag"
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag_id: Option<String>,
}

/// 标签页快照：分屏树原样 JSON 保存（root），窗格明细在 panes
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionTab {
    pub id: u32,
    pub title: String,
    /// 用户自定义标签页名（右键「重命名」）；缺省时前端回落自动标题
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_title: Option<String>,
    pub active_pane: u32,
    pub root: serde_json::Value,
    pub panes: Vec<SessionPane>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLayout {
    pub version: u32,
    pub saved_at: String,
    pub active_tab: usize,
    pub tabs: Vec<SessionTab>,
}

fn session_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = paths::config_dir(app)?;
    Ok(dir.join("session.json"))
}

/// 保存会话布局（原子写：先写临时文件再改名）
#[tauri::command]
async fn session_save(app: tauri::AppHandle, layout: SessionLayout) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = session_path(&app)?;
        let json = serde_json::to_string_pretty(&layout).map_err(|e| e.to_string())?;
        json_store::write_atomic(&path, &json, "写入会话失败", "保存会话失败")
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 读取最近一次会话；无会话文件返回 None
#[tauri::command]
async fn session_load(app: tauri::AppHandle) -> Result<Option<SessionLayout>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = session_path(&app)?;
        json_store::read_json(&path, "读取会话失败", "解析会话失败")
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 清除已保存会话（「不保存并退出」用）。前端自动保存会持续更新 session.json，
/// 不保存退出必须显式删除，下次启动才回到默认布局而非最近自动保存的状态。
#[tauri::command]
async fn session_clear(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = session_path(&app)?;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            // 本来就没有会话（首次启动后直接退出）视作已清除
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("清除会话失败：{e}")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// ==================== 标签收藏夹（独立于会话保存的标签级快照） ====================

/// 标签收藏项。tab 为前端 SessionTab 快照原样 JSON 透传（zoom/viewMode/iconSize
/// 等前端字段不进 Rust 结构体，避免像 session_save 一样被未知字段丢弃）。
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TabFavorite {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub tab: serde_json::Value,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoritesFile {
    pub version: u32,
    pub items: Vec<TabFavorite>,
}

fn favorites_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = paths::config_dir(app)?;
    Ok(dir.join("favorites.json"))
}

/// 读取收藏夹；无文件返回 None
#[tauri::command]
async fn favorites_load(app: tauri::AppHandle) -> Result<Option<FavoritesFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = favorites_path(&app)?;
        json_store::read_json(&path, "读取收藏夹失败", "解析收藏夹失败")
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 保存收藏夹（整文件原子写：先写临时文件再改名）
#[tauri::command]
async fn favorites_save(app: tauri::AppHandle, items: Vec<TabFavorite>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = FavoritesFile { version: 1, items };
        let path = favorites_path(&app)?;
        let json = serde_json::to_string_pretty(&file).map_err(|e| e.to_string())?;
        json_store::write_atomic(&path, &json, "写入收藏夹失败", "保存收藏夹失败")
    })
    .await
    .map_err(|e| e.to_string())?
}

// ==================== 偏好持久化（v0.14：标签配置可靠落盘） ====================

/// prefs.json 存标签重命名/文件标签/快捷访问，与 session.json 同级；
/// 作为 WebView localStorage 的可靠备份（避免本地存储被清空导致配置丢失）。
fn prefs_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = paths::config_dir(app)?;
    Ok(dir.join("prefs.json"))
}

/// 读取偏好文件；不存在时返回空对象
#[tauri::command]
async fn prefs_load(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = prefs_path(&app)?;
        Ok(
            json_store::read_json::<serde_json::Value>(&path, "读取配置失败", "解析配置失败")?
                .unwrap_or_else(|| serde_json::Value::Object(serde_json::Map::new())),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 保存偏好文件（原子写：先写临时文件再改名）
#[tauri::command]
async fn prefs_save(app: tauri::AppHandle, value: serde_json::Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = prefs_path(&app)?;
        let json = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
        json_store::write_atomic(&path, &json, "写入配置失败", "保存配置失败")
    })
    .await
    .map_err(|e| e.to_string())?
}

// ==================== 目录大小统计（v0.16：右键「属性」） ====================

/// 递归统计路径集合的大小/文件数/目录数，进度走 "size-progress" 事件。
#[tauri::command]
async fn compute_size(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    paths: Vec<String>,
) -> Result<sizestat::SizeStat, String> {
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state
        .size_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_for_task = id.clone();
    let sink = EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        sizestat::compute(&id_for_task, &paths, &flag, |p| {
            sink.emit("size-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string());
    state.size_cancels.lock().unwrap().remove(&id);
    result
}

/// 取消进行中的大小统计（关闭属性弹窗时调用）。
#[tauri::command]
fn cancel_size(state: tauri::State<'_, AppState>, id: String) {
    if let Some(flag) = state.size_cancels.lock().unwrap().get(&id) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

// ==================== 目录差异比对（v0.17） ====================

/// 比对两个目录（顶层）：level 1 名称 / 2 大小 / 3 hash+时间戳。
/// v0.18：左右路径按 [`BackendKind`] 能力钳制层级——任一侧非本地时 level ≤ 2 且不进 hash
/// 阶段（远程无内容读取通道）；条目统一经 [`list_side`] 获取，本地/SFTP 两侧可任意组合。
/// 进度走 "diff-progress" 事件；可通过 `cancel_diff(id)` 中途停止。
#[tauri::command]
async fn diff_dirs(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    left: String,
    right: String,
    level: u8,
    case_sensitive: bool,
    mtime_tolerance_ms: i64,
) -> Result<diff::DiffOutcome, String> {
    diff_dirs_core(
        &state,
        &EventSink::from(app),
        id,
        left,
        right,
        level,
        case_sensitive,
        mtime_tolerance_ms,
    )
    .await
}

/// diff_dirs 核心（GUI 命令与 web 桥共用；sink 承载 diff-progress 事件）
#[allow(clippy::too_many_arguments)]
pub(crate) async fn diff_dirs_core(
    state: &AppState,
    sink: &EventSink,
    id: String,
    left: String,
    right: String,
    level: u8,
    case_sensitive: bool,
    mtime_tolerance_ms: i64,
) -> Result<diff::DiffOutcome, String> {
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state
        .diff_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_for_task = id.clone();
    // 能力钳制：面板/模态窗请求的层级不得超过两侧后端的能力上限
    let level = level
        .min(BackendKind::classify(&left).caps().max_diff_level)
        .min(BackendKind::classify(&right).caps().max_diff_level)
        .max(1);
    let opts = diff::DiffOptions {
        level,
        case_sensitive,
        mtime_tolerance_ms,
    };
    // 两侧串行列目录（同主机的 SFTP 会话本就由 pool 互斥）
    let l = list_side(&state, &left).await?;
    let r = list_side(&state, &right).await?;
    let sink = sink.clone();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        diff::compare_entries(&id_for_task, l, r, &opts, &flag, |p| {
            sink.emit("diff-progress", p);
        })
    })
    .await;
    state.diff_cancels.lock().unwrap().remove(&id);
    joined.map_err(|e| e.to_string())?
}

/// 取消进行中的差异比对（点「停止」或关闭窗口时调用）。
#[tauri::command]
fn cancel_diff(state: tauri::State<'_, AppState>, id: String) {
    if let Some(flag) = state.diff_cancels.lock().unwrap().get(&id) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

// ==================== v0.19 文本比较 ====================

/// 解析文本比较的一侧路径：本地直接用；SFTP/HTTP 先下载到临时目录（用完即删）。
/// 返回 (本地路径, 是否临时文件)。
async fn resolve_text_side(state: &AppState, path: &str) -> Result<(String, bool), String> {
    // SMB：smb:// 翻译为 UNC 后走本地读取（UNC 本身走下面的本地分支）
    if smb::is_smb_path(path) {
        return Ok((smb::normalize_for_local(path)?, false));
    }
    if path.starts_with("sftp://") {
        #[cfg(feature = "sftp")]
        {
            ensure_plugin(state, "sftp")?;
            let dir = std::env::temp_dir().join("r-dir-diff");
            // sftp::download_to 不建目录（与 sftp_download 的既有约定一致），这里必须自建，
            // 否则 File::create 报 os error 3「系统找不到指定的路径」
            std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时目录失败：{e}"))?;
            // download_to 同名自动加后缀，避免两侧同名文件相互覆盖（文本比较只传单文件）
            let mut nocb = |_ev: sftp::XferEvent| true;
            let local =
                sftp::download_to(&state.sftp_pool, &dir.to_string_lossy(), path, false, &mut nocb)
                    .await?;
            return Ok((local, true));
        }
        #[cfg(not(feature = "sftp"))]
        {
            let _ = state;
            Err("SFTP 插件未编译，无法读取远程文件".into())
        }
    } else if path.starts_with("nfs://") {
        ensure_plugin(state, "nfs")?;
        let dir = std::env::temp_dir().join("r-dir-diff");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时目录失败：{e}"))?;
        let mut nocb = |_ev: nfs_backend::XferEvent| true;
        let local = state
            .nfs
            .download_to(
                dir.to_string_lossy().to_string(),
                path.to_string(),
                false,
                &mut nocb,
            )
            .await?;
        Ok((local, true))
    } else if path.starts_with("http://") || path.starts_with("https://") {
        if !plugins::plugin_enabled(&state.plugins, "http") {
            return Err("HTTP autoindex 插件已禁用（设置 → 插件中可重新启用）".into());
        }
        Ok((
            http_autoindex::download_to_temp(path.to_string()).await?,
            true,
        ))
    } else {
        Ok((path.to_string(), false))
    }
}

/// v0.19 文本比较：任意两侧（本地 / SFTP / HTTP）的行级 diff。
/// encoding：None/utf-8 之外的 WhatWG 标签（gbk / big5 / shift_jis …）按指定编码解码（v0.21.1）。
/// ignore_patterns（v0.46）：忽略正则（每行一条），匹配片段在比较时掩码（展示保留原文），
/// 日志时间戳等噪声行据此按 eq 对齐；非法模式按 BAD_REGEX 码报错。
#[tauri::command]
async fn diff_text_files(
    state: tauri::State<'_, AppState>,
    left: String,
    right: String,
    encoding: Option<String>,
    ignore_patterns: Option<Vec<String>>,
) -> Result<text_diff::TextDiffOutcome, String> {
    diff_text_files_core(&state, left, right, encoding, ignore_patterns).await
}

/// diff_text_files 核心（GUI 命令与 web 桥共用）
pub(crate) async fn diff_text_files_core(
    state: &AppState,
    left: String,
    right: String,
    encoding: Option<String>,
    ignore_patterns: Option<Vec<String>>,
) -> Result<text_diff::TextDiffOutcome, String> {
    // 忽略正则先编译（失败快速返回，不启动文件读取）
    let ignores = match ignore_patterns.as_deref() {
        Some(p) if !p.is_empty() => text_diff::compile_ignore_patterns(p)?,
        _ => Vec::new(),
    };
    let (llocal, ltemp) = resolve_text_side(&state, &left)
        .await
        .map_err(|e| format!("左侧准备失败：{e}"))?;
    let (rlocal, rtemp) = resolve_text_side(&state, &right)
        .await
        .map_err(|e| format!("右侧准备失败：{e}"))?;
    // 读取 + 行级 diff 是纯 CPU/IO 同步段（上限 8MB×2），放 blocking 池避免占用异步运行时
    tauri::async_runtime::spawn_blocking(move || {
        let outcome = (|| -> Result<text_diff::TextDiffOutcome, String> {
            let enc = encoding.as_deref();
            let (lt, llossy, lbytes) =
                text_diff::read_local_text(std::path::Path::new(&llocal), enc)?;
            let (rt, rlossy, rbytes) =
                text_diff::read_local_text(std::path::Path::new(&rlocal), enc)?;
            let la = text_diff::split_lines(&lt);
            let rb = text_diff::split_lines(&rt);
            let (segments, coarse) = if ignores.is_empty() {
                text_diff::diff_segments(&la, &rb)
            } else {
                let ca = text_diff::mask_lines(&la, &ignores);
                let cb = text_diff::mask_lines(&rb, &ignores);
                text_diff::diff_segments_cmp(&la, &rb, &ca, &cb)
            };
            let (additions, deletions, same) = text_diff::segment_stats(&segments);
            Ok(text_diff::TextDiffOutcome {
                left: text_diff::TextSide {
                    path: left,
                    local_path: llocal.clone(),
                    is_temp: ltemp,
                    lossy: llossy,
                    bytes: lbytes,
                    lines: la.len(),
                    eol: text_diff::detect_eol(&lt).to_string(),
                },
                right: text_diff::TextSide {
                    path: right,
                    local_path: rlocal.clone(),
                    is_temp: rtemp,
                    lossy: rlossy,
                    bytes: rbytes,
                    lines: rb.len(),
                    eol: text_diff::detect_eol(&rt).to_string(),
                },
                segments,
                additions,
                deletions,
                same,
                coarse,
            })
        })();
        // 临时文件用完即删（best-effort；失败留待系统清理临时目录）
        if ltemp {
            let _ = std::fs::remove_file(&llocal);
        }
        if rtemp {
            let _ = std::fs::remove_file(&rlocal);
        }
        outcome
    })
    .await
    .map_err(|e| format!("比较任务失败：{e}"))?
}

/// v0.19 读取文本文件内容（.patch / .diff「查看 Diff」解析用；支持 SFTP/HTTP 路径）。
/// v0.28 起也是预览栏文本预览的读取口；v0.30 返回实际解码（UTF-16 自动识别）；
/// v0.44 只读展示口，非 UTF-8 按 GBK 回退（text_diff::read_local_text_display）。
#[tauri::command]
async fn read_text_file(
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<text_diff::TextFileContent, String> {
    read_text_file_core(&state, path).await
}

/// read_text_file 核心（GUI 命令与 web 桥共用）
pub(crate) async fn read_text_file_core(
    state: &AppState,
    path: String,
) -> Result<text_diff::TextFileContent, String> {
    let (local, temp) = resolve_text_side(&state, &path).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = text_diff::read_local_text_display(std::path::Path::new(&local)).map(|t| {
            text_diff::TextFileContent {
                path,
                local_path: local.clone(),
                is_temp: temp,
                lossy: t.lossy,
                text: t.text,
                encoding: t.encoding.to_string(),
            }
        });
        if temp {
            let _ = std::fs::remove_file(&local);
        }
        result
    })
    .await
    .map_err(|e| format!("读取任务失败：{e}"))?
}

/// 拆 SFTP URL 为 (所在目录 URL, 文件名)：sftp://user@host:22/a/b/c.txt → (sftp://user@host:22/a/b/, c.txt)
#[cfg(feature = "sftp")]
fn split_sftp_dir_name(path: &str) -> Result<(String, String), String> {
    let rest = path.strip_prefix("sftp://").ok_or("非 SFTP 路径")?;
    let slash = rest.find('/').ok_or("SFTP 路径缺少目录部分")?;
    let (authority, full) = rest.split_at(slash);
    let name = full.rsplit('/').next().unwrap_or("").to_string();
    if name.is_empty() {
        return Err("SFTP 路径缺少文件名".into());
    }
    let dir = format!("sftp://{authority}{}", &full[..full.len() - name.len()]);
    Ok((dir, name))
}

/// 拆 NFS URL 为 (所在目录 URL, 文件名)：nfs://host:2049/a/b/c.txt → (nfs://host:2049/a/b/, c.txt)
fn split_nfs_dir_name(path: &str) -> Result<(String, String), String> {
    let rest = path.strip_prefix("nfs://").ok_or("非 NFS 路径")?;
    let slash = rest.find('/').ok_or("NFS 路径缺少目录部分")?;
    let (authority, full) = rest.split_at(slash);
    let name = full.rsplit('/').next().unwrap_or("").to_string();
    if name.is_empty() {
        return Err("NFS 路径缺少文件名".into());
    }
    let dir = format!("nfs://{authority}{}", &full[..full.len() - name.len()]);
    Ok((dir, name))
}

/// 远程文件名 → 本地临时文件安全名（Windows 保留字符替换为 _；仅用于落盘临时副本）
fn sanitize_remote_name(name: &str) -> String {
    let mut s = String::with_capacity(name.len());
    for c in name.chars() {
        if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            s.push('_');
        } else {
            s.push(c);
        }
    }
    if s.is_empty() {
        "download".into()
    } else {
        s
    }
}

/// v0.34 文本比较编辑保存：把编辑后的整份行数组写回一侧。
/// 本地直写；SFTP 先落临时文件再 upload_path 原名覆盖回传；HTTP 远端只读不可写。
/// eol / encoding 语义见 text_diff::encode_lines。
#[tauri::command]
async fn write_text_file(
    state: tauri::State<'_, AppState>,
    path: String,
    lines: Vec<String>,
    eol: String,
    encoding: Option<String>,
) -> Result<(), String> {
    write_text_file_core(&state, path, lines, eol, encoding).await
}

/// write_text_file 核心（GUI 命令与 web 桥共用）
pub(crate) async fn write_text_file_core(
    state: &AppState,
    path: String,
    lines: Vec<String>,
    eol: String,
    encoding: Option<String>,
) -> Result<(), String> {
    if path.starts_with("http://") || path.starts_with("https://") {
        return Err("HTTP 远端文件只读，无法保存".into());
    }
    let bytes = text_diff::encode_lines(&lines, &eol, encoding.as_deref())?;
    // SMB：smb:// → UNC 后按本地写（深层 UNC 本就落本地分支）
    if smb::is_smb_path(&path) {
        let unc = smb::normalize_for_local(&path)?;
        return tauri::async_runtime::spawn_blocking(move || {
            std::fs::write(std::path::Path::new(&unc), &bytes).map_err(|e| format!("写入失败：{e}"))
        })
        .await
        .map_err(|e| format!("写入任务失败：{e}"))?;
    }
    if path.starts_with("nfs://") {
        ensure_plugin(&state, "nfs")?;
        let (dir, name) = split_nfs_dir_name(&path)?;
        let tmpdir = std::env::temp_dir().join(format!(
            "r-dir-save-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&tmpdir).map_err(|e| format!("创建临时目录失败：{e}"))?;
        let tmpfile = tmpdir.join(sanitize_remote_name(&name));
        let write_result =
            std::fs::write(&tmpfile, &bytes).map_err(|e| format!("写临时文件失败：{e}"));
        let result = match write_result {
            Ok(()) => {
                let mut nocb = |_ev: nfs_backend::XferEvent| true;
                state
                    .nfs
                    .upload_path(tmpfile.to_string_lossy().to_string(), dir, name, &mut nocb)
                    .await
                    .map(|_: String| ())
            }
            Err(e) => Err(e),
        };
        let _ = std::fs::remove_dir_all(&tmpdir);
        return result;
    }
    if path.starts_with("sftp://") {
        #[cfg(feature = "sftp")]
        {
            ensure_plugin(&state, "sftp")?;
            let (dir, name) = split_sftp_dir_name(&path)?;
            let tmpdir = std::env::temp_dir().join(format!(
                "r-dir-save-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            ));
            std::fs::create_dir_all(&tmpdir).map_err(|e| format!("创建临时目录失败：{e}"))?;
            let tmpfile = tmpdir.join(&name);
            let write_result =
                std::fs::write(&tmpfile, &bytes).map_err(|e| format!("写临时文件失败：{e}"));
            let result = match write_result {
                Ok(()) => {
                    let mut nocb = |_ev: sftp::XferEvent| true;
                    sftp::upload_path(
                        &state.sftp_pool,
                        &tmpfile.to_string_lossy(),
                        &dir,
                        &name,
                        &mut nocb,
                    )
                    .await
                    .map(|_: String| ())
                }
                Err(e) => Err(e),
            };
            let _ = std::fs::remove_dir_all(&tmpdir);
            result
        }
        #[cfg(not(feature = "sftp"))]
        {
            let _ = state;
            Err("SFTP 插件未编译，无法保存远程文件".into())
        }
    } else {
        tauri::async_runtime::spawn_blocking(move || {
            std::fs::write(std::path::Path::new(&path), &bytes)
                .map_err(|e| format!("写入失败：{e}"))
        })
        .await
        .map_err(|e| format!("写入任务失败：{e}"))?
    }
}

/// 读取单个路径的元信息（「属性」统计当前目录用）。
#[tauri::command]
fn stat_entry(path: String) -> Result<fs_ops::FileEntry, String> {
    fs_ops::stat_entry(&path)
}

/// 批量本地文件指纹：大小 + MD5（v0.37 覆盖确认弹窗展示源/目标对比）。
/// 与输入等长返回；目录 / 不可读条目对应字段为 None。spawn_blocking 不卡 UI 线程。
#[tauri::command]
async fn file_fingerprints(paths: Vec<String>) -> Vec<fs_ops::FileFingerprint> {
    tauri::async_runtime::spawn_blocking(move || fs_ops::file_fingerprints(&paths))
        .await
        .unwrap_or_default()
}

/// 传输指示的文件名 label：取路径末段（兼容 sftp:// URL 与本地路径）；取不到时回退默认文案。
fn transfer_label(path: &str, fallback: &str) -> String {
    std::path::Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

/// 传输收尾事件：前端仅在收到 done=true 后 1.5s 清除状态栏传输指示，
/// 缺失会导致指示器永久卡在「下载中… 100%」（v0.18.1 修复）。
fn emit_transfer_done(sink: &EventSink, phase: &str, label: &str) {
    let mut p = progress::TransferProgress::start(phase, label, 1);
    p.done = true;
    progress::emit(sink, &p);
}

/// 注册可取消传输：transfer_cancels 插入新旗标，返回 (id, 旗标)。
/// prefix 用于前端取消路由判别（sftp: 走 cancel_transfer，无前缀的 download 是 http）。
fn register_transfer_cancel(
    state: &AppState,
    prefix: &str,
) -> (String, std::sync::Arc<std::sync::atomic::AtomicBool>) {
    register_transfer_cancel_with_id(state, prefix, None)
}

/// 同 register_transfer_cancel，但允许前端在 invoke 前指定任务 id（并发上传时
/// 任务面板按 id 配对展示名并在首帧前就绑定任务行）。requested 必须以 prefix 开头
/// 且未被占用，否则回退自动生成。
fn register_transfer_cancel_with_id(
    state: &AppState,
    prefix: &str,
    requested: Option<&str>,
) -> (String, std::sync::Arc<std::sync::atomic::AtomicBool>) {
    let mut map = state.transfer_cancels.lock().unwrap();
    let mut id = match requested {
        Some(s) if !s.is_empty() && s.starts_with(prefix) && !map.contains_key(s) => s.to_string(),
        _ => format!("{prefix}{}", next_transfer_id()),
    };
    while map.contains_key(&id) {
        id = format!("{prefix}{}", next_transfer_id());
    }
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    map.insert(id.clone(), flag.clone());
    (id, flag)
}

/// SFTP 递归传输收尾：完成/失败/取消统一发 done 帧（取消文案收敛为「已取消」，
/// 与本地复制 emit_transfer_end 同语义；其余 label 由前端按 phase 渲染「xx完成」）。
fn emit_sftp_transfer_end(
    sink: &EventSink,
    phase: &str,
    id: &str,
    total_files: usize,
    r: &Result<impl Sized, String>,
) {
    let label = match r {
        Ok(_) => "完成",
        Err(e) if is_cancelled(e) => "已取消",
        Err(_) => "传输失败",
    };
    let mut p = progress::TransferProgress::start(phase, label, total_files);
    p.done_files = total_files;
    p.done = true;
    // v0.54 收尾帧必须带任务 id：任务面板按 id 聚合，缺 id 的 done 会落到匿名槽位
    // 导致原任务行永远不结束（v0.18.1 缺 done 的同族问题，这次是缺 id）
    p.id = Some(id.to_string());
    progress::emit(sink, &p);
}

/// SFTP 递归传输的进度回调（下载 / 上传 / v0.44.0 中转两段共用）：
/// 取消旗标置位即返回 false 中止；Start / EntryDone 帧立即上报，字节帧限频。
#[cfg(feature = "sftp")]
fn sftp_xfer_progress(
    sink: EventSink,
    phase: &'static str,
    id: String,
    label: String,
    total_files: usize,
    flag: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> impl FnMut(sftp::XferEvent) -> bool + Send {
    let mut throttle = progress::Throttle::new();
    let mut done_files = 0usize;
    let mut cur_label = label;
    move |ev| {
        if flag.load(std::sync::atomic::Ordering::Relaxed) {
            return false;
        }
        let mut p = progress::TransferProgress::start(phase, &cur_label, total_files);
        p.id = Some(id.clone());
        match ev {
            sftp::XferEvent::Start(l) => {
                cur_label = l;
                throttle.reset();
            }
            sftp::XferEvent::Bytes(done, total) => {
                // 中间帧限频；Start 帧与 EntryDone 帧立即可见
                if throttle.ready() {
                    p.file_done = done;
                    p.file_total = total;
                    p.done_files = done_files;
                    progress::emit(&sink, &p);
                }
                return true;
            }
            sftp::XferEvent::EntryDone => done_files += 1,
        }
        p.label = cur_label.clone();
        p.done_files = done_files;
        progress::emit(&sink, &p);
        true
    }
}

/// 下载远程文件到临时目录，返回本地路径（供打开）
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
    local_dir: Option<String>,
) -> Result<String, String> {
    sftp_download_core(&state, &EventSink::from(&app), path, local_dir).await
}

/// sftp_download 核心（GUI 命令与 web 桥共用；sink 承载 transfer-progress）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_download_core(
    state: &AppState,
    sink: &EventSink,
    path: String,
    local_dir: Option<String>,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    // v0.44.0 按服务器分类：<临时根>/sftp/<host>/<文件名>（不同服务器同名文件不再互相覆盖）；
    // 先登记根目录，失败/半截下载也会在退出时被清理
    let root = remote_temp::resolve_temp_dir(local_dir.as_deref());
    state.temp_roots.register(&root);
    let temp_dir = remote_temp::sftp_host_dir(&root, &sftp::host_of(&path)?);
    let name = transfer_label(&path, "下载中…");
    let mut throttle = progress::Throttle::new();
    let result = sftp::download(&state.sftp_pool, &path, &temp_dir, |done, total| {
        if done < total && !throttle.ready() {
            return;
        }
        let mut p = progress::TransferProgress::start("download", &name, 1);
        p.file_done = done;
        p.file_total = total;
        progress::emit(&sink, &p);
    })
    .await;
    emit_transfer_done(&sink, "download", &name);
    result
}

/// 下载远程路径（文件或目录）到指定本地目录（粘贴/拖拽 远程→本地）。
/// v0.23 递归：目录逐级建本地目录下载；进度按远程树统计的总文件数上报（计划阶段
/// 即响应取消）；取消经 transfer_cancels（id 带 sftp: 前缀）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_download_to(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    local_dir: String,
    path: String,
    overwrite: Option<bool>,
    name: Option<String>,
) -> Result<String, String> {
    sftp_download_to_core(
        &state,
        &EventSink::from(&app),
        local_dir,
        path,
        overwrite,
        name,
    )
    .await
}

/// sftp_download_to 核心（GUI 命令与 web 桥共用；name = 冲突裁决「改名」的落点名）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_download_to_core(
    state: &AppState,
    sink: &EventSink,
    local_dir: String,
    path: String,
    overwrite: Option<bool>,
    name: Option<String>,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    let label = transfer_label(&path, "下载中…");
    let (id, flag) = register_transfer_cancel(&state, "sftp:");
    // 计划阶段：遍历远程树统计文件数（多个 RTT，期间响应取消）
    let plan = match sftp::download_plan(&state.sftp_pool, &path, &flag).await {
        Ok(p) => p,
        Err(e) => {
            state.transfer_cancels.lock().unwrap().remove(&id);
            return Err(e);
        }
    };
    let mut cb = sftp_xfer_progress(
        sink.clone(),
        "download",
        id.clone(),
        label,
        plan.files,
        flag,
    );
    let result = sftp::download_to_as(
        &state.sftp_pool,
        &local_dir,
        &path,
        name.as_deref(),
        overwrite.unwrap_or(false),
        sftp::NameMode::Sanitized,
        &mut cb,
    )
    .await;
    state.transfer_cancels.lock().unwrap().remove(&id);
    emit_sftp_transfer_end(&sink, "download", &id, plan.files, &result);
    result
}

/// 上传本地路径（文件或目录）到远程目录（拖拽/粘贴）。
/// v0.23 递归：目录逐级建远程目录上传；进度按计划阶段统计的总文件数上报；
/// 取消经 transfer_cancels（id 带 sftp: 前缀，前端据此路由到 cancel_transfer）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_upload(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    local: String,
    dest: String,
    name: String,
    task_id: Option<String>,
) -> Result<String, String> {
    sftp_upload_core(
        &state,
        &EventSink::from(&app),
        local,
        dest,
        name,
        task_id,
    )
    .await
}

/// sftp_upload 核心（GUI 命令与 web 桥共用；task_id = 前端预先登记的任务 id，
/// 并发上传时用于任务行与进度的精确配对，缺省自动生成）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_upload_core(
    state: &AppState,
    sink: &EventSink,
    local: String,
    dest: String,
    name: String,
    task_id: Option<String>,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    let label = transfer_label(&name, "上传中…");
    // 计划阶段：统计本地树（纯本地遍历，快）；失败回退单文件分母，不阻塞传输
    let plan = sftp::upload_plan(&local).unwrap_or(sftp::TransferPlan { files: 1, bytes: 0 });
    let (id, flag) = register_transfer_cancel_with_id(&state, "sftp:", task_id.as_deref());
    let mut cb = sftp_xfer_progress(sink.clone(), "upload", id.clone(), label, plan.files, flag);
    let result = sftp::upload_path(&state.sftp_pool, &local, &dest, &name, &mut cb).await;
    state.transfer_cancels.lock().unwrap().remove(&id);
    emit_sftp_transfer_end(&sink, "upload", &id, plan.files, &result);
    result
}

/// v0.44.0 SFTP↔SFTP 中转传输（粘贴/拖拽 远程→远程：同服务器跨目录或跨服务器）。
/// 按源条目与两侧会话分流（见 sftp_relay_inner）：跨会话常规文件走**内存流式管道**
/// （A 滑动窗口读 → 有界 channel → B 滑动窗口写，不落盘）；目录 / 符号链接 / 同会话
/// 走临时目录暂存（`<临时根>/sftp/<源host>/relay-<pid>-<序号>/`，Preserve 名称模式）。
/// 一个取消 id 对全程生效，进度阶段按通道为 upload（流式）或 download→upload（暂存），
/// 结束只发一次 done 帧。顶层同名覆盖语义同本地→远程上传：拖拽经前端覆盖确认，粘贴静默覆盖。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_relay(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    src: String,
    dest_dir: String,
    name: String,
    local_dir: Option<String>,
) -> Result<String, String> {
    sftp_relay_core(
        &state,
        &EventSink::from(&app),
        src,
        dest_dir,
        name,
        local_dir,
    )
    .await
}

/// sftp_relay 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_relay_core(
    state: &AppState,
    sink: &EventSink,
    src: String,
    dest_dir: String,
    name: String,
    local_dir: Option<String>,
) -> Result<String, String> {
    ensure_plugin(state, "sftp")?;
    let root = remote_temp::resolve_temp_dir(local_dir.as_deref());
    state.temp_roots.register(&root);
    let (id, flag) = register_transfer_cancel(state, "sftp:");
    let result = sftp_relay_inner(state, sink, &src, &dest_dir, &name, &root, &id, &flag).await;
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

/// 中转路径分流（v0.44.0）：解析两侧 authority 后按「源条目类型 × 会话」选通道——
/// - **流式管道**（跨会话的常规文件）：A 端滑动窗口 READ → 有界 channel → B 端滑动窗口
///   WRITE，内存占用 O(窗口)，吞吐 = max(A, B) 链路极限；B 端先写暂存名、完成后
///   覆盖改名，失败/取消删暂存，目标不留半成品。
/// - **临时目录暂存**（目录 / 符号链接 / 源目标同一会话）：递归下载 → 递归上传，
///   B 端零风险但占盘且时间为两段之和。同一会话流式会因读写共抢一把会话锁互等，必须回退。
#[cfg(feature = "sftp")]
#[allow(clippy::too_many_arguments)]
async fn sftp_relay_inner(
    state: &AppState,
    sink: &EventSink,
    src: &str,
    dest_dir: &str,
    name: &str,
    root: &std::path::Path,
    id: &str,
    flag: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<String, String> {
    let (src_authority, src_remote) = sftp::parse_sftp_path(src)?;
    let (su, sh, sp) = sftp::parse_authority(&src_authority)?;
    let src_key = sftp::pool_key(&su, &sh, sp);
    let (dst_authority, dst_dir_remote) = sftp::parse_sftp_path(dest_dir)?;
    let (du, dh, dp) = sftp::parse_authority(&dst_authority)?;
    let dst_key = sftp::pool_key(&du, &dh, dp);

    let attrs = {
        let lease = state.sftp_pool.acquire(&src_key).await?;
        let mut g = lease.lock().await;
        g.stat(&src_remote).await?
    };
    if !attrs.is_dir && !attrs.is_symlink && src_key != dst_key {
        return sftp_relay_stream(
            state,
            sink,
            &src_key,
            &dst_key,
            &src_remote,
            &dst_authority,
            &dst_dir_remote,
            name,
            attrs.size,
            id,
            flag,
        )
        .await;
    }
    sftp_relay_staged(state, sink, src, dest_dir, name, root, id, flag).await
}

/// 流式中转：单文件跨会话（v0.44.0）。A/B 两半各持一侧会话租约经 join! 并发驱动
/// （分流保证 src_key ≠ dst_key；两侧租约按 key 排序获取，避免双向并发中转死锁）。
#[cfg(feature = "sftp")]
#[allow(clippy::too_many_arguments)]
async fn sftp_relay_stream(
    state: &AppState,
    sink: &EventSink,
    src_key: &str,
    dst_key: &str,
    src_remote: &str,
    dst_authority: &str,
    dst_dir_remote: &str,
    name: &str,
    total: u64,
    id: &str,
    flag: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<String, String> {
    // 按 pool key 排序获取两侧租约，避免反向并发中转互相等待造成死锁
    let (src_lease, dst_lease) = if src_key < dst_key {
        let s = state.sftp_pool.acquire(src_key).await?;
        let d = state.sftp_pool.acquire(dst_key).await?;
        (s, d)
    } else {
        let d = state.sftp_pool.acquire(dst_key).await?;
        let s = state.sftp_pool.acquire(src_key).await?;
        (s, d)
    };
    let final_path = sftp::join_remote(dst_dir_remote, name);
    // B 端暂存名：传完覆盖改名落地，失败/取消删除——目标端不留半成品；
    // pid+序号防并发同名中转互踩。进程崩溃可能在目标端残留 .part 文件（可手动删除），
    // 退出清理只覆盖本地暂存目录，远端无从打扫。
    let partial = format!("{final_path}.rdir-{}.part", remote_temp::relay_suffix());
    let (tx, rx) = tokio::sync::mpsc::channel(sftp::RELAY_WINDOW);

    // A 端：滑动窗口读 → channel。不报进度（进度以 B 端确认字节为准——落到目标的才算数）。
    let flag_r = flag.clone();
    let reader = {
        let src_lease = &src_lease;
        async move {
            let mut g = src_lease.lock().await;
            g.download_pipe(src_remote, total, tx, |_done, _total| {
                !flag_r.load(std::sync::atomic::Ordering::Relaxed)
            })
            .await
        }
    };
    // B 端：channel → 滑动窗口写。进度帧 = 已确认字节（与 upload 同语义：确认才算完成）
    let mut throttle = progress::Throttle::new();
    let sink_w = sink.clone();
    let id_w = id.to_string();
    let name_w = name.to_string();
    let flag_w = flag.clone();
    let partial_w = partial.clone();
    let writer = {
        let dst_lease = dst_lease;
        async move {
            let mut g = dst_lease.lock().await;
            g.upload_pipe(&partial_w, total, rx, move |acked, t| {
                if flag_w.load(std::sync::atomic::Ordering::Relaxed) {
                    return false;
                }
                if throttle.ready() {
                    let mut p = progress::TransferProgress::start("upload", &name_w, 1);
                    p.id = Some(id_w.clone());
                    p.file_done = acked;
                    p.file_total = t;
                    progress::emit(&sink_w, &p);
                }
                true
            })
            .await
        }
    };
    let (r, w) = tokio::join!(reader, writer);
    // 改名落地；任一半失败（含取消）删 B 端暂存。源端只读、无需清理。
    let result = match (r, w) {
        (Ok(delivered), Ok(acked)) if delivered == acked && delivered == total => {
            match state.sftp_pool.acquire(dst_key).await {
                Ok(dst_lease) => {
                    let mut g = dst_lease.lock().await;
                    match g.rename_over(&partial, &final_path).await {
                        Ok(()) => Ok(format!("sftp://{dst_authority}{final_path}")),
                        Err(e) => Err(e),
                    }
                }
                Err(e) => Err(e),
            }
        }
        (Err(e), _) => Err(e),
        (_, Err(e)) => Err(e),
        _ => Err("中转数据不完整：源端交付与目标端确认字节数不一致".into()),
    };
    if result.is_err() {
        if let Ok(dst_lease) = state.sftp_pool.acquire(dst_key).await {
            let mut g = dst_lease.lock().await;
            let _ = g.remove(&partial).await;
        }
    }
    emit_sftp_transfer_end(sink, "upload", id, 1, &result);
    result
}

/// 暂存中转：目录 / 符号链接 / 同会话（v0.44.0 前的唯一通道）。两段共用一个取消 id；
/// 每段操作各自取租约（先下后上，不嵌套持有两侧连接）。
#[cfg(feature = "sftp")]
#[allow(clippy::too_many_arguments)]
async fn sftp_relay_staged(
    state: &AppState,
    sink: &EventSink,
    src: &str,
    dest_dir: &str,
    name: &str,
    root: &std::path::Path,
    id: &str,
    flag: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<String, String> {
    let stage = remote_temp::relay_stage_dir(root, &sftp::host_of(src)?);
    // pid 复用恰好撞上崩溃残留的同名暂存目录：先清掉，避免旧内容被并入上传
    remote_temp::remove_tree_best_effort(&stage);
    std::fs::create_dir_all(&stage).map_err(|e| format!("创建临时目录失败：{e}"))?;
    let result = sftp_relay_staged_run(state, sink, src, dest_dir, name, &stage, id, flag).await;
    // 暂存用完即删；host 目录变空则一并移除（仍有打开下载的文件时删除失败、原样保留）
    remote_temp::remove_tree_best_effort(&stage);
    if let Some(host_dir) = stage.parent() {
        let _ = std::fs::remove_dir(host_dir);
    }
    result
}

/// 中转两段：先下后上顺序执行
#[cfg(feature = "sftp")]
#[allow(clippy::too_many_arguments)]
async fn sftp_relay_staged_run(
    state: &AppState,
    sink: &EventSink,
    src: &str,
    dest_dir: &str,
    name: &str,
    stage: &std::path::Path,
    id: &str,
    flag: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<String, String> {
    // 计划阶段：遍历远程源树统计文件数（期间响应取消；尚未出进度，失败直接返回）
    let plan = sftp::download_plan(&state.sftp_pool, src, flag).await?;
    let mut cb = sftp_xfer_progress(
        sink.clone(),
        "download",
        id.to_string(),
        transfer_label(src, "下载中…"),
        plan.files,
        flag.clone(),
    );
    let staged = match sftp::download_to_named(
        &state.sftp_pool,
        &stage.to_string_lossy(),
        src,
        true,
        sftp::NameMode::Preserve,
        &mut cb,
    )
    .await
    {
        Ok(p) => p,
        Err(e) => {
            let r: Result<String, String> = Err(e);
            emit_sftp_transfer_end(sink, "download", id, plan.files, &r);
            return r;
        }
    };
    // 上传段分母按暂存树重新统计（下载中远端变化时以实际落盘为准）
    let up_plan = sftp::upload_plan(&staged).unwrap_or(sftp::TransferPlan {
        files: plan.files,
        bytes: plan.bytes,
    });
    let mut cb = sftp_xfer_progress(
        sink.clone(),
        "upload",
        id.to_string(),
        transfer_label(name, "上传中…"),
        up_plan.files,
        flag.clone(),
    );
    let result = sftp::upload_path(&state.sftp_pool, &staged, dest_dir, name, &mut cb).await;
    emit_sftp_transfer_end(sink, "upload", id, up_plan.files, &result);
    result
}

/// 远程新建目录
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_mkdir(
    state: tauri::State<'_, AppState>,
    dir: String,
    name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    sftp::mkdir(&state.sftp_pool, &dir, &name).await
}

/// 远程新建空文件
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_create_file(
    state: tauri::State<'_, AppState>,
    dir: String,
    name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    sftp::create_file(&state.sftp_pool, &dir, &name).await
}

/// 远程删除（目录仅空目录；文件直接删除）
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_delete(state: tauri::State<'_, AppState>, paths: Vec<String>) -> Result<(), String> {
    ensure_plugin(&state, "sftp")?;
    sftp::delete_entries(&state.sftp_pool, &paths).await
}

/// 远程重命名
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_rename(
    state: tauri::State<'_, AppState>,
    path: String,
    new_name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    sftp::rename_entry(&state.sftp_pool, &path, &new_name).await
}

/// 远程移动（剪切粘贴到同一台服务器：服务器端一次 rename_over，不走中转）
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_move_entry(
    state: tauri::State<'_, AppState>,
    src: String,
    dest_dir: String,
    name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "sftp")?;
    sftp::move_entry(&state.sftp_pool, &src, &dest_dir, &name).await
}

/// 扫描粘贴到远程目录前的同名冲突（源可为本地路径或 sftp URL；语义与本地
/// scan_conflicts 同构，冲突结构复用 ops::Conflict，前端经同一 ConflictDialog 裁决）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_scan_conflicts(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    dest: String,
) -> Result<Vec<ops::Conflict>, String> {
    ensure_plugin(&state, "sftp")?;
    // 不预持池锁：扫描内部各远程操作即取即放（持锁扫描会串行卡住全部 SFTP 命令）
    sftp::scan_conflicts(&state.sftp_pool, &paths, &dest).await
}

/// 扫描「远程 → 本地」粘贴前的同名冲突（源 sftp URL，目标本地目录）。冲突结构
/// 复用 ops::Conflict，前端经同一 ConflictDialog 裁决（替换此前的静默加序号）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_scan_download_conflicts(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    dest: String,
) -> Result<Vec<ops::Conflict>, String> {
    ensure_plugin(&state, "sftp")?;
    sftp::scan_download_conflicts(&state.sftp_pool, &paths, &dest).await
}

// ==================== NFS 插件命令（v0.40 无条件编译；InProcess/伴生插件由 NfsHandle 分发，事件/取消与 SFTP 同构） ====================

/// 下载 NFS 文件到临时目录，返回本地路径（供打开）
#[tauri::command]
async fn nfs_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
    local_dir: Option<String>,
) -> Result<String, String> {
    ensure_plugin(&state, "nfs")?;
    let sink = EventSink::from(&app);
    let temp_dir = remote_temp::resolve_temp_dir(local_dir.as_deref());
    let name = transfer_label(&path, "下载中…");
    let mut throttle = progress::Throttle::new();
    let result = state
        .nfs
        .download(path, &temp_dir, &mut |done, total| {
            if done < total && !throttle.ready() {
                return;
            }
            let mut p = progress::TransferProgress::start("download", &name, 1);
            p.file_done = done;
            p.file_total = total;
            progress::emit(&sink, &p);
        })
        .await;
    emit_transfer_done(&sink, "download", &name);
    result
}

/// 下载 NFS 路径（文件或目录）到指定本地目录（粘贴/拖拽 远程→本地，递归）
#[tauri::command]
async fn nfs_download_to(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    local_dir: String,
    path: String,
    overwrite: Option<bool>,
) -> Result<String, String> {
    ensure_plugin(&state, "nfs")?;
    let sink = EventSink::from(&app);
    let label = transfer_label(&path, "下载中…");
    let (id, flag) = register_transfer_cancel(&state, "sftp:");
    // 计划阶段：遍历远程树统计文件数（多个 RTT，期间响应取消）
    let plan = match state.nfs.download_plan(path.clone(), flag.clone()).await {
        Ok(p) => p,
        Err(e) => {
            state.transfer_cancels.lock().unwrap().remove(&id);
            return Err(e);
        }
    };
    let mut throttle = progress::Throttle::new();
    let mut done_files = 0usize;
    let mut cur_label = label.clone();
    let id_task = id.clone();
    let sink_task = sink.clone();
    let result = state
        .nfs
        .download_to(
            local_dir,
            path,
            overwrite.unwrap_or(false),
            &mut move |ev| {
                if flag.load(std::sync::atomic::Ordering::Relaxed) {
                    return false;
                }
                let mut p = progress::TransferProgress::start("download", &cur_label, plan.files);
                p.id = Some(id_task.clone());
                match ev {
                    nfs_backend::XferEvent::Start { label: l } => {
                        cur_label = l;
                        throttle.reset();
                    }
                    nfs_backend::XferEvent::Bytes { done, total } => {
                        if throttle.ready() {
                            p.file_done = done;
                            p.file_total = total;
                            p.done_files = done_files;
                            progress::emit(&sink_task, &p);
                        }
                        return true;
                    }
                    nfs_backend::XferEvent::EntryDone => done_files += 1,
                }
                p.label = cur_label.clone();
                p.done_files = done_files;
                progress::emit(&sink_task, &p);
                true
            },
        )
        .await;
    state.transfer_cancels.lock().unwrap().remove(&id);
    emit_sftp_transfer_end(&sink, "download", &id, plan.files, &result);
    result
}

/// 上传本地路径（文件或目录）到 NFS 远程目录（拖拽/粘贴，递归）
#[tauri::command]
async fn nfs_upload(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    local: String,
    dest: String,
    name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "nfs")?;
    let sink = EventSink::from(&app);
    let label = transfer_label(&name, "上传中…");
    // 计划阶段：统计本地树（纯本地遍历，快）；失败回退单文件分母，不阻塞传输
    let plan = nfs_backend::upload_plan(&local)
        .unwrap_or(nfs_backend::TransferPlan { files: 1, bytes: 0 });
    let (id, flag) = register_transfer_cancel(&state, "sftp:");
    let mut throttle = progress::Throttle::new();
    let mut done_files = 0usize;
    let mut cur_label = label.clone();
    let id_task = id.clone();
    let sink_task = sink.clone();
    let result = state
        .nfs
        .upload_path(local, dest, name, &mut move |ev| {
            if flag.load(std::sync::atomic::Ordering::Relaxed) {
                return false;
            }
            let mut p = progress::TransferProgress::start("upload", &cur_label, plan.files);
            p.id = Some(id_task.clone());
            match ev {
                nfs_backend::XferEvent::Start { label: l } => {
                    cur_label = l;
                    throttle.reset();
                }
                nfs_backend::XferEvent::Bytes { done, total } => {
                    if throttle.ready() {
                        p.file_done = done;
                        p.file_total = total;
                        p.done_files = done_files;
                        progress::emit(&sink_task, &p);
                    }
                    return true;
                }
                nfs_backend::XferEvent::EntryDone => done_files += 1,
            }
            p.label = cur_label.clone();
            p.done_files = done_files;
            progress::emit(&sink_task, &p);
            true
        })
        .await;
    state.transfer_cancels.lock().unwrap().remove(&id);
    emit_sftp_transfer_end(&sink, "upload", &id, plan.files, &result);
    result
}

/// NFS 远程新建目录
#[tauri::command]
async fn nfs_mkdir(
    state: tauri::State<'_, AppState>,
    dir: String,
    name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "nfs")?;
    state.nfs.mkdir(dir, name).await
}

/// NFS 远程新建空文件
#[tauri::command]
async fn nfs_create_file(
    state: tauri::State<'_, AppState>,
    dir: String,
    name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "nfs")?;
    state.nfs.create_file(dir, name).await
}

/// NFS 远程删除（目录递归删；文件直接删）
#[tauri::command]
async fn nfs_delete(state: tauri::State<'_, AppState>, paths: Vec<String>) -> Result<(), String> {
    ensure_plugin(&state, "nfs")?;
    state.nfs.delete_entries(paths).await
}

/// NFS 远程重命名
#[tauri::command]
async fn nfs_rename(
    state: tauri::State<'_, AppState>,
    path: String,
    new_name: String,
) -> Result<String, String> {
    ensure_plugin(&state, "nfs")?;
    state.nfs.rename_entry(path, new_name).await
}

// ==================== 远程打开临时目录（后端无关，服务 SFTP / HTTP 等） ====================

/// 远程文件打开临时目录的占用信息（路径/文件数/字节；设置页与清理菜单展示用）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteTempInfo {
    path: String,
    files: u32,
    bytes: u64,
}

/// 查询远程文件打开临时目录占用（未配置时为默认 <temp>/r-dir-remote）
#[tauri::command]
fn remote_temp_info(local_dir: Option<String>) -> RemoteTempInfo {
    let dir = remote_temp::resolve_temp_dir(local_dir.as_deref());
    let (bytes, files) = remote_temp::temp_usage(&dir);
    RemoteTempInfo {
        path: dir.to_string_lossy().to_string(),
        files,
        bytes,
    }
}

/// 清空远程文件打开临时目录，返回释放的字节数
#[tauri::command]
fn remote_temp_clear(local_dir: Option<String>) -> Result<u64, String> {
    remote_temp::clear_temp(&remote_temp::resolve_temp_dir(local_dir.as_deref()))
}

/// 导出服务器清单到目标文件（前端 save 对话框给路径）。
/// 已保存的密码/口令以密文带走。存在明文保存的密码时需要主密码（v0.31.1）：
/// 优先用调用方传入的 `master_key`，其次用本会话已解锁的内存密钥；都没有则返回
/// `NEED_MASTER_KEY:`，前端弹主密码框后带密码重试。拿到密码后就地加密并落盘
/// （本机清单一并升级为密文），导出时输入的密码顺手激活到内存。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_export_servers(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    target: String,
    exported_at: String,
    master_key: Option<String>,
) -> Result<sftp::servers::ExportOutcome, String> {
    sftp_export_servers_core(
        &state,
        &sftp_servers_path(&app)?,
        target,
        exported_at,
        master_key,
    )
    .await
}

/// sftp_export_servers 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_export_servers_core(
    state: &AppState,
    path: &std::path::PathBuf,
    target: String,
    exported_at: String,
    master_key: Option<String>,
) -> Result<sftp::servers::ExportOutcome, String> {
    ensure_plugin(&state, "sftp")?;
    let mut file = sftp::servers::load_file(&path);
    let provided = master_key.map(String::into_bytes);
    {
        let mut mem = state.master_key.lock().await;
        let key: Option<Vec<u8>> = provided.clone().or_else(|| mem.clone());
        if sftp::servers::seal_for_export(&mut file, key.as_deref())? {
            sftp::servers::save_file(&path, &file)?;
        }
        if mem.is_none() {
            if let Some(k) = provided {
                *mem = Some(k);
            }
        }
    }
    let encrypted = sftp::servers::has_ciphertext(&file);
    let export = sftp::servers::ExportFile {
        version: 1,
        exported_at,
        master_key_check: file.master_key_check.clone(),
        servers: file.servers.clone(),
    };
    let exported = export.servers.len();
    tauri::async_runtime::spawn_blocking(move || {
        let json = serde_json::to_string_pretty(&export).map_err(|e| e.to_string())?;
        std::fs::write(&target, json).map_err(|e| format!("写入导出文件失败：{e}"))
    })
    .await
    .map_err(|e| format!("导出任务失败：{e}"))??;
    Ok(sftp::servers::ExportOutcome {
        exported,
        encrypted,
    })
}

/// 导入服务器清单：密文经导入主密码解密 → 本机主密钥回填加密 → 按 id 去重合并。
/// 文件含密文而未提供主密码 → Err("NEED_MASTER_KEY: …")（前端弹主密码框后重试）。
#[cfg(feature = "sftp")]
#[tauri::command]
async fn sftp_import_servers(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    file_path: String,
    master_key: Option<String>,
) -> Result<sftp::servers::ImportOutcome, String> {
    sftp_import_servers_core(&state, &sftp_servers_path(&app)?, file_path, master_key).await
}

/// sftp_import_servers 核心（GUI 命令与 web 桥共用）
#[cfg(feature = "sftp")]
pub(crate) async fn sftp_import_servers_core(
    state: &AppState,
    path: &std::path::PathBuf,
    file_path: String,
    master_key: Option<String>,
) -> Result<sftp::servers::ImportOutcome, String> {
    ensure_plugin(&state, "sftp")?;
    let text = tauri::async_runtime::spawn_blocking(move || {
        std::fs::read_to_string(&file_path).map_err(|e| format!("读取导出文件失败：{e}"))
    })
    .await
    .map_err(|e| format!("读取任务失败：{e}"))??;
    let export = sftp::servers::parse_export(&text)?;
    let mut file = sftp::servers::load_file(&path);
    let outcome = {
        let mk = state.master_key.lock().await;
        let local_master: Option<&[u8]> = mk.as_deref();
        let import_master = master_key.as_deref().map(str::as_bytes);
        sftp::servers::import_merge(&mut file, &export, import_master, local_master)?
    };
    sftp::servers::save_file(&path, &file)?;
    Ok(outcome)
}

/// 目录路径补全。
#[tauri::command]
fn complete_path(input: String, cwd: String) -> Vec<String> {
    fs_ops::complete_path(&input, &cwd)
}

/// 地址栏输入解析：展开 "~"（主目录）与相对路径为绝对路径（v0.18）。
#[tauri::command]
fn resolve_path(input: String, cwd: String) -> String {
    fs_ops::resolve_path(&input, &cwd)
}

/// 枚举磁盘/卷。
#[tauri::command]
fn get_volumes() -> Vec<VolumeInfo> {
    volumes::list_volumes()
}

/// 快速访问目录（主目录、桌面、文档、下载、图片、音乐、影片）。
#[tauri::command]
fn get_quick_access() -> Vec<QuickAccessItem> {
    volumes::quick_access()
}

/// 获取当前用户主目录。
#[tauri::command]
fn get_home_dir() -> Result<String, String> {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "无法获取主目录".to_string())
}

/// 返回父目录；已是根目录时返回自身。
#[tauri::command]
fn parent_dir(path: String) -> Result<String, String> {
    if path.starts_with("http://") || path.starts_with("https://") {
        return Ok(http_autoindex::parent_http_url(&path).unwrap_or(path));
    }
    let p = std::path::Path::new(&path);
    match p.parent() {
        Some(parent) if parent.as_os_str() != p.as_os_str() => {
            Ok(parent.to_string_lossy().to_string())
        }
        _ => Ok(path),
    }
}

/// 生成传输任务 id（毫秒时间戳 + 进程内序号，够唯一且无依赖）
pub(crate) fn next_transfer_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("t{ts}-{n}")
}

/// 取消进行中的本地复制/移动（id 来自 transfer-progress 事件载荷）。
#[tauri::command]
fn cancel_transfer(state: tauri::State<'_, AppState>, id: String) {
    if let Some(flag) = state.transfer_cancels.lock().unwrap().get(&id) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

/// 复制条目到目标目录，返回实际创建路径（供撤销记录）。
#[tauri::command]
async fn copy_entries(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    dest: String,
) -> Result<Vec<String>, String> {
    let id = next_transfer_id();
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_task = id.clone();
    let sink = EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let n = paths.len();
        let mut done_entries = 0usize;
        let mut label = String::from("复制中…");
        let mut file_done = 0u64;
        let mut file_total = 0u64;
        let mut throttle = progress::Throttle::new();
        let r = ops::copy_entries(&paths, &dest, &mut |ev| {
            if flag.load(std::sync::atomic::Ordering::Relaxed) {
                return false;
            }
            match ev {
                ops::CbEvent::Start(name) => {
                    label = name.to_string();
                    file_done = 0;
                    file_total = 0;
                    throttle.reset();
                }
                ops::CbEvent::Bytes(done, total) => {
                    file_done = done;
                    file_total = total;
                    // 中间帧限频；每个文件的最后一帧随 EntryDone 立即发出
                    if !throttle.ready() {
                        return true;
                    }
                }
                ops::CbEvent::EntryDone => done_entries += 1,
            }
            let mut p = progress::TransferProgress::start("copy", &label, n);
            p.done_files = done_entries;
            p.file_done = file_done;
            p.file_total = file_total;
            p.id = Some(id_task.clone());
            progress::emit(&sink, &p);
            true
        });
        emit_transfer_end(&sink, "copy", &id_task, n, &r);
        r
    })
    .await
    .map_err(|e| e.to_string())?;
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

/// 移动条目到目标目录，返回 (源, 目标) 路径对（供撤销记录）。
#[tauri::command]
async fn move_entries(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    dest: String,
) -> Result<Vec<(String, String)>, String> {
    let id = next_transfer_id();
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_task = id.clone();
    let sink = EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let n = paths.len();
        let mut done_entries = 0usize;
        let mut label = String::from("移动中…");
        let mut file_done = 0u64;
        let mut file_total = 0u64;
        let mut throttle = progress::Throttle::new();
        let r = ops::move_entries(&paths, &dest, &mut |ev| {
            if flag.load(std::sync::atomic::Ordering::Relaxed) {
                return false;
            }
            match ev {
                ops::CbEvent::Start(name) => {
                    label = name.to_string();
                    file_done = 0;
                    file_total = 0;
                    throttle.reset();
                }
                ops::CbEvent::Bytes(done, total) => {
                    file_done = done;
                    file_total = total;
                    // 中间帧限频；每个文件的最后一帧随 EntryDone 立即发出
                    if !throttle.ready() {
                        return true;
                    }
                }
                ops::CbEvent::EntryDone => done_entries += 1,
            }
            let mut p = progress::TransferProgress::start("move", &label, n);
            p.done_files = done_entries;
            p.file_done = file_done;
            p.file_total = file_total;
            p.id = Some(id_task.clone());
            progress::emit(&sink, &p);
            true
        });
        emit_transfer_end(&sink, "move", &id_task, n, &r);
        r
    })
    .await
    .map_err(|e| e.to_string())?;
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

/// 传输结束（完成/失败/取消）统一发 done 事件：失败与取消也要终止进度条，
/// 取消时前端把文案收敛为「已取消」。
pub(crate) fn emit_transfer_end(
    sink: &EventSink,
    phase: &str,
    id: &str,
    total: usize,
    r: &Result<impl Sized, String>,
) {
    let zh = if phase == "copy" { "复制" } else { "移动" };
    let label = match r {
        Ok(_) => format!("{zh}完成"),
        Err(e) if is_cancelled(e) => "已取消".into(),
        Err(_) => "传输失败".into(),
    };
    progress::emit(
        sink,
        &progress::TransferProgress {
            phase: phase.into(),
            label,
            done_files: total,
            total_files: total,
            file_done: 0,
            file_total: 0,
            done: true,
            // v0.54 收尾帧带任务 id（同 emit_sftp_transfer_end，缺 id 会让面板行卡转圈）
            id: Some(id.to_string()),
        },
    );
}

/// 扫描复制/移动前需用户裁决的同名冲突（同名目录可合并，不返回冲突）。
#[tauri::command]
async fn scan_conflicts(paths: Vec<String>, dest: String) -> Result<Vec<ops::Conflict>, String> {
    tauri::async_runtime::spawn_blocking(move || ops::scan_conflicts(&paths, &dest))
        .await
        .map_err(|e| e.to_string())?
}

/// v0.28.0 目录复制语义：顶层同名目录重复检测 + `name (2)` 建议名。
#[tauri::command]
async fn scan_dir_duplicates(paths: Vec<String>, dest: String) -> Result<Vec<ops::DupDir>, String> {
    tauri::async_runtime::spawn_blocking(move || ops::scan_dir_duplicates(&paths, &dest))
        .await
        .map_err(|e| e.to_string())?
}

/// 按冲突裁决表复制，返回实际创建路径（供撤销记录）。
#[tauri::command]
async fn copy_entries_plan(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    dest: String,
    resolutions: std::collections::HashMap<String, ops::Resolution>,
) -> Result<Vec<String>, String> {
    let id = next_transfer_id();
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_task = id.clone();
    let sink = EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let n = paths.len();
        let mut done_entries = 0usize;
        let mut label = String::from("复制中…");
        let mut file_done = 0u64;
        let mut file_total = 0u64;
        let mut throttle = progress::Throttle::new();
        let r = ops::copy_entries_plan(&paths, &dest, &resolutions, &mut |ev| {
            if flag.load(std::sync::atomic::Ordering::Relaxed) {
                return false;
            }
            match ev {
                ops::CbEvent::Start(name) => {
                    label = name.to_string();
                    file_done = 0;
                    file_total = 0;
                    throttle.reset();
                }
                ops::CbEvent::Bytes(done, total) => {
                    file_done = done;
                    file_total = total;
                    // 中间帧限频；每个文件的最后一帧随 EntryDone 立即发出
                    if !throttle.ready() {
                        return true;
                    }
                }
                ops::CbEvent::EntryDone => done_entries += 1,
            }
            let mut p = progress::TransferProgress::start("copy", &label, n);
            p.done_files = done_entries;
            p.file_done = file_done;
            p.file_total = file_total;
            p.id = Some(id_task.clone());
            progress::emit(&sink, &p);
            true
        });
        emit_transfer_end(&sink, "copy", &id_task, n, &r);
        r
    })
    .await
    .map_err(|e| e.to_string())?;
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

/// 按冲突裁决表移动，返回 (源, 目标) 路径对（供撤销反向移动）。
#[tauri::command]
async fn move_entries_plan(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    dest: String,
    resolutions: std::collections::HashMap<String, ops::Resolution>,
) -> Result<Vec<(String, String)>, String> {
    let id = next_transfer_id();
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_task = id.clone();
    let sink = EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let n = paths.len();
        let mut done_entries = 0usize;
        let mut label = String::from("移动中…");
        let mut file_done = 0u64;
        let mut file_total = 0u64;
        let mut throttle = progress::Throttle::new();
        let r = ops::move_entries_plan(&paths, &dest, &resolutions, &mut |ev| {
            if flag.load(std::sync::atomic::Ordering::Relaxed) {
                return false;
            }
            match ev {
                ops::CbEvent::Start(name) => {
                    label = name.to_string();
                    file_done = 0;
                    file_total = 0;
                    throttle.reset();
                }
                ops::CbEvent::Bytes(done, total) => {
                    file_done = done;
                    file_total = total;
                    // 中间帧限频；每个文件的最后一帧随 EntryDone 立即发出
                    if !throttle.ready() {
                        return true;
                    }
                }
                ops::CbEvent::EntryDone => done_entries += 1,
            }
            let mut p = progress::TransferProgress::start("move", &label, n);
            p.done_files = done_entries;
            p.file_done = file_done;
            p.file_total = file_total;
            p.id = Some(id_task.clone());
            progress::emit(&sink, &p);
            true
        });
        emit_transfer_end(&sink, "move", &id_task, n, &r);
        r
    })
    .await
    .map_err(|e| e.to_string())?;
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

/// 把文件列表写入系统剪贴板（跨应用复制/剪切；cut=true 资源管理器粘贴时按移动处理）。
#[tauri::command]
fn clipboard_write_files(paths: Vec<String>, cut: Option<bool>) -> Result<(), String> {
    clipboard::write_file_list(&paths, cut.unwrap_or(false))
}

/// 系统剪贴板文件列表（跨应用粘贴）：paths + 剪切标志。
/// cut=null：该平台系统剪贴板不表达剪切语义（macOS），前端沿用应用内剪贴板的 op
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardFilesPayload {
    paths: Vec<String>,
    cut: Option<bool>,
}

/// 从系统剪贴板读取文件列表（跨应用粘贴），含剪切/移动语义标志。
#[tauri::command]
fn clipboard_read_files() -> Result<ClipboardFilesPayload, String> {
    clipboard::read_file_list().map(|f| ClipboardFilesPayload {
        paths: f.paths,
        cut: f.cut,
    })
}

/// 清空系统剪贴板：消费外部剪切（移动粘贴完成）后调用，避免残留失效的剪切项。
#[tauri::command]
fn clipboard_clear_files() {
    clipboard::clear()
}

/// 原生拖出（Windows：OLE 拖拽携带 CF_HDROP，浏览器上传投放区/资源管理器可接收）。
/// 阻塞到松手，返回投放效果（0 = 无目标/取消，1 = copy，2 = move，4 = 快捷方式）；
/// 空列表为 no-op（前端启动时的能力探测）。必须保持同步命令以在主线程执行。
/// cancel_on_right_button：拖动中按下右键取消（仅搜索结果拖拽传 true，缺省 false 行为不变）。
#[cfg(windows)]
#[tauri::command]
fn drag_out_files(paths: Vec<String>, cancel_on_right_button: Option<bool>) -> Result<u32, String> {
    drag_out::start(paths, cancel_on_right_button.unwrap_or(false))
}

/// 原生拖出（macOS：NSDraggingSession 携带 file URL——HTML5 uri-list 是纯文本
/// 载荷，Dock 废纸篓/Finder 拒收文件语义，见 drag_out.rs mac 模块注释）。
/// async 命令跑在 worker 线程：主线程发起会话后，worker 阻塞到 endedAtPoint
/// （对齐 Windows 阻塞语义，前端 dragOutFiles 的 promise 收尾时机依赖它）。
#[cfg(target_os = "macos")]
#[tauri::command]
async fn drag_out_files(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    cancel_on_right_button: Option<bool>,
) -> Result<u32, String> {
    // 空列表 = 能力探测 no-op（与 Windows 同语义，不发起会话）
    if paths.is_empty() {
        return Ok(0);
    }
    // mac 原生会话的 Esc 取消由系统处理；右键取消不支持（OLE DropSource 特有）。
    let _ = cancel_on_right_button;
    struct SendPtr(*mut std::ffi::c_void);
    unsafe impl Send for SendPtr {}
    let view = SendPtr(window.ns_view().map_err(|e| e.to_string())?);
    let rx = drag_out::arm_channel();
    window
        .run_on_main_thread(move || {
            let v = view;
            drag_out::start_main(paths, v.0);
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// 修饰键实时状态（v0.34：Windows 原生拖放投放时判定 Alt=移动）。
#[tauri::command]
fn query_modifiers() -> drag_out::Modifiers {
    drag_out::modifiers()
}

// ==================== macOS 无边框窗口缩放（v0.52） ====================
//
// 无边框窗口（decorations:false，无 Titled styleMask）的 tao toggleMaximize 走
// `setFrame:display:animate:` 且 animate=YES——AppKit 自带动画 ~0.4s（「太慢」）；
// 而直接 animate=NO 又完全无动画（用户反馈「生硬」）。折中方案：
// - 素（animate=false）：瞬时一步到位；
// - 雅（animate=true）：NSTimer 150ms easeOutCubic 步进插值（短平快，随素/雅开关）。

/// 雅模式的动画时长（秒）：与 --rdir-anim-dur(180ms) 同量级、更利落
#[cfg(target_os = "macos")]
const MAXIMIZE_ANIM_SECS: f64 = 0.15;

/// 进行中的最大化动画计时器：新动画发起时先 invalidate 旧的（帧停在当前位置，
/// 新动画从那里续走）。只在主线程触碰；Send 为满足 static 的 Sync 手写。
#[cfg(target_os = "macos")]
struct MaximizeTimer(#[allow(dead_code)] objc2::rc::Retained<objc2_foundation::NSTimer>);
#[cfg(target_os = "macos")]
unsafe impl Send for MaximizeTimer {}

#[cfg(target_os = "macos")]
static ACTIVE_MAXIMIZE_TIMER: std::sync::Mutex<Option<MaximizeTimer>> = std::sync::Mutex::new(None);

#[cfg(target_os = "macos")]
#[tauri::command]
fn window_toggle_maximize(
    window: tauri::WebviewWindow,
    animate: Option<bool>,
) -> Result<(), String> {
    if window.is_fullscreen().map_err(|e| e.to_string())? {
        // 全屏态不参与 zoom 语义（frame≈屏不含菜单栏区，会误判「非最大化」），
        // 交回全屏切换（全屏下按钮一般不可见，防御分支）
        return window.set_fullscreen(false).map_err(|e| e.to_string());
    }
    let ns_window = window.ns_window().map_err(|e| e.to_string())?;
    struct SendPtr(*mut std::ffi::c_void);
    unsafe impl Send for SendPtr {}
    let win_ptr = SendPtr(ns_window);
    let anim = animate.unwrap_or(false);
    window
        .run_on_main_thread(move || {
            let w = win_ptr;
            toggle_maximize_mac(w.0, anim);
        })
        .map_err(|e| e.to_string())
}

/// 主线程执行体：当前 frame ≈ 可见区 → 还原到保存帧；否则保存当前帧并放大。
#[cfg(target_os = "macos")]
fn toggle_maximize_mac(ns_window: *mut std::ffi::c_void, animate: bool) {
    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSScreen, NSWindow};
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    /// 还原帧 [x, y, w, h]（macOS 坐标系，直接喂回 setFrame）
    static SAVED_FRAME: std::sync::Mutex<Option<[f64; 4]>> = std::sync::Mutex::new(None);

    // ns_window 指针来自 tauri（窗口存续期内有效）；AppKit 调用必须在主线程
    let Some(win) = (unsafe { Retained::<NSWindow>::retain(ns_window as *mut NSWindow) }) else {
        return;
    };
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let visible = win
        .screen()
        .map(|s| s.visibleFrame())
        .or_else(|| NSScreen::mainScreen(mtm).map(|s| s.visibleFrame()));
    let Some(visible) = visible else { return };
    let frame = win.frame();
    let is_max = (frame.size.width - visible.size.width).abs() < 1.0
        && (frame.size.height - visible.size.height).abs() < 1.0;
    let target = if is_max {
        let saved = SAVED_FRAME.lock().ok().and_then(|mut s| s.take());
        match saved {
            Some([x, y, w, h]) => NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)),
            // 无还原帧（会话恢复即最大化等）：可见区居中默认尺寸
            None => {
                let w = 1200.0_f64.min(visible.size.width);
                let h = 800.0_f64.min(visible.size.height);
                NSRect::new(
                    NSPoint::new(
                        visible.origin.x + (visible.size.width - w) / 2.0,
                        visible.origin.y + (visible.size.height - h) / 2.0,
                    ),
                    NSSize::new(w, h),
                )
            }
        }
    } else {
        if let Ok(mut s) = SAVED_FRAME.lock() {
            *s = Some([
                frame.origin.x,
                frame.origin.y,
                frame.size.width,
                frame.size.height,
            ]);
        }
        visible
    };
    if !animate {
        win.setFrame_display_animate(target, false, false);
        return;
    }

    // 雅：NSTimer 步进动画（easeOutCubic，~150ms）。旧动画先停（帧停当前位置，
    // 新动画从那里续走），结束后计时器自 invalidate。
    if let Ok(mut slot) = ACTIVE_MAXIMIZE_TIMER.lock() {
        if let Some(t) = slot.take() {
            t.0.invalidate();
        }
    }
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicPtr, AtomicU32, Ordering};
    struct AnimState {
        win: AtomicPtr<NSWindow>,
        start: std::time::Instant,
        from: [f64; 4],
        to: [f64; 4],
        done: AtomicU32,
    }
    let state = std::sync::Arc::new(AnimState {
        win: AtomicPtr::new(ns_window as *mut NSWindow),
        start: std::time::Instant::now(),
        from: [
            frame.origin.x,
            frame.origin.y,
            frame.size.width,
            frame.size.height,
        ],
        to: [
            target.origin.x,
            target.origin.y,
            target.size.width,
            target.size.height,
        ],
        done: AtomicU32::new(0),
    });
    let st = std::sync::Arc::clone(&state);
    let block = block2::RcBlock::new(move |timer: NonNull<objc2_foundation::NSTimer>| {
        // 已被新动画取消（done 置位）：本帧直接退出（计时器由新命令 invalidate）
        if st.done.load(Ordering::Relaxed) == 1 {
            return;
        }
        let t = (st.start.elapsed().as_secs_f64() / MAXIMIZE_ANIM_SECS).min(1.0);
        let e = 1.0 - (1.0 - t).powi(3); // easeOutCubic
        let (f, to) = (st.from, st.to);
        let lerp = |a: f64, b: f64, p: f64| a + (b - a) * p;
        let rect = NSRect::new(
            NSPoint::new(lerp(f[0], to[0], e), lerp(f[1], to[1], e)),
            NSSize::new(lerp(f[2], to[2], e), lerp(f[3], to[3], e)),
        );
        // SAFETY: 窗口指针存续期内有效；仅主线程（timer 回调）触碰
        if let Some(win) = (unsafe { Retained::<NSWindow>::retain(st.win.load(Ordering::Relaxed)) })
        {
            win.setFrame_display_animate(rect, false, false);
        }
        if t >= 1.0 {
            st.done.store(1, Ordering::Relaxed);
            // SAFETY: 参数即触发本回调的计时器，runloop 保活至 invalidate
            unsafe { timer.as_ref().invalidate() };
        }
    });
    // SAFETY: NSTimer block 变体把计时器安排到当前（主线程）runloop
    let timer = unsafe {
        objc2_foundation::NSTimer::scheduledTimerWithTimeInterval_repeats_block(
            1.0 / 60.0,
            true,
            &block,
        )
    };
    if let Ok(mut slot) = ACTIVE_MAXIMIZE_TIMER.lock() {
        *slot = Some(MaximizeTimer(timer));
    }
}

/// 重命名条目，返回新路径。
#[tauri::command]
async fn rename_entry(path: String, new_name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ops::rename_entry(&path, &new_name))
        .await
        .map_err(|e| e.to_string())?
}

/// 删除条目（进回收站）。
#[tauri::command]
async fn delete_entries(paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || ops::delete_entries(&paths))
        .await
        .map_err(|e| e.to_string())?
}

/// 永久删除条目（绕过回收站）。
#[tauri::command]
async fn permanent_delete_entries(paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || ops::permanent_delete_entries(&paths))
        .await
        .map_err(|e| e.to_string())?
}

/// 从回收站还原条目（撤销删除），返回还原的路径。
#[tauri::command]
async fn restore_from_trash(paths: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || ops::restore_from_trash(&paths))
        .await
        .map_err(|e| e.to_string())?
}

/// 新建文件夹。
#[tauri::command]
async fn create_dir(parent: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ops::create_dir(&parent, &name))
        .await
        .map_err(|e| e.to_string())?
}

/// 新建空文件。
#[tauri::command]
async fn create_file(parent: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ops::create_file(&parent, &name))
        .await
        .map_err(|e| e.to_string())?
}

/// 内容搜索（VSCode 风格，默认字面量关键词；默认仅当前层；maxDepth 限递归层数，None 不限；
/// excludeGlobs 为 vscode 风格排除模式，目录整棵剪枝）。
#[tauri::command]
async fn search_content(
    query: String,
    dir: String,
    recursive: bool,
    case_sensitive: bool,
    include_hidden: bool,
    use_regex: bool,
    max_depth: Option<usize>,
    exclude_globs: Option<Vec<String>>,
) -> Result<Vec<SearchMatch>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search::search_content(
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
}

/// 快速文件检索（fd 语义：正则 / 通配符 + 递归）。
#[tauri::command]
async fn find_files(
    pattern: String,
    dir: String,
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
    tauri::async_runtime::spawn_blocking(move || {
        find::find_files_filtered(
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
}

// ==================== 全盘索引命令（v0.45，默认关闭） ====================

/// 索引状态（phase/条目数/上次扫描/错误数/roots）：设置分区与搜索面板轮询用，
/// 顺带把插件开关同步进后台线程
#[cfg(feature = "index")]
#[tauri::command]
async fn index_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<indexer::IndexStatusView, String> {
    let ix = indexer::ensure(
        &paths::config_dir(&app)?,
        plugins::plugin_enabled(&state.plugins, "index-search"),
    );
    ix.sync_enabled(&state.plugins);
    Ok(ix.status())
}

/// 全盘索引搜索（gram 交集亚毫秒级；regex/glob 模式线性扫描较重，spawn_blocking 包裹；
/// show_hidden=false 过滤 `.` 开头条目，与 fd/当前层隐藏灯同语义）
#[cfg(feature = "index")]
#[tauri::command]
async fn index_search(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    query: String,
    case_sensitive: bool,
    glob: bool,
    regex: bool,
    is_dir: Option<bool>,
    exts: Option<Vec<String>>,
    show_hidden: Option<bool>,
    min_size: Option<u64>,
    max_size: Option<u64>,
    after_ms: Option<i64>,
    before_ms: Option<i64>,
) -> Result<Vec<indexer::IndexHit>, String> {
    let ix = indexer::ensure(
        &paths::config_dir(&app)?,
        plugins::plugin_enabled(&state.plugins, "index-search"),
    );
    // spawn_blocking 需要 owned 数据：插件开关表克隆一份（同 web 桥的处理）
    let enabled_map = state.plugins.enabled.lock().unwrap().clone();
    let show_hidden = show_hidden.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let ps = plugins::PluginState {
            enabled: std::sync::Mutex::new(enabled_map),
        };
        indexer::search_checked(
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
}

/// 手动全量重建（后台线程 ≤2s 内响应；构建期间旧索引继续可查）
#[cfg(feature = "index")]
#[tauri::command]
async fn index_rebuild(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let ix = indexer::ensure(
        &paths::config_dir(&app)?,
        plugins::plugin_enabled(&state.plugins, "index-search"),
    );
    ix.rebuild();
    Ok(())
}

/// 索引配置读取（roots + 排除清单）
#[cfg(feature = "index")]
#[tauri::command]
async fn index_get_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<indexer::IndexConfigFile, String> {
    let ix = indexer::ensure(
        &paths::config_dir(&app)?,
        plugins::plugin_enabled(&state.plugins, "index-search"),
    );
    Ok(ix.get_config())
}

/// 索引配置写入：落盘 index.json（roots/排除清单/名字级排除/隐藏开关/文件类型
/// 模式/例行间隔 0=仅事件/实时监视开关）；指纹与选项变化由后台线程检测后自动
/// 生效（重建/重建监视器）
#[cfg(feature = "index")]
#[tauri::command]
async fn index_set_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    roots: Vec<String>,
    exclusions: Vec<String>,
    name_exclusions: Vec<String>,
    index_hidden: bool,
    file_mode: String,
    exclude_exts: Vec<String>,
    include_exts: Vec<String>,
    rescan_interval_secs: u64,
    watch_enabled: bool,
) -> Result<(), String> {
    let ix = indexer::ensure(
        &paths::config_dir(&app)?,
        plugins::plugin_enabled(&state.plugins, "index-search"),
    );
    ix.set_config(
        roots,
        exclusions,
        name_exclusions,
        index_hidden,
        file_mode,
        exclude_exts,
        include_exts,
        rescan_interval_secs,
        watch_enabled,
    )
}

/// Windows：显式设置进程 AppUserModelID，让任务栏把 R-Dir 当作独立应用
/// （正确分组 / 固定到任务栏 / 通知显示应用名，而非挂到 WebView2 或通用宿主名下）。
#[cfg(target_os = "windows")]
fn set_app_user_model_id(id: &str) {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "shell32")]
    extern "system" {
        fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
    }
    let wide: Vec<u16> = std::ffi::OsStr::new(id)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    // 失败（旧系统 / 无 shell32）不影响功能，忽略返回值
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(wide.as_ptr());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // v0.60 卸载/恢复：在 Tauri/WebView2 初始化之前还原注册表并拉起 explorer。
    // 放在最前面，确保 WebView2 损坏时也能恢复（卸载钩子依赖此入口）。
    if std::env::args().any(|a| a == "--restore-shell") {
        #[cfg(target_os = "windows")]
        {
            shellmode::restore_all();
            shellmode::start_explorer();
        }
        return;
    }
    let mut builder = tauri::Builder::default()
        .manage(AppState::default())
        .manage(TrayLabels::default());
    // v0.46 系统打开转发：冷启动 argv（Explorer 右键 / CLI / Finder Open With）入队，
    // 前端挂载后 launch_paths_take 拉取；二次实例与 macOS odoc 走 open://paths 事件
    let launch_paths = LaunchPaths::default();
    launch_paths
        .pending
        .lock()
        .unwrap()
        .extend(collect_path_args(std::env::args().skip(1)));
    builder = builder.manage(launch_paths);
    #[cfg(feature = "share")]
    {
        builder = builder.manage(share::ShareState::default());
    }
    builder = builder.setup(|app| {
        #[cfg(target_os = "windows")]
        set_app_user_model_id("com.rfm.app");
        // Windows：禁用 WebView2 浏览器加速键。Ctrl+J（下载弹窗「下载的文件将在此显示」）、
        // Ctrl+F（查找）、Ctrl+P（打印）、Ctrl+R/F5（整页刷新）、Ctrl+±（缩放）、F12 等
        // 由 WebView2 优先处理，页面 JS 收不到（应用快捷键被劫持，典型：Ctrl+J = 上下分屏
        // 变成弹下载面板）。关闭后全部按键直达页面由 keymap.ts 分发；文本编辑键
        // （Ctrl+C/V/X/A/Z、Home/End 等）不受此设置影响。等价于 wry 的
        // with_browser_accelerator_keys(false)（Tauri 2.11 尚未透传该选项，#16306）。
        #[cfg(target_os = "windows")]
        {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
            use windows_webview::core::Interface;
            for w in app.webview_windows().values() {
                let _ = w.with_webview(move |webview| unsafe {
                    let Ok(core) = webview.controller().CoreWebView2() else {
                        return;
                    };
                    let Ok(settings) = core.Settings() else {
                        return;
                    };
                    if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                        let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                    }
                });
            }
        }
        let state = app.state::<AppState>();
        plugins::init(app.handle(), &state.plugins);
        // 全盘索引后台线程（v0.45）：默认关闭（插件面板启用后开始构建/查询）。
        // 启动即挂线程：快照加载 <1s 恢复，无快照时空闲节流全量构建
        #[cfg(feature = "index")]
        indexer::ensure(
            &paths::config_dir(app.handle())?,
            plugins::plugin_enabled(&state.plugins, "index-search"),
        );
        // v0.40 NFS 后端定型：InProcess（feature = "nfs"）或伴生进程插件（安装根定位）
        state.nfs.init(
            paths::config_dir(app.handle())
                .ok()
                .map(|d| d.join("plugins")),
        );
        // 命令补全索引预热（后台线程）：优先加载磁盘缓存，PATH 签名变化才重扫，
        // 避免首次在地址栏输入裸词时全量扫描 PATH 卡住主线程
        cmdrun::warm_cache_async(
            state.cmd_cache.clone(),
            cmdrun::index_path(app.handle()),
            plugins::plugin_enabled(&state.plugins, "cmdrun"),
        );
        // 磁盘/卷热插拔监视（v0.27）：挂载/卸载/推出后推送最新列表，侧边栏即时刷新
        // 事件出口：桌面实现（tauri emit）；web 模式（rdir-web）将以广播实现注入
        let sink = EventSink::from(app.handle().clone());
        volumes::spawn_watcher(sink.clone());
        // 打开目录内容监视（v0.26.1）：程序外新增/删除文件推送 fs://changed，窗体即时刷新
        fs_watch::spawn_fs_watcher(sink);
        // v0.60 默认文件管理器 / Win+E：便携版路径修复、恢复托盘与热键、后台启动
        #[cfg(target_os = "windows")]
        {
            shellmode::auto_repair();
            // v0.60 默认值：Win+E 接管默认开启；默认文件管理器（A）保持默认关闭。
            // 只应用一次，用户手动关闭后不再自动打开。
            let _ = shellmode::apply_defaults(&shellmode::exe_path());
            let mode = shellmode::status();
            let background = std::env::args().any(|a| a == "--background");
            if mode.win_e || background {
                // 托盘/热键 API 内部 run_on_main_thread + 阻塞等待，不能在 setup（主线程）调用；
                // 子线程排队的任务会在事件循环启动后由主线程执行。
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    // 托盘只创建一次，且内部与前端文案同步共用 TRAY_LOCK 串行
                    ensure_tray(&handle);
                    if mode.win_e {
                        let _ = register_win_e(&handle);
                    }
                    if background {
                        if let Some(w) = handle.get_webview_window("main") {
                            let _ = w.hide();
                        }
                    }
                });
            }
        }
        Ok(())
    });
    // 注意：tauri Builder::invoke_handler 是“覆盖”语义（后调覆盖先调），
    // 因此所有命令必须合并到同一个 generate_handler! 中，用 cfg 属性按 feature 裁剪，
    // 否则 v0.7 独立 share 块会覆盖掉 sftp 块的全部命令（曾导致 list_dir/sftp 丢失）。
    builder = builder.invoke_handler(tauri::generate_handler![
        list_dir,
        complete_path,
        resolve_path,
        get_volumes,
        get_quick_access,
        get_home_dir,
        parent_dir,
        paths::is_portable_mode,
        stat_path,
        stat_paths,
        copy_entries,
        move_entries,
        cancel_transfer,
        allow_exit,
        fs_watch::fs_watch_set,
        iconpos::icon_positions_load,
        iconpos::icon_positions_save,
        thumbs::thumb_get,
        preview::preview_data,
        preview::probe_local_file,
        sheet_preview::sheet_info,
        sheet_preview::sheet_read,
        sheet_preview::sheet_search,
        xml_preview::xml_outline,
        native_icon::native_icon_get,
        scan_conflicts,
        scan_dir_duplicates,
        copy_entries_plan,
        move_entries_plan,
        clipboard_write_files,
        clipboard_read_files,
        clipboard_clear_files,
        // 原生拖出仅 windows/macos 有命令实现（拖出.rs 双平台），linux 编译需裁剪
        #[cfg(any(windows, target_os = "macos"))]
        drag_out_files,
        query_modifiers,
        #[cfg(target_os = "macos")]
        window_toggle_maximize,
        rename_entry,
        delete_entries,
        permanent_delete_entries,
        restore_from_trash,
        fslock::probe_file_lock,
        fslock::kill_process,
        create_dir,
        create_file,
        search_content,
        find_files,
        launch_paths_take,
        shell_integration_status,
        shell_integration_register,
        shell_integration_unregister,
        shell_mode_status,
        shell_mode_set_tray_labels,
        default_manager_enable,
        default_manager_disable,
        win_e_enable,
        win_e_disable,
        win_e_retry,
        restart_explorer,
        create_shortcuts,
        #[cfg(feature = "index")]
        index_status,
        #[cfg(feature = "index")]
        index_search,
        #[cfg(feature = "index")]
        index_rebuild,
        #[cfg(feature = "index")]
        index_get_config,
        #[cfg(feature = "index")]
        index_set_config,
        #[cfg(feature = "sftp")]
        sftp_list_servers,
        #[cfg(feature = "sftp")]
        sftp_save_server,
        #[cfg(feature = "sftp")]
        sftp_remove_server,
        #[cfg(feature = "sftp")]
        sftp_master_key_status,
        #[cfg(feature = "sftp")]
        sftp_set_master_key,
        #[cfg(feature = "sftp")]
        sftp_reset_master_key,
        #[cfg(feature = "sftp")]
        sftp_connect,
        #[cfg(feature = "sftp")]
        sftp_cancel_connect,
        #[cfg(feature = "sftp")]
        sftp_disconnect,
        #[cfg(feature = "sftp")]
        sftp_download,
        #[cfg(feature = "sftp")]
        sftp_download_to,
        #[cfg(feature = "sftp")]
        sftp_upload,
        // v0.44.0 SFTP↔SFTP 经临时目录中转
        #[cfg(feature = "sftp")]
        sftp_relay,
        #[cfg(feature = "sftp")]
        sftp_mkdir,
        #[cfg(feature = "sftp")]
        sftp_create_file,
        #[cfg(feature = "sftp")]
        sftp_delete,
        #[cfg(feature = "sftp")]
        sftp_rename,
        #[cfg(feature = "sftp")]
        sftp_move_entry,
        // 粘贴到远程前的同名冲突扫描（源可为本地路径或 sftp URL）
        #[cfg(feature = "sftp")]
        sftp_scan_conflicts,
        // 粘贴到本地前的同名冲突扫描（源为 sftp URL，目标本地目录）
        #[cfg(feature = "sftp")]
        sftp_scan_download_conflicts,
        // v0.31 服务器清单导出/导入 + 远程打开临时目录管理
        #[cfg(feature = "sftp")]
        sftp_export_servers,
        #[cfg(feature = "sftp")]
        sftp_import_servers,
        // v0.40 NFS 插件命令（无条件注册；InProcess/伴生插件/未安装由 NfsHandle 分发）
        nfs_download,
        nfs_download_to,
        nfs_upload,
        nfs_mkdir,
        nfs_create_file,
        nfs_delete,
        nfs_rename,
        // v0.40 NFS 伴生进程插件安装链路（feature = "nfs-sidecar"）
        #[cfg(feature = "nfs-sidecar")]
        nfs_plugin::nfs_plugin_status,
        #[cfg(feature = "nfs-sidecar")]
        nfs_plugin::nfs_plugin_import,
        #[cfg(feature = "nfs-sidecar")]
        nfs_plugin::nfs_plugin_install_online,
        #[cfg(feature = "nfs-sidecar")]
        nfs_plugin::nfs_plugin_uninstall,
        // v0.37 远程打开临时目录：可配置 / 统计 / 清理（后端无关，无 feature 门控）
        remote_temp_info,
        remote_temp_clear,
        // v0.31 服务器分组整理（拖拽换组 / 分组重命名）
        #[cfg(feature = "sftp")]
        sftp_set_server_group,
        // v0.4 打开方式 / 终端插件
        opener::list_openers,
        opener::open_with,
        opener::add_custom_opener,
        opener::set_opener_extensions,
        opener::remove_custom_opener,
        opener::list_shells,
        opener::open_terminal,
        // 双击/回车打开本地文件（可执行文件以父目录为 cwd）
        opener::open_local_file,
        // v0.63 右键「以管理员身份运行」（仅 Windows 且 R-Dir 已提权）
        app_is_elevated,
        open_as_admin,
        // v0.29.0 右键 VSCode / Git 打开
        opener::vscode_detected,
        opener::open_vscode,
        opener::list_git_tools,
        opener::open_git_tool,
        // v0.29.0 常用工具条
        opener::list_quick_tools,
        opener::add_quick_tool,
        opener::remove_quick_tool,
        opener::move_quick_tool,
        opener::set_quick_tool_args,
        opener::open_quick_tool,
        opener::detect_editors,
        // 地址栏命令执行（v0.22.0）
        cmdrun::complete_commands,
        cmdrun::run_command,
        // 会话保存 / 恢复
        session_save,
        session_load,
        session_clear,
        // 标签收藏夹
        favorites_load,
        favorites_save,
        // 偏好持久化（v0.14）
        prefs_load,
        prefs_save,
        // 主题包（v0.40）
        themes::themes_list,
        themes::theme_install,
        themes::theme_delete,
        // 主题调色盘：保存到主题目录 / 导出到指定路径
        themes::theme_save,
        themes::theme_export,
        // 目录大小统计（v0.16）
        compute_size,
        cancel_size,
        // 目录差异比对（v0.17 / v0.18 进度与取消）
        diff_dirs,
        cancel_diff,
        diff_text_files,
        read_text_file,
        write_text_file,
        stat_entry,
        file_fingerprints,
        // 插件注册表（v0.5）
        list_plugins,
        set_plugin_enabled,
        // Git 集成插件（分支芯片 + 目录右键查看/切换分支 + v0.54 日志/差异/提交/同步）
        gitinfo::git_status_brief,
        gitinfo::git_branch_list,
        gitinfo::git_checkout_branch,
        gitinfo::git_log,
        gitinfo::git_commit_changes,
        gitinfo::git_file_diff,
        gitinfo::git_status_full,
        gitinfo::git_status_dir,
        gitinfo::git_pull,
        gitinfo::git_push,
        gitinfo::git_file_fetch_restore,
        gitinfo::git_restore_head,
        gitinfo::git_stage,
        gitinfo::git_commit,
        // v0.66 Git 视图（git://）：仓库概览 / fetch / 新建分支 / 增删行数 / 未跟踪 diff
        gitinfo::git_repo_info,
        gitinfo::git_fetch,
        gitinfo::git_create_branch,
        gitinfo::git_numstat,
        gitinfo::git_untracked_diff,
        // 插件注册表更新检查（设置 → 插件「检查更新」）
        plugin_registry::plugins_check_updates,
        // HTTP autoindex 插件（v0.6）
        http_autoindex::http_download_to,
        http_autoindex::cancel_http_download,
        // 压缩（v0.8：zip / tar / tgz，仅打包）
        compress::compress_items,
        // 解压（v0.32：zip / tar 系 / gz / bz2 内置解码；rar / 7z / tar.xz 走系统 tar）
        extract::extract_archive,
        // 压缩包查看插件（v0.54：zip 不落地浏览 + 单文件解压 + 压缩包内删/加）
        archive::zip_list,
        archive::zip_read_file,
        archive::zip_delete_entries,
        archive::zip_add_files,
        // 窗口分享插件（v0.7）
        #[cfg(feature = "share")]
        share::share_create,
        #[cfg(feature = "share")]
        share::share_list,
        #[cfg(feature = "share")]
        share::share_stop,
        #[cfg(feature = "share")]
        share::share_stop_by_dir
    ]);

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        // v0.65 应用自更新：latest.json 走 GitHub Releases latest，客户端验签后安装
        .plugin(tauri_plugin_updater::Builder::new().build())
        // v0.60 Win+E 接管：DisabledHotkeys 释放系统热键后由本插件注册 Super+E
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // v0.46 单实例：二次启动聚焦主窗并转发路径（Explorer 右键 / CLI 双开；macOS 走
        // Unix socket 单例）。Finder 的 odoc 打开不经二次进程，走下方 RunEvent::Opened
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            // argv 含程序名，跳过首项再过滤旗标
            forward_open_paths(app, collect_path_args(argv.into_iter().skip(1)));
        }))
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, event| {
            match event {
                // v0.46 macOS Finder 打开（odoc Apple event）：冷启动与运行中都会送达；
                // Windows/Linux 无此事件。file:// URL 统一转本地路径。
                // cfg 门控：Opened 变体本身仅 macOS 存在，Windows 侧 match 它直接编译失败
                // （v0.46.0 Windows CI 因此失败，见 release.yml publish job 前置条件）
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Opened { urls } => {
                    forward_open_paths(
                        _app_handle,
                        collect_path_args(urls.into_iter().map(|u| u.to_string())),
                    );
                }
                // v0.23：应用级退出（macOS ⌘Q / Dock「退出」/ app.exit）拦截转前端确认。
                // 仅在仍有窗口可承载确认对话框时拦截；前端确认后经 allow_exit 置位
                // 再 exit(0) 放行。窗口 X 关闭走 JS onCloseRequested（v0.3.0），不在此拦。
                tauri::RunEvent::ExitRequested { api, .. } => {
                    let allowed = _app_handle
                        .try_state::<AppState>()
                        .map(|s| s.exit_allowed.load(std::sync::atomic::Ordering::Relaxed))
                        .unwrap_or(false);
                    if !allowed && !_app_handle.webview_windows().is_empty() {
                        api.prevent_exit();
                        use tauri::Emitter;
                        let _ = _app_handle.emit("app-exit-requested", ());
                    }
                }
                // v0.7：应用退出时停止所有分享服务
                tauri::RunEvent::Exit => {
                    // v0.44.0 清理本次会话用过的远程临时根目录下的 sftp/ 子树（SFTP 打开下载 +
                    // 中转残留）；尽力删除，被外部程序占用的文件跳过（下次退出再清）。
                    // 所有正常退出路径（⌘Q / 窗口关闭 / 退出确认）最终都经过这里，无需前端参与
                    if let Some(state) = _app_handle.try_state::<AppState>() {
                        state.temp_roots.cleanup_all();
                    }
                    #[cfg(feature = "share")]
                    {
                        if let Some(share_state) = _app_handle.try_state::<share::ShareState>() {
                            share::shutdown_all(&share_state.manager);
                        }
                    }
                }
                _ => {}
            }
        });
}

/// v0.23：前端退出确认对话框（保存并退出/直接退出）放行下一次 ExitRequested。
/// 置位后调用 exit(0) 不再被 prevent_exit 拦截。
#[tauri::command]
fn allow_exit(state: tauri::State<'_, AppState>) {
    state
        .exit_allowed
        .store(true, std::sync::atomic::Ordering::Relaxed);
}

/// SFTP 插件集成测试：连接本机 SSH（127.0.0.1），密钥认证 + 列目录。
/// 运行：cargo test --features sftp -- --ignored --nocapture
#[cfg(all(test, feature = "sftp"))]
mod sftp_tests {
    use super::sftp;
    use super::{sftp_cancel_connect_core, sftp_connect_core, AppState, ERR_CANCELLED};
    use sftp::session::{AuthMethod, ServerConfig};

    #[tokio::test]
    #[ignore]
    async fn connect_key_and_list_home() {
        let user = std::env::var("RDIR_TEST_USER").unwrap_or_else(|_| "vigil".into());
        // 探测常用私钥
        let home = dirs::home_dir().expect("home");
        let key_candidates = ["id_ed25519", "id_rsa", "id_ecdsa"];
        let mut key_path = None;
        for name in key_candidates {
            let p = home.join(".ssh").join(name);
            if p.exists() {
                key_path = Some(p.to_string_lossy().to_string());
                break;
            }
        }
        let auth = match key_path {
            Some(kp) => AuthMethod::PublicKey {
                key_path: kp,
                passphrase: None,
            },
            None => {
                // 无密钥则尝试空密码（macOS 默认不允许，仅提示）
                AuthMethod::Password("".into())
            }
        };
        let cfg = ServerConfig {
            name: "127.0.0.1".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            auth,
            root: None,
            save_secret: false,
        };
        let mut sess = sftp::session::SftpSession::connect(&cfg)
            .await
            .expect("connect failed");
        let home_remote = sess.realpath(".").await.expect("realpath failed");
        println!("home remote: {home_remote}");
        let entries = sess.list_dir(&home_remote).await.expect("list_dir failed");
        println!(
            "entries: {} (e.g. {:?})",
            entries.len(),
            entries.first().map(|(n, _)| n.clone())
        );
        assert!(!entries.is_empty(), "目录不应为空");
        sess.close().await;
    }

    #[tokio::test]
    #[ignore]
    async fn connect_password_auth() {
        let user = std::env::var("RDIR_TEST_USER").unwrap_or_else(|_| "vigil".into());
        let pw = std::env::var("RDIR_TEST_PASSWORD").ok();
        let Some(pw) = pw else {
            eprintln!("跳过密码测试：未设置 RDIR_TEST_PASSWORD");
            return;
        };
        let cfg = ServerConfig {
            name: "127.0.0.1".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user,
            auth: AuthMethod::Password(pw),
            root: None,
            save_secret: false,
        };
        let mut sess = sftp::session::SftpSession::connect(&cfg)
            .await
            .expect("connect failed");
        let entries = sess.list_dir("/").await.expect("list_dir failed");
        println!("root entries: {}", entries.len());
        sess.close().await;
    }

    #[test]
    fn master_key_encrypt_roundtrip() {
        let key = b"my-master-key-123";
        let plain = "P@ssw0rd!";
        let enc = sftp::servers::encrypt_password(key, plain).expect("encrypt");
        assert!(enc.starts_with(sftp::servers::ENC_PREFIX), "应带密文前缀");
        // 每次加密 nonce 随机 → 两次密文不同
        let enc2 = sftp::servers::encrypt_password(key, plain).unwrap();
        assert_ne!(enc, enc2, "同密码两次加密结果应不同（随机 nonce）");
        // 正确 key 可解密
        assert_eq!(sftp::servers::decrypt_password(key, &enc).unwrap(), plain);
        // 错误 key 解密失败
        assert!(sftp::servers::decrypt_password(b"wrong-key", &enc).is_err());
        // 明文透传
        assert_eq!(
            sftp::servers::decrypt_password(key, "plain-secret").unwrap(),
            "plain-secret"
        );
        // 校验值稳定且区分 key
        assert_eq!(
            sftp::servers::master_key_check(key),
            sftp::servers::master_key_check(key)
        );
        assert_ne!(
            sftp::servers::master_key_check(key),
            sftp::servers::master_key_check(b"other-key")
        );
        // 校验值不包含密钥原文
        assert!(!sftp::servers::master_key_check(key).contains("my-master-key"));
    }

    #[test]
    fn servers_file_roundtrip_with_group() {
        use sftp::servers::{AuthConfig, ServerConfigFile, ServersFile};
        let dir = std::env::temp_dir().join(format!("rdir-servers-test-{}", std::process::id()));
        let path = dir.join("servers.json");
        let f = ServersFile {
            master_key_check: Some("deadbeef".into()),
            servers: vec![ServerConfigFile {
                id: "u@h:22".into(),
                name: "测试".into(),
                host: "h".into(),
                port: 22,
                user: "u".into(),
                root: None,
                group: "工作".into(),
                auth: AuthConfig::Password {
                    password: "enc:v1:abc".into(),
                    save_password: true,
                },
            }],
        };
        sftp::servers::save_file(&path, &f).unwrap();
        let back = sftp::servers::load_file(&path);
        assert_eq!(back.master_key_check.as_deref(), Some("deadbeef"));
        assert_eq!(back.servers.len(), 1);
        assert_eq!(back.servers[0].group, "工作");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 模拟前端 ConnectDialog 的真实 payload（camelCase 字段），
    /// 覆盖 sftp_connect/sftp_save_server 的 JSON 反序列化层（此前集成测试绕过此层导致字段名 bug 漏网）
    #[test]
    fn auth_config_deserialize_frontend_payload() {
        use sftp::servers::{AuthConfig, ServerConfigFile};
        // 密码模式：auth=password + savePassword
        let json = r#"{"id":"u@h:22","name":"t","host":"h","port":22,"user":"u","root":null,"group":"","auth":"password","password":"pw","savePassword":true}"#;
        let cfg: ServerConfigFile = serde_json::from_str(json).expect("password payload");
        match &cfg.auth {
            AuthConfig::Password {
                password,
                save_password,
            } => {
                assert_eq!(password, "pw");
                assert!(*save_password);
            }
            _ => panic!("应解析为 Password"),
        }
        // 公钥模式：auth=publicKey + keyPath + savePassphrase
        let json2 = r#"{"id":"u@h:22","name":"t","host":"h","port":22,"user":"u","root":null,"group":"","auth":"publicKey","keyPath":"/Users/vigil/.ssh/id_ed25519","passphrase":null,"savePassphrase":false}"#;
        let cfg2: ServerConfigFile = serde_json::from_str(json2).expect("publicKey payload");
        match &cfg2.auth {
            AuthConfig::PublicKey {
                key_path,
                passphrase,
                save_passphrase,
            } => {
                assert_eq!(key_path, "/Users/vigil/.ssh/id_ed25519");
                assert!(passphrase.is_none());
                assert!(!*save_passphrase);
            }
            _ => panic!("应解析为 PublicKey"),
        }
        // 旧版 snake_case 存盘文件仍可读（alias 兼容）
        let old = r#"{"id":"u@h:22","name":"t","host":"h","port":22,"user":"u","root":null,"group":"","auth":"password","password":"pw","save_password":false}"#;
        let cfg3: ServerConfigFile = serde_json::from_str(old).expect("old snake_case payload");
        match &cfg3.auth {
            AuthConfig::Password { save_password, .. } => assert!(!*save_password),
            _ => panic!("应解析为 Password"),
        }
        // 序列化输出应为 camelCase（写入 servers.json 的新格式）
        let out = serde_json::to_value(&cfg2).unwrap();
        assert_eq!(out["auth"], "publicKey");
        assert_eq!(out["keyPath"], "/Users/vigil/.ssh/id_ed25519");
        assert_eq!(out["savePassphrase"], false);
    }

    /// 建连取消注册表：登记 → 取消置位 → 判定为已取消；清理后取消为空操作；
    /// 无 request_id = 不可取消
    #[test]
    fn connect_cancel_registry_lifecycle() {
        use super::{clear_connect_cancel, is_connect_cancelled, register_connect_cancel};
        let state = AppState::default();
        assert!(
            !is_connect_cancelled(&state, Some("r1")),
            "未登记不应算取消"
        );
        // 未知 id 的取消 = 空操作（该次连接已结束/令牌已清理），不得留下登记项
        sftp_cancel_connect_core(&state, "nope");
        assert!(state.sftp_connect_cancels.lock().unwrap().is_empty());

        let rx = register_connect_cancel(&state, Some("r1")).expect("带 id 应返回信号");
        assert!(!*rx.borrow());
        sftp_cancel_connect_core(&state, "r1");
        assert!(is_connect_cancelled(&state, Some("r1")));
        assert!(*rx.borrow(), "建连侧轮询的接收端应看到置位");
        clear_connect_cancel(&state, Some("r1"));
        assert!(
            !is_connect_cancelled(&state, Some("r1")),
            "清理后不再算取消"
        );
        assert!(state.sftp_connect_cancels.lock().unwrap().is_empty());

        assert!(register_connect_cancel(&state, None).is_none());
        assert!(state.sftp_connect_cancels.lock().unwrap().is_empty());
    }

    /// 命令级取消（半死对端：banner + KEXINIT 后不应答）：
    /// 1. 建连期间不持会话池锁——此前全程持锁，一台连不上会卡住其他已连接服务器的全部操作；
    /// 2. 取消 → CANCELLED，池内不留会话、令牌已清理；
    /// 3. 对端观察到连接关闭（socket 回收）
    #[tokio::test]
    async fn connect_command_cancel_releases_pool_and_socket() {
        use sftp::servers::ServerConfigFile;
        use sftp::session::test_support::{expect_server_eof, stall_server};
        let (addr, server) = stall_server(true).await;
        let state = std::sync::Arc::new(AppState::default());
        let path = std::env::temp_dir().join(format!(
            "rdir-sftp-cancel-{}-{}.json",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let file = ServerConfigFile {
            id: "u@stall:22".into(),
            name: "stall".into(),
            host: addr.ip().to_string(),
            port: addr.port(),
            user: "u".into(),
            root: None,
            group: String::new(),
            auth: sftp::servers::AuthConfig::Password {
                password: "p".into(),
                save_password: false,
            },
        };
        let (st, path2) = (state.clone(), path.clone());
        let conn = tokio::spawn(async move {
            sftp_connect_core(&st, &path2, file, Some("req-1".into()))
                .await
                .map(|_| ())
        });
        // 让握手推进到等待密钥交换回复
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        assert!(!conn.is_finished(), "半死对端不应自行结束");
        assert!(
            state.sftp_pool.keys().is_empty(),
            "建连期间会话不得提前入池（不阻塞其他服务器的操作）"
        );
        assert!(
            !state.sftp_connect_cancels.lock().unwrap().is_empty(),
            "令牌应在途"
        );

        sftp_cancel_connect_core(&state, "req-1");
        let err = tokio::time::timeout(std::time::Duration::from_secs(5), conn)
            .await
            .expect("取消后应立即返回")
            .expect("建连任务不应 panic")
            .expect_err("被取消的建连不应成功");
        assert_eq!(err, ERR_CANCELLED);
        assert!(
            state.sftp_pool.keys().is_empty(),
            "取消的会话不得入池"
        );
        assert!(
            state.sftp_connect_cancels.lock().unwrap().is_empty(),
            "令牌应清理"
        );
        expect_server_eof(server, "命令取消").await;
        let _ = std::fs::remove_file(&path);
    }

    /// 已连接快路径（真机 sshd，忽略态）：同一台第二次 connect 复用池中会话，不重新
    /// 握手。侧栏重连 / 会话恢复 / ensureConnected 会对同一台反复 connect，每次都握手
    /// 是回归——以耗时区分：握手 ≥ 一个 RTT + 密钥交换，池中命中仅锁池查表
    #[tokio::test]
    #[ignore]
    async fn reconnect_already_connected_skips_handshake() {
        let user = std::env::var("RDIR_TEST_USER").unwrap_or_else(|_| "vigil".into());
        let state = AppState::default();
        let path =
            std::env::temp_dir().join(format!("rdir-sftp-fastpath-{}.json", std::process::id()));
        let mk = || sftp::servers::ServerConfigFile {
            id: format!("{user}@127.0.0.1:22"),
            name: String::new(),
            host: "127.0.0.1".into(),
            port: 22,
            user: user.clone(),
            root: None,
            group: String::new(),
            auth: sftp::servers::AuthConfig::PublicKey {
                key_path: String::new(),
                passphrase: None,
                save_passphrase: false,
            },
        };
        let t0 = std::time::Instant::now();
        let first = sftp_connect_core(&state, &path, mk(), None)
            .await
            .expect("首次连接");
        let first_ms = t0.elapsed().as_millis();
        assert!(first.connected);

        let t1 = std::time::Instant::now();
        let second = sftp_connect_core(&state, &path, mk(), None)
            .await
            .expect("二次连接");
        let second_ms = t1.elapsed().as_millis();
        assert!(second.connected);
        assert!(
            second_ms < 50,
            "已连接的服务器再次 connect 应直接返回（实测 {second_ms}ms；首次握手 {first_ms}ms）"
        );
        let _ = std::fs::remove_file(&path);
    }

    /// 远程写操作全链路：mkdir → touch → upload → rename → download → remove → rmdir
    #[tokio::test]
    #[ignore]
    async fn remote_write_ops() {
        let user = std::env::var("RDIR_TEST_USER").unwrap_or_else(|_| "vigil".into());
        let cfg = ServerConfig {
            name: "127.0.0.1".into(),
            host: "127.0.0.1".into(),
            port: 22,
            user,
            auth: AuthMethod::PublicKey {
                key_path: String::new(),
                passphrase: None,
            },
            root: None,
            save_secret: false,
        };
        let mut sess = sftp::session::SftpSession::connect(&cfg)
            .await
            .expect("connect failed");
        // 测试根：家目录下 .rdir-test-sftp（避免污染）
        let home = sess.realpath(".").await.expect("realpath home");
        let base = format!("{home}/.rdir-test-sftp");
        if sess.stat(&base).await.is_err() {
            sess.mkdir(&base).await.expect("mkdir base");
        }
        let dir = format!("{base}/write-test-{}", std::process::id());
        sess.mkdir(&dir).await.expect("mkdir");
        let f1 = format!("{dir}/hello.txt");
        sess.touch(&f1).await.expect("touch");
        let local = std::env::temp_dir().join(format!("rdir-upload-{}.txt", std::process::id()));
        std::fs::write(&local, "upload content 你好").unwrap();
        let remote2 = format!("{dir}/uploaded.txt");
        sess.upload(&local, &remote2, |_, _| true)
            .await
            .expect("upload");
        let renamed = format!("{dir}/renamed.txt");
        sess.rename(&f1, &renamed).await.expect("rename");
        let local2 = std::env::temp_dir().join(format!("rdir-download-{}.txt", std::process::id()));
        sess.download(&remote2, &local2, |_, _| true)
            .await
            .expect("download");
        let text = std::fs::read_to_string(&local2).expect("read local");
        assert_eq!(text, "upload content 你好", "上传/下载内容往返应一致");
        // 清理：文件 + 目录 + 本地临时
        sess.remove(&renamed).await.expect("remove renamed");
        sess.remove(&remote2).await.expect("remove uploaded");
        sess.rmdir(&dir).await.expect("rmdir");
        let _ = std::fs::remove_file(&local);
        let _ = std::fs::remove_file(&local2);
        println!("remote_write_ops OK（{dir} 已清理）");
    }
}

/// 会话快照序列化测试：自定义标签页名必须随 session.json 往返（回归 v0.17.2）
#[cfg(test)]
mod session_tests {
    use super::*;

    #[test]
    fn session_tab_custom_title_roundtrip() {
        let tab = SessionTab {
            id: 1,
            title: "git".into(),
            custom_title: Some("我的标签".into()),
            active_pane: 1,
            root: serde_json::json!({ "type": "pane", "paneId": 1 }),
            panes: vec![],
        };
        let json = serde_json::to_string(&tab).unwrap();
        assert!(
            json.contains("customTitle"),
            "序列化应含 customTitle：{json}"
        );
        let back: SessionTab = serde_json::from_str(&json).unwrap();
        assert_eq!(back.custom_title.as_deref(), Some("我的标签"));
    }

    #[test]
    fn session_tab_without_custom_title_omits_field() {
        let tab = SessionTab {
            id: 1,
            title: "git".into(),
            custom_title: None,
            active_pane: 1,
            root: serde_json::json!({}),
            panes: vec![],
        };
        let json = serde_json::to_string(&tab).unwrap();
        assert!(
            !json.contains("customTitle"),
            "无自定义名时不应输出字段：{json}"
        );
    }
}

/// 后端能力抽象测试（v0.18 同步比对：SFTP 一/二层，未来 S3/网盘按能力表接入）
#[cfg(test)]
mod backend_tests {
    use super::*;

    #[test]
    fn classify_by_prefix() {
        assert_eq!(BackendKind::classify(r"F:\data"), BackendKind::Local);
        assert_eq!(BackendKind::classify("/home/u"), BackendKind::Local);
        assert_eq!(
            BackendKind::classify("sftp://u@h:22/remote"),
            BackendKind::Sftp
        );
        assert_eq!(BackendKind::classify("http://x/"), BackendKind::Http);
        assert_eq!(BackendKind::classify("https://x/"), BackendKind::Http);
    }

    #[test]
    fn caps_table() {
        assert_eq!(BackendKind::Local.caps().max_diff_level, 3);
        assert!(BackendKind::Local.caps().can_mkdir);
        assert_eq!(BackendKind::Sftp.caps().max_diff_level, 2);
        assert!(BackendKind::Sftp.caps().can_mkdir);
        assert_eq!(BackendKind::Http.caps().max_diff_level, 1);
        assert!(!BackendKind::Http.caps().can_mkdir);
    }

    #[test]
    fn diff_level_clamped_by_weakest_side() {
        // 请求层 3：任一侧 SFTP → 落到 2；HTTP → 落到 1；两侧本地保持 3
        let clamp = |l: BackendKind, r: BackendKind, req: u8| {
            req.min(l.caps().max_diff_level)
                .min(r.caps().max_diff_level)
                .max(1)
        };
        assert_eq!(clamp(BackendKind::Local, BackendKind::Sftp, 3), 2);
        assert_eq!(clamp(BackendKind::Sftp, BackendKind::Sftp, 3), 2);
        assert_eq!(clamp(BackendKind::Local, BackendKind::Http, 3), 1);
        assert_eq!(clamp(BackendKind::Local, BackendKind::Local, 3), 3);
    }
}

/// v0.34 文本比较编辑保存：SFTP URL 拆目录/文件名（回传覆盖用）
#[cfg(all(test, feature = "sftp"))]
mod write_text_tests {
    use super::*;

    #[test]
    fn split_sftp_dir_name_cases() {
        assert_eq!(
            split_sftp_dir_name("sftp://u@h:2222/a/b/c.txt").unwrap(),
            ("sftp://u@h:2222/a/b/".to_string(), "c.txt".to_string())
        );
        // 根目录下的文件
        assert_eq!(
            split_sftp_dir_name("sftp://u@h/f.md").unwrap(),
            ("sftp://u@h/".to_string(), "f.md".to_string())
        );
        // 以 / 结尾（目录）→ 无文件名
        assert!(split_sftp_dir_name("sftp://u@h/a/").is_err());
        // 缺目录部分 / 非 sftp
        assert!(split_sftp_dir_name("sftp://u@h").is_err());
        assert!(split_sftp_dir_name("/local/path").is_err());
    }
}
