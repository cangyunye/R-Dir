//! v0.63 右键「以管理员身份运行」。
//!
//! - `is_elevated`：当前进程是否以管理员身份运行（Windows `IsUserAnAdmin`；
//!   其余平台恒 false）。前端据此决定是否显示右键项。
//! - `open_as_admin`：仅 Windows；`ShellExecuteW("runas")` 启动 exe/bat/cmd/com/msi，
//!   工作目录取目标文件父目录（与资源管理器「以管理员身份运行」一致）。
//!   R-Dir 自身未提权时防御性拒绝（UAC 无法在后台静默提权，且用户明确要求
//!   「前提是 R-Dir 以管理员权限启动」）。

use std::path::Path;

/// 可提权运行的目标类型（与前端菜单显隐同口径）
pub fn admin_runnable_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "exe" | "bat" | "cmd" | "com" | "msi"
    )
}

/// 远程协议路径不交给本地提权启动
fn ensure_local_path(path: &str) -> Result<(), String> {
    if path.starts_with("sftp://")
        || path.starts_with("nfs://")
        || path.starts_with("smb://")
        || path.starts_with("http://")
        || path.starts_with("https://")
    {
        return Err("ELEVATE_FAILED|远程文件需先下载到本地再打开".into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn is_elevated() -> bool {
    use windows::Win32::UI::Shell::IsUserAnAdmin;
    unsafe { IsUserAnAdmin().as_bool() }
}

#[cfg(not(target_os = "windows"))]
pub fn is_elevated() -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn open_as_admin(path: String) -> Result<(), String> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    if !is_elevated() {
        return Err("NOT_ELEVATED|需以管理员身份启动 R-Dir".into());
    }
    ensure_local_path(&path)?;
    let p = Path::new(&path);
    if !p.is_absolute() {
        return Err("ELEVATE_FAILED|需要绝对路径".into());
    }
    let meta = std::fs::metadata(p).map_err(|e| format!("ELEVATE_FAILED|读取失败: {e}"))?;
    if !meta.is_file() {
        return Err("ELEVATE_FAILED|路径不是常规文件".into());
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    if !admin_runnable_ext(&ext) {
        return Err("ELEVATE_FAILED|该类型不支持以管理员身份运行".into());
    }

    let verb = HSTRING::from("runas");
    let file = HSTRING::from(path.as_str());
    let dir = p
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .map(|d| HSTRING::from(d.to_string_lossy().as_ref()));
    let dir_ptr = dir
        .as_ref()
        .map(|d| PCWSTR(d.as_ptr()))
        .unwrap_or(PCWSTR::null());
    let result = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR::null(),
            dir_ptr,
            SW_SHOWNORMAL,
        )
    };
    // HINSTANCE 返回值 ≤ 32 表示失败（Win32 文档口径）
    let code = result.0 as isize;
    if code > 32 {
        Ok(())
    } else {
        Err(format!("ELEVATE_FAILED|ShellExecute 错误码 {code}"))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn open_as_admin(_path: String) -> Result<(), String> {
    Err("NOT_SUPPORTED|仅 Windows 支持以管理员身份运行".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admin_runnable_ext_matches_supported_types() {
        for ext in ["exe", "EXE", "bat", "cmd", "com", "msi"] {
            assert!(admin_runnable_ext(ext), "{ext} 应可提权运行");
        }
        for ext in ["txt", "ps1", "lnk", "xlsx", "exe.bak", ""] {
            assert!(!admin_runnable_ext(ext), "{ext} 不应可提权运行");
        }
    }

    #[test]
    fn remote_paths_are_rejected() {
        for path in [
            "sftp://u@h/a.exe",
            "nfs://h/a.exe",
            "smb://h/a.exe",
            "http://h/a.exe",
            "https://h/a.exe",
        ] {
            let err = ensure_local_path(path).unwrap_err();
            assert!(err.starts_with("ELEVATE_FAILED|"), "{err}");
        }
        assert!(ensure_local_path(r"C:\Tools\a.exe").is_ok());
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn non_windows_reports_unsupported() {
        assert!(!is_elevated());
        let err = open_as_admin("/tmp/a.exe".into()).unwrap_err();
        assert!(err.starts_with("NOT_SUPPORTED|"), "{err}");
    }
}
