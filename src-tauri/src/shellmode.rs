//! v0.60 Windows「默认文件管理器」与 Win+E 接管（A/B 层，HKCU 免管理员）。
//!
//! 与 shellint.rs 的区别：shellint 只加右键动词，不改默认行为；本模块接管
//! 文件夹/驱动器的 open 动词，并把 Win+E 指向 R-Dir，同时在启用时写登录自启
//! （--background 驻留托盘）。所有改动只写 HKCU，无需管理员。
//!
//! - A：Directory / Drive 的 open 动词 → "<exe>" "%1"；不碰 Folder
//!   （Folder 承载「此电脑 / 控制面板」等虚拟文件夹的 DelegateExecute）。
//! - B：DisabledHotkeys 加入 E + Run 写入 "<exe>" --background；
//!   全局热键由 tauri-plugin-global-shortcut 注册。
//! - 备份：原始值写入 HKCU\Software\R-Dir\ShellMode，还原时逐值写回。
//!   备份放注册表而非配置文件，便于 --restore-shell 与 NSIS 卸载钩子读取。
//!
//! 非 Windows 平台全部返回「不支持」，与 shellint.rs 的契约一致。

use serde::Serialize;

/// 默认文件管理器 / Win+E / 自启状态（camelCase 直出前端）
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellModeStatus {
    /// 平台是否支持（仅 Windows）
    pub supported: bool,
    /// 文件夹/驱动器 open 动词是否指向本程序
    pub default_manager: bool,
    /// DisabledHotkeys 是否包含 E 且由本程序管理
    pub win_e: bool,
    /// 登录自启 Run 项是否指向本程序
    pub autostart: bool,
    /// 注册表仍指向旧 exe 路径（便携版移动目录后）
    pub stale_exe: Option<String>,
    /// open 动词已被其他程序接管（不自动覆盖）
    pub conflict: bool,
    /// 本次运行中 Super+E 是否注册成功（由命令层填充）
    pub hotkey_registered: bool,
}

// ==================== 平台无关的 DisabledHotkeys 列表工具 ====================

/// 逗号分隔的 Win 键禁用列表是否包含某字母（大小写不敏感）
pub(crate) fn list_contains(list: &str, letter: char) -> bool {
    let want = letter.to_string();
    list.split(',')
        .any(|s| s.trim().eq_ignore_ascii_case(&want))
}

/// 向列表追加字母；已存在时原样返回（added=false），保留用户原有字母与顺序
pub(crate) fn add_hotkey(list: &str, letter: char) -> (String, bool) {
    if list_contains(list, letter) {
        return (list.to_string(), false);
    }
    let trimmed = list.trim();
    let upper = letter.to_ascii_uppercase();
    if trimmed.is_empty() {
        (upper.to_string(), true)
    } else {
        (format!("{trimmed},{upper}"), true)
    }
}

/// 从列表移除字母，保留其他字母；空项一并丢弃
pub(crate) fn remove_hotkey(list: &str, letter: char) -> String {
    let want = letter.to_string();
    list.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(&want))
        .collect::<Vec<_>>()
        .join(",")
}

#[cfg(target_os = "windows")]
mod imp {
    use super::{add_hotkey, list_contains, remove_hotkey, ShellModeStatus};
    use std::process::Command;
    use std::time::Duration;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    const DIR_OPEN: &str = r"Software\Classes\Directory\shell\open";
    const DRIVE_OPEN: &str = r"Software\Classes\Drive\shell\open";
    const BACKUP: &str = r"Software\R-Dir\ShellMode";
    /// 默认值只应用一次（Win+E 默认开启；用户手动关闭后不再自动打开）
    const DEFAULTS: &str = r"Software\R-Dir\Defaults";
    const ADVANCED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
    const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const RUN_VALUE: &str = "R-Dir";
    const HOTKEYS: &str = "DisabledHotkeys";

    fn hkcu() -> RegKey {
        RegKey::predef(HKEY_CURRENT_USER)
    }

    fn open_read(path: &str) -> Option<RegKey> {
        hkcu().open_subkey(path).ok()
    }

    fn key_exists(path: &str) -> bool {
        open_read(path).is_some()
    }

    fn read_sz(path: &str, name: &str) -> Option<String> {
        open_read(path)?.get_value::<String, _>(name).ok()
    }

    fn read_default(path: &str) -> Option<String> {
        read_sz(path, "")
    }

    fn set_sz(path: &str, name: &str, value: &str) -> Result<(), String> {
        let key = hkcu()
            .create_subkey(path)
            .map_err(|e| format!("SHELLMODE_FAILED|写入 {path} 失败：{e}"))?
            .0;
        key.set_value(name, &value)
            .map_err(|e| format!("SHELLMODE_FAILED|写入 {path}\\{name} 失败：{e}"))
    }

    fn delete_value(path: &str, name: &str) {
        // 必须带 KEY_WRITE；open_read 只有 KEY_READ，delete_value 会静默失败
        if let Ok(k) = hkcu().open_subkey_with_flags(path, KEY_READ | KEY_WRITE) {
            let _ = k.delete_value(name);
        }
    }

    fn backup_key() -> Result<RegKey, String> {
        hkcu()
            .create_subkey(BACKUP)
            .map(|(k, _)| k)
            .map_err(|e| format!("SHELLMODE_FAILED|创建备份键失败：{e}"))
    }

    fn defaults_key() -> Result<RegKey, String> {
        hkcu()
            .create_subkey(DEFAULTS)
            .map(|(k, _)| k)
            .map_err(|e| format!("SHELLMODE_FAILED|创建默认值键失败：{e}"))
    }

    /// 用户是否已经对 Win+E 做过选择（首次启动默认开启只执行一次）
    pub fn win_e_default_decided() -> bool {
        open_read(DEFAULTS)
            .and_then(|k| k.get_value::<u32, _>("WinEDecided").ok())
            .unwrap_or(0)
            == 1
    }

    pub fn mark_win_e_decided() -> Result<(), String> {
        defaults_key()?
            .set_value("WinEDecided", &1u32)
            .map_err(|e| format!("SHELLMODE_FAILED|写入默认值标记失败：{e}"))
    }

    /// v0.60 默认值：Win+E 接管默认开启，默认文件管理器（A）保持默认关闭。
    /// 只执行一次；旧版本里用户已明确关闭（WinE=0）时尊重用户选择。
    pub fn apply_defaults(exe: &str) -> Result<bool, String> {
        if win_e_default_decided() {
            return Ok(false);
        }
        if bk_u32("WinE").is_some() {
            // 已经开启或明确关闭过：只补标记，不再改状态
            mark_win_e_decided()?;
            return Ok(false);
        }
        enable_win_e(exe)?;
        mark_win_e_decided()?;
        Ok(true)
    }

    /// 备份键的可写句柄（open_read 默认只有 KEY_READ，set_value 会静默失败）
    fn backup_write() -> Option<RegKey> {
        hkcu()
            .open_subkey_with_flags(BACKUP, KEY_READ | KEY_WRITE)
            .ok()
    }

    fn bk_sz(name: &str) -> Option<String> {
        read_sz(BACKUP, name)
    }

    fn bk_u32(name: &str) -> Option<u32> {
        open_read(BACKUP)?.get_value::<u32, _>(name).ok()
    }

    fn bk_set_sz(name: &str, value: &str) -> Result<(), String> {
        backup_key()?
            .set_value(name, &value)
            .map_err(|e| format!("SHELLMODE_FAILED|写备份 {name} 失败：{e}"))
    }

    fn bk_set_u32(name: &str, value: u32) -> Result<(), String> {
        backup_key()?
            .set_value(name, &value)
            .map_err(|e| format!("SHELLMODE_FAILED|写备份 {name} 失败：{e}"))
    }

    /// 当前 exe 路径（去掉 Windows 的 \\?\ 前缀，注册表命令更干净）
    pub fn exe_path() -> String {
        let raw = std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
    }

    fn command_for(exe: &str) -> String {
        format!("\"{exe}\" \"%1\"")
    }

    fn run_for(exe: &str) -> String {
        format!("\"{exe}\" --background")
    }

    fn ensure_exe(exe: &str) -> Result<(), String> {
        if exe.is_empty() || !std::path::Path::new(exe).is_file() {
            return Err(format!("SHELLMODE_FAILED|程序路径无效：{exe}"));
        }
        Ok(())
    }

    fn open_command(open_path: &str) -> Option<String> {
        read_default(&format!("{open_path}\\command"))
    }

    /// 从命令串里取 exe 路径（支持带引号与不带引号两种写法）
    fn command_exe(cmd: &str) -> Option<&str> {
        let s = cmd.trim();
        if let Some(rest) = s.strip_prefix('"') {
            rest.find('"').map(|i| &rest[..i])
        } else {
            s.split_whitespace().next()
        }
    }

    /// 该 open 动词是否由本程序写入：文件名是 R-Dir.exe，或等于当前/备份 exe 路径
    fn points_to_rdir(open_path: &str) -> bool {
        let Some(cmd) = open_command(open_path) else {
            return false;
        };
        let Some(exe) = command_exe(&cmd) else {
            return false;
        };
        if exe.to_ascii_lowercase().ends_with("r-dir.exe") {
            return true;
        }
        if exe.eq_ignore_ascii_case(&exe_path()) {
            return true;
        }
        bk_sz("AppliedExe")
            .map(|applied| exe.eq_ignore_ascii_case(&applied))
            .unwrap_or(false)
    }

    fn backup_open(open_path: &str, prefix: &str) -> Result<(), String> {
        let bk = backup_key()?;
        let marker = format!("{prefix}Existed");
        if bk.get_value::<u32, _>(&marker).is_ok() {
            return Ok(()); // 已记录过原始状态，不覆盖
        }
        let existed = key_exists(open_path);
        bk.set_value(&marker, &(existed as u32))
            .map_err(|e| format!("SHELLMODE_FAILED|写备份 {marker} 失败：{e}"))?;
        if existed {
            let cmd_path = format!("{open_path}\\command");
            let cmd_existed = key_exists(&cmd_path);
            bk.set_value(&format!("{prefix}CommandExisted"), &(cmd_existed as u32))
                .map_err(|e| format!("SHELLMODE_FAILED|写备份 {prefix}CommandExisted 失败：{e}"))?;
            if cmd_existed {
                if let Some(v) = read_default(&cmd_path) {
                    bk.set_value(&format!("{prefix}Command"), &v).map_err(|e| {
                        format!("SHELLMODE_FAILED|写备份 {prefix}Command 失败：{e}")
                    })?;
                }
            }
        }
        Ok(())
    }

    fn restore_open(open_path: &str, prefix: &str) -> Result<(), String> {
        match bk_u32(&format!("{prefix}Existed")) {
            // 原键存在 → 按备份逐值恢复
            Some(1) => {
                let cmd_path = format!("{open_path}\\command");
                if bk_u32(&format!("{prefix}CommandExisted")) == Some(1) {
                    match bk_sz(&format!("{prefix}Command")) {
                        Some(v) => set_sz(&cmd_path, "", &v)?,
                        None => delete_value(&cmd_path, ""),
                    }
                } else {
                    // command 子键原本不存在：删掉我们创建的
                    hkcu().delete_subkey_all(&cmd_path).ok();
                }
            }
            // 原本不存在 → 只有仍指向 R-Dir 时才删，避免误删其他文件管理器
            Some(_) => {
                if points_to_rdir(open_path) {
                    hkcu().delete_subkey_all(open_path).ok();
                }
            }
            // 无备份（手动 / 旧版本遗留）：尽力而为
            None => {
                if points_to_rdir(open_path) {
                    hkcu().delete_subkey_all(open_path).ok();
                }
            }
        }
        Ok(())
    }

    fn backup_hotkeys() -> Result<(), String> {
        let bk = backup_key()?;
        if bk.get_value::<u32, _>("HotkeysExisted").is_ok() {
            return Ok(());
        }
        let current = read_sz(ADVANCED, HOTKEYS);
        bk.set_value("HotkeysExisted", &(current.is_some() as u32))
            .map_err(|e| format!("SHELLMODE_FAILED|写备份 HotkeysExisted 失败：{e}"))?;
        if let Some(v) = current {
            bk.set_value("HotkeysValue", &v)
                .map_err(|e| format!("SHELLMODE_FAILED|写备份 HotkeysValue 失败：{e}"))?;
        }
        Ok(())
    }

    fn backup_run() -> Result<(), String> {
        let bk = backup_key()?;
        if bk.get_value::<u32, _>("RunExisted").is_ok() {
            return Ok(());
        }
        let current = read_sz(RUN_KEY, RUN_VALUE);
        bk.set_value("RunExisted", &(current.is_some() as u32))
            .map_err(|e| format!("SHELLMODE_FAILED|写备份 RunExisted 失败：{e}"))?;
        if let Some(v) = current {
            bk.set_value("RunValue", &v)
                .map_err(|e| format!("SHELLMODE_FAILED|写备份 RunValue 失败：{e}"))?;
        }
        Ok(())
    }

    fn run_is_ours(value: &str) -> bool {
        value.to_ascii_lowercase().contains("r-dir.exe")
    }

    fn restore_run() -> Result<(), String> {
        match bk_u32("RunExisted") {
            Some(1) => {
                if let Some(v) = bk_sz("RunValue") {
                    set_sz(RUN_KEY, RUN_VALUE, &v)?;
                }
            }
            Some(_) | None => {
                if read_sz(RUN_KEY, RUN_VALUE)
                    .map(|v| run_is_ours(&v))
                    .unwrap_or(false)
                {
                    delete_value(RUN_KEY, RUN_VALUE);
                }
            }
        }
        Ok(())
    }

    fn set_applied(exe: &str) -> Result<(), String> {
        bk_set_sz("AppliedExe", exe)
    }

    // ==================== 对外操作 ====================

    pub fn status() -> ShellModeStatus {
        let exe = exe_path();
        let applied = bk_sz("AppliedExe");
        let dir = open_command(DIR_OPEN);
        let drive = open_command(DRIVE_OPEN);
        let expected = command_for(&exe);
        let owns_current = dir.as_deref() == Some(expected.as_str())
            && drive.as_deref() == Some(expected.as_str());
        let owns_applied = applied
            .as_ref()
            .map(|a| {
                let e = command_for(a);
                dir.as_deref() == Some(e.as_str()) && drive.as_deref() == Some(e.as_str())
            })
            .unwrap_or(false);
        let default_manager = owns_current || owns_applied;
        // A 或 B 任一处于启用态、且备份路径与当前 exe 不一致 → 提示旧路径
        let stale_exe = applied.clone().filter(|a| {
            !a.eq_ignore_ascii_case(&exe)
                && (bk_u32("DefaultManager").unwrap_or(0) == 1 || bk_u32("WinE").unwrap_or(0) == 1)
        });
        let conflict = !default_manager
            && [dir.as_deref(), drive.as_deref()]
                .iter()
                .flatten()
                .any(|c| !c.trim().is_empty());

        let has_e = read_sz(ADVANCED, HOTKEYS)
            .as_deref()
            .map(|s| list_contains(s, 'E'))
            .unwrap_or(false);
        let win_e = bk_u32("WinE").unwrap_or(0) == 1 && has_e;
        let autostart = applied
            .as_ref()
            .map(|a| {
                read_sz(RUN_KEY, RUN_VALUE)
                    .map(|v| v == run_for(a))
                    .unwrap_or(false)
            })
            .unwrap_or(false);

        ShellModeStatus {
            supported: true,
            default_manager,
            win_e,
            autostart,
            stale_exe,
            conflict,
            hotkey_registered: false,
        }
    }

    pub fn enable_default_manager(exe: &str) -> Result<(), String> {
        ensure_exe(exe)?;
        backup_open(DIR_OPEN, "DirOpen")?;
        backup_open(DRIVE_OPEN, "DriveOpen")?;
        set_sz(&format!("{DIR_OPEN}\\command"), "", &command_for(exe))?;
        set_sz(&format!("{DRIVE_OPEN}\\command"), "", &command_for(exe))?;
        set_applied(exe)?;
        bk_set_u32("DefaultManager", 1)
    }

    pub fn disable_default_manager() -> Result<(), String> {
        restore_open(DIR_OPEN, "DirOpen")?;
        restore_open(DRIVE_OPEN, "DriveOpen")?;
        if let Some(bk) = backup_write() {
            let _ = bk.set_value("DefaultManager", &0u32);
            let _ = bk.delete_value("DirOpenExisted");
            let _ = bk.delete_value("DirOpenCommandExisted");
            let _ = bk.delete_value("DirOpenCommand");
            let _ = bk.delete_value("DriveOpenExisted");
            let _ = bk.delete_value("DriveOpenCommandExisted");
            let _ = bk.delete_value("DriveOpenCommand");
        }
        // A/B 都关闭时备份已无用，整键删除（避免残留 AppliedExe 干扰下次状态判断）
        if bk_u32("WinE").unwrap_or(0) != 1 {
            let _ = hkcu().delete_subkey_all(BACKUP);
        }
        Ok(())
    }

    pub fn enable_win_e(exe: &str) -> Result<(), String> {
        ensure_exe(exe)?;
        backup_hotkeys()?;
        backup_run()?;
        let current = read_sz(ADVANCED, HOTKEYS).unwrap_or_default();
        let (next, added) = add_hotkey(&current, 'E');
        if next != current {
            set_sz(ADVANCED, HOTKEYS, &next)?;
        }
        bk_set_u32("AddedE", added as u32)?;
        set_sz(RUN_KEY, RUN_VALUE, &run_for(exe))?;
        set_applied(exe)?;
        bk_set_u32("WinE", 1)?;
        mark_win_e_decided()
    }

    pub fn disable_win_e() -> Result<(), String> {
        if bk_u32("AddedE").unwrap_or(1) == 1 {
            if let Some(current) = read_sz(ADVANCED, HOTKEYS) {
                let next = remove_hotkey(&current, 'E');
                if next.is_empty() {
                    delete_value(ADVANCED, HOTKEYS);
                } else if next != current {
                    set_sz(ADVANCED, HOTKEYS, &next)?;
                }
            }
        }
        restore_run()?;
        if let Some(bk) = backup_write() {
            let _ = bk.set_value("WinE", &0u32);
            let _ = bk.delete_value("HotkeysExisted");
            let _ = bk.delete_value("HotkeysValue");
            let _ = bk.delete_value("AddedE");
            let _ = bk.delete_value("RunExisted");
            let _ = bk.delete_value("RunValue");
        }
        if bk_u32("DefaultManager").unwrap_or(0) != 1 {
            let _ = hkcu().delete_subkey_all(BACKUP);
        }
        mark_win_e_decided()
    }

    /// 还原全部（--restore-shell / 卸载）：无备份时也按「指向 R-Dir」尽力清理
    pub fn restore_all() {
        let _ = restore_open(DIR_OPEN, "DirOpen");
        let _ = restore_open(DRIVE_OPEN, "DriveOpen");

        // AddedE 缺失（无备份）按 1 处理：显式还原时把 Win+E 还给 Explorer
        if bk_u32("AddedE").unwrap_or(1) == 1 {
            if let Some(current) = read_sz(ADVANCED, HOTKEYS) {
                let next = remove_hotkey(&current, 'E');
                if next.is_empty() {
                    delete_value(ADVANCED, HOTKEYS);
                } else if next != current {
                    let _ = set_sz(ADVANCED, HOTKEYS, &next);
                }
            }
        }
        let _ = restore_run();
        // 备份与默认值标记一并清掉：下次安装/首次启动重新应用默认值
        let _ = hkcu().delete_subkey_all(r"Software\R-Dir");
    }

    /// 便携版移动目录后，把仍指向旧 exe 的注册表值修复到当前路径
    pub fn auto_repair() {
        let exe = exe_path();
        let Some(applied) = bk_sz("AppliedExe") else {
            return;
        };
        if applied == exe {
            return;
        }
        if bk_u32("DefaultManager").unwrap_or(0) == 1 {
            let old = command_for(&applied);
            if open_command(DIR_OPEN).as_deref() == Some(old.as_str())
                && open_command(DRIVE_OPEN).as_deref() == Some(old.as_str())
            {
                let _ = set_sz(&format!("{DIR_OPEN}\\command"), "", &command_for(&exe));
                let _ = set_sz(&format!("{DRIVE_OPEN}\\command"), "", &command_for(&exe));
            }
        }
        if bk_u32("WinE").unwrap_or(0) == 1 {
            let old_run = run_for(&applied);
            if read_sz(RUN_KEY, RUN_VALUE).as_deref() == Some(old_run.as_str()) {
                let _ = set_sz(RUN_KEY, RUN_VALUE, &run_for(&exe));
            }
        }
        let _ = set_applied(&exe);
    }

    fn explorer_running() -> bool {
        Command::new("tasklist")
            .args(["/fi", "imagename eq explorer.exe", "/nh"])
            .output()
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .to_ascii_lowercase()
                    .contains("explorer.exe")
            })
            .unwrap_or(true)
    }

    /// 重启资源管理器（写入 DisabledHotkeys 后释放/收回 Win+E 需要）
    pub fn restart_explorer_blocking() -> Result<(), String> {
        let _ = Command::new("taskkill")
            .args(["/f", "/im", "explorer.exe"])
            .status();
        std::thread::sleep(Duration::from_millis(1500));
        if !explorer_running() {
            Command::new("explorer.exe")
                .spawn()
                .map_err(|e| format!("EXPLORER_RESTART_FAILED|{e}"))?;
        }
        Ok(())
    }

    pub fn start_explorer() {
        // 已在运行时不重复启动（否则会多开一个「此电脑」窗口）
        if explorer_running() {
            return;
        }
        let _ = Command::new("explorer.exe").spawn();
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::ShellModeStatus;

    pub fn exe_path() -> String {
        String::new()
    }

    pub fn status() -> ShellModeStatus {
        ShellModeStatus {
            supported: false,
            ..Default::default()
        }
    }

    pub fn enable_default_manager(_exe: &str) -> Result<(), String> {
        Err("SHELLMODE_FAILED|仅 Windows 支持设为默认文件管理器".into())
    }

    pub fn disable_default_manager() -> Result<(), String> {
        Ok(())
    }

    pub fn enable_win_e(_exe: &str) -> Result<(), String> {
        Err("SHELLMODE_FAILED|仅 Windows 支持接管 Win+E".into())
    }

    pub fn disable_win_e() -> Result<(), String> {
        Ok(())
    }

    pub fn restore_all() {}

    pub fn auto_repair() {}

    pub fn apply_defaults(_exe: &str) -> Result<bool, String> {
        Ok(false)
    }

    pub fn win_e_default_decided() -> bool {
        false
    }

    pub fn mark_win_e_decided() -> Result<(), String> {
        Ok(())
    }

    pub fn restart_explorer_blocking() -> Result<(), String> {
        Err("EXPLORER_RESTART_FAILED|仅 Windows 支持".into())
    }

    pub fn start_explorer() {}
}

pub use imp::{
    apply_defaults, auto_repair, disable_default_manager, disable_win_e, enable_default_manager,
    enable_win_e, exe_path, restart_explorer_blocking, restore_all, start_explorer, status,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hotkey_list_add_and_remove_preserves_others() {
        assert_eq!(add_hotkey("", 'E'), ("E".to_string(), true));
        assert_eq!(add_hotkey("S", 'E'), ("S,E".to_string(), true));
        assert_eq!(add_hotkey("S,e", 'E'), ("S,e".to_string(), false));
        assert_eq!(remove_hotkey("S,E,X", 'E'), "S,X");
        assert_eq!(remove_hotkey("E", 'E'), "");
        assert_eq!(remove_hotkey("", 'E'), "");
        assert!(list_contains("s, e ,x", 'E'));
        assert!(!list_contains("s,x", 'E'));
    }

    #[test]
    fn super_e_accelerator_parses() {
        use std::str::FromStr;
        use tauri_plugin_global_shortcut::Shortcut;
        assert!(Shortcut::from_str("Super+E").is_ok());
    }

    #[test]
    fn status_serializes() {
        let s = status();
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("defaultManager"));
        assert!(json.contains("hotkeyRegistered"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn default_manager_roundtrip() {
        // 临时文件冒充 R-Dir.exe：按文件名识别归属，不触碰真实安装路径
        let dir = std::env::temp_dir().join(format!("rdir-shellmode-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("R-Dir.exe");
        std::fs::write(&exe, b"stub").unwrap();
        let exe = exe.to_string_lossy().into_owned();

        // 用户已启用真实配置时跳过，避免测试覆盖线上状态
        let before = status();
        if before.default_manager || before.win_e || before.autostart {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }

        enable_default_manager(&exe).unwrap();
        assert!(status().default_manager);

        disable_default_manager().unwrap();
        let after = status();
        assert!(!after.default_manager);
        assert!(after.stale_exe.is_none(), "还原后不应留下旧路径提示");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
