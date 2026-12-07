//! 系统原生文件图标(v0.55):Windows 按扩展名(或 exe/msi 按文件)提取注册表关联的
//! 应用图标 → PNG data URL;macOS 走 NSWorkspace(暂桩 None,待真机验证接通);
//! Linux 无对应机制恒 None(前端回退内置图标,设置开关可整体关闭)。
//!
//! 提取管线(Windows):SHGetFileInfoW(SHGFI_SYSICONINDEX [+ SHGFI_USEFILEATTRIBUTES,
//! 路径传 "*.{ext}" 无需文件真实存在])拿系统图像列表索引 → SHGetImageList(SHIL_JUMBO
//! =256px)→ IImageList::GetIcon(ILD_TRANSPARENT) → HICON → GetIconInfo+GetDIBits 取
//! 32bpp BGRA(顶朝下)→ 修 alpha(全零视为不透明;0<a<255 反预乘)→ BGRA→RGBA →
//! image crate 缩放(只降不升)+PNG 编码。
//! jumbo 假放大:无原生 256px 图标的类型拿到的是小内容铺大画布——实际位图宽 <96px
//! 时销毁重取 SHIL_EXTRALARGE(48px 真内容)。
//! 基线比对:伪扩展名 ".rdirgeneric"(系统无关联 → 通用白纸图标)同样提取,PNG 字节
//! 相同即视为「系统无关联图标」→ None。
//! 缓存:app_data_dir/icons/{hash(key)}.png,key = ext|size 或 path|mtime|size;
//! 条目 >7 天过期(用户改文件关联后自动重取);原子写(tmp+rename)。与 thumbs 同约定:
//! base64 data URL,不启用 asset protocol、不改 capabilities 权限面。

use base64::Engine as _;
use std::path::PathBuf;

/// 缓存有效期:文件关联可被用户/安装器改写,7 天后重取。
const CACHE_TTL_DAYS: u64 = 7;

/// 阻塞核心(供 web 桥复用):返回 PNG bytes 直接落缓存,产出 data URL。
pub fn native_icon_get_in(
    dir: PathBuf,
    ext: &str,
    path: Option<&str>,
    size: u32,
) -> Option<String> {
    // 尺寸只认两档:sm=32(列表行)、lg=256(画廊/预览头大图)
    let size = if size >= 128 { 256u32 } else { 32u32 };
    let ext = ext.trim_start_matches('.').to_lowercase();
    if ext.is_empty() {
        return None;
    }
    // 缓存键:扩展名图标按 ext;exe/msi 等每文件图标带 path|mtime
    let key = match path {
        Some(p) => {
            let mtime = std::fs::metadata(p)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            format!("{p}|{mtime}|{size}")
        }
        None => format!("ext|{ext}|{size}"),
    };
    if let Some(png) = read_cache(&dir, &key) {
        return Some(encode_data_url(&png));
    }
    let png = extract_png(&ext, path, size)?;
    // 与「无关联基线」相同 → 系统没有该扩展名的专属图标,前端回退内置
    if !is_path_based(path) && png == generic_baseline_png(&ext, size) {
        return None;
    }
    write_cache(&dir, &key, &png);
    Some(encode_data_url(&png))
}

/// 取原生文件图标 data URL;不支持的平台 / 无关联 / 失败 → Ok(None)(前端回退内置)。
#[tauri::command]
pub async fn native_icon_get(
    app: tauri::AppHandle,
    ext: String,
    path: Option<String>,
    size: u32,
) -> Result<Option<String>, String> {
    let dir = crate::paths::data_dir(&app)?.join("icons");
    tauri::async_runtime::spawn_blocking(move || {
        native_icon_get_in(dir, &ext, path.as_deref(), size)
    })
    .await
    .map_err(|e| format!("图标任务失败: {e}"))
}

fn is_path_based(path: Option<&str>) -> bool {
    path.is_some()
}

fn encode_data_url(png: &[u8]) -> String {
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )
}

/// 缓存文件名:64 位哈希(key)。碰撞只导致图标串用(同尺寸下概率极低),无数据风险。
fn cache_path(dir: &PathBuf, key: &str) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut hasher);
    dir.join(format!("{:016x}.png", hasher.finish()))
}

fn read_cache(dir: &PathBuf, key: &str) -> Option<Vec<u8>> {
    let p = cache_path(dir, key);
    let meta = std::fs::metadata(&p).ok()?;
    let age = meta
        .modified()
        .ok()?
        .elapsed()
        .ok()
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if age > CACHE_TTL_DAYS * 24 * 3600 {
        return None; // 过期重取
    }
    std::fs::read(&p).ok()
}

/// 原子写缓存(tmp+rename,同 thumbs)
fn write_cache(dir: &PathBuf, key: &str, png: &[u8]) {
    std::fs::create_dir_all(dir).ok();
    let target = cache_path(dir, key);
    let tmp = target.with_extension("tmp");
    if std::fs::write(&tmp, png).is_ok() {
        std::fs::rename(&tmp, &target).ok();
    }
}

/// 「系统无关联」基线:伪扩展名的提取结果(通用白纸图标)。提取失败返回哨兵空串
/// (永不相等,即基线不可得时不做基线判定,宁可给出图标)。
fn generic_baseline_png(ext: &str, size: u32) -> Vec<u8> {
    // 伪扩展名本身不参与比较,取一个极不可能注册的后缀
    let _ = ext;
    extract_png("rdirgeneric0", None, size).unwrap_or_default()
}

#[cfg(windows)]
fn extract_png(ext: &str, path: Option<&str>, want: u32) -> Option<Vec<u8>> {
    // Shell 图标提取管线(SHGetFileInfoW 内部经 shell 缓存 marshal)在多线程并发下
    // 观测到瞬时失败(实测 cargo test 并行用例 SHGetFileInfoW 返回 0)——全程串行化;
    // 提取本身毫秒级且结果有磁盘缓存,锁不构成瓶颈。再补一次重试兜底。
    use std::sync::Mutex;
    static EXTRACT_LOCK: Mutex<()> = Mutex::new(());
    let _guard = EXTRACT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let index = match sysicon_index(ext, path) {
        Some(i) => Some(i),
        None => sysicon_index(ext, path), // 瞬时失败重试一次
    }?;
    let hicon = unsafe { icon_at_size(index, want)? };
    let png = unsafe { hicon_to_png(hicon, want) };
    unsafe { windows::Win32::UI::WindowsAndMessaging::DestroyIcon(hicon).ok() };
    png
}

#[cfg(not(windows))]
fn extract_png(_ext: &str, _path: Option<&str>, _want: u32) -> Option<Vec<u8>> {
    // macOS:待接 NSWorkspace iconForFileType(需真机验证缩放与 alpha 表现);
    // Linux:无系统级扩展名图标机制。两者前端都回退内置图标。
    None
}

// ==================== Windows:Shell 图标 → PNG ====================

#[cfg(windows)]
fn sysicon_index(ext: &str, path: Option<&str>) -> Option<i32> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL;
    use windows::Win32::UI::Shell::{
        SHGetFileInfoW, SHFILEINFOW, SHGFI_SYSICONINDEX, SHGFI_USEFILEATTRIBUTES,
    };

    // 扩展名图标:传 "*.ext" + USEFILEATTRIBUTES,文件无需真实存在;
    // 文件图标(exe/msi):传真实路径,Shell 直接读 PE 资源。
    let display: String = match path {
        Some(p) => p.to_string(),
        None => format!("*.{ext}"),
    };
    let wide: Vec<u16> = display.encode_utf16().chain(std::iter::once(0)).collect();
    let mut shfi = SHFILEINFOW::default();
    let mut flags = SHGFI_SYSICONINDEX;
    if path.is_none() {
        flags |= SHGFI_USEFILEATTRIBUTES;
    }
    let ok = unsafe {
        SHGetFileInfoW(
            PCWSTR::from_raw(wide.as_ptr()),
            FILE_ATTRIBUTE_NORMAL,
            Some(&mut shfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            flags,
        )
    };
    if ok == 0 {
        return None;
    }
    Some(shfi.iIcon)
}

/// 从指定尺寸档的系统图像列表取图标;want≥128 时做 jumbo 假放大检测(<96px 实宽
/// 改取 EXTRALARGE 48px 的真内容)。
#[cfg(windows)]
unsafe fn icon_at_size(
    index: i32,
    want: u32,
) -> Option<windows::Win32::UI::WindowsAndMessaging::HICON> {
    use windows::Win32::UI::Controls::{IImageList, ILD_TRANSPARENT};
    use windows::Win32::UI::Shell::{SHGetImageList, SHIL_EXTRALARGE, SHIL_JUMBO};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

    let take = |which: u32| -> Option<HICON> {
        let list: IImageList = unsafe { SHGetImageList(which as i32) }.ok()?;
        unsafe { list.GetIcon(index, ILD_TRANSPARENT.0) }.ok()
    };

    let hicon = take(SHIL_JUMBO)?;
    if want >= 128 {
        let (w, _) = unsafe { icon_bitmap_size(hicon) }.unwrap_or((0, 0));
        if w > 0 && w < 96 {
            unsafe { DestroyIcon(hicon).ok() };
            return take(SHIL_EXTRALARGE);
        }
    }
    Some(hicon)
}

/// HICON 实际位图尺寸(经 GetIconInfo);仅 mask 的单色图标 mask 高含两倍。
#[cfg(windows)]
unsafe fn icon_bitmap_size(
    hicon: windows::Win32::UI::WindowsAndMessaging::HICON,
) -> Option<(i32, i32)> {
    use windows::Win32::Graphics::Gdi::DeleteObject;
    use windows::Win32::UI::WindowsAndMessaging::{GetIconInfo, ICONINFO};

    let mut info = ICONINFO::default();
    unsafe { GetIconInfo(hicon, &mut info) }.ok()?;
    let size = unsafe { bitmap_size(info.hbmColor) }
        .or_else(|| unsafe { bitmap_size(info.hbmMask) }.map(|(w, h)| (w, h / 2)));
    unsafe { DeleteObject(info.hbmMask.into()).ok() };
    if !info.hbmColor.is_invalid() {
        unsafe { DeleteObject(info.hbmColor.into()).ok() };
    }
    size
}

/// HICON → RGBA → PNG(want 只降不升:48px 源不放大到 256,免糊)。
#[cfg(windows)]
unsafe fn hicon_to_png(
    hicon: windows::Win32::UI::WindowsAndMessaging::HICON,
    want: u32,
) -> Option<Vec<u8>> {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, BITMAPINFO, BITMAPINFOHEADER,
        DIB_RGB_COLORS, HDC,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetIconInfo, ICONINFO};

    let mut info = ICONINFO::default();
    unsafe { GetIconInfo(hicon, &mut info) }.ok()?;
    let (mask, color) = (info.hbmMask, info.hbmColor);
    let has_color = !color.is_invalid();
    let result = (|| {
        // 彩色位图尺寸为准;仅 mask(单色图标)时 mask 高含 XOR+AND 两倍
        let (w, h) = unsafe { bitmap_size(color) }
            .or_else(|| unsafe { bitmap_size(mask) }.map(|(w, h)| (w, h / 2)))?;
        if w == 0 || h == 0 {
            return None;
        }
        let dc: HDC = unsafe { CreateCompatibleDC(None) };
        if dc.is_invalid() {
            return None;
        }
        let mut bi = BITMAPINFO::default();
        bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bi.bmiHeader.biWidth = w;
        bi.bmiHeader.biHeight = -h; // 顶朝下,行序与 PNG 一致
        bi.bmiHeader.biPlanes = 1;
        bi.bmiHeader.biBitCount = 32;
        bi.bmiHeader.biCompression = 0; // BI_RGB
        let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
        let src = if has_color { color } else { mask };
        let rows = unsafe {
            GetDIBits(
                dc,
                src,
                0,
                h as u32,
                Some(buf.as_mut_ptr() as *mut std::ffi::c_void),
                &mut bi,
                DIB_RGB_COLORS,
            )
        };
        unsafe { DeleteDC(dc).ok() };
        if rows == 0 {
            return None;
        }
        // 修 alpha:全零(经典 24bit 图标 alpha 通道无效)→ 不透明;
        // 0<a<255 反预乘(32bpp 图标位图为预乘 alpha)
        let opaque = buf.chunks_exact(4).all(|px| px[3] == 0);
        for px in buf.chunks_exact_mut(4) {
            let a = px[3];
            if opaque {
                px[3] = 255;
            } else if a > 0 && a < 255 {
                let f = 255u16 / a as u16;
                px[0] = ((px[0] as u16 * f).min(255)) as u8;
                px[1] = ((px[1] as u16 * f).min(255)) as u8;
                px[2] = ((px[2] as u16 * f).min(255)) as u8;
            }
            px.swap(0, 2); // BGRA → RGBA
        }
        // 单色图标无 alpha:mask 决定透明(简化:mask 全位 = 不透明,罕见路径可接受)
        let img = image::RgbaImage::from_raw(w as u32, h as u32, buf)?;
        let dynimg = image::DynamicImage::ImageRgba8(img);
        let out = if want < w as u32 {
            dynimg.resize_exact(want, want, image::imageops::FilterType::Lanczos3)
        } else {
            dynimg
        };
        let mut png: Vec<u8> = Vec::new();
        out.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .ok()?;
        Some(png)
    })();
    unsafe { DeleteObject(mask.into()).ok() };
    if has_color {
        unsafe { DeleteObject(color.into()).ok() };
    }
    result
}

/// 位图实际尺寸(GetObjectW BITMAP);句柄无效 → None。
#[cfg(windows)]
unsafe fn bitmap_size(hbm: windows::Win32::Graphics::Gdi::HBITMAP) -> Option<(i32, i32)> {
    use windows::Win32::Graphics::Gdi::{GetObjectW, BITMAP};
    if hbm.is_invalid() {
        return None;
    }
    let mut bm = BITMAP::default();
    let got = unsafe {
        GetObjectW(
            hbm.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bm as *mut BITMAP as *mut std::ffi::c_void),
        )
    };
    if got == 0 {
        return None;
    }
    Some((bm.bmWidth, bm.bmHeight))
}

#[cfg(windows)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn notepad_exe_yields_icon() {
        // 系统自带的 notepad.exe:按文件提取,CI Windows runner 也必有关联
        let p = "C:\\Windows\\System32\\notepad.exe";
        if !std::path::Path::new(p).exists() {
            return; // 32 位系统路径差异等,直接跳过
        }
        let png = extract_png("exe", Some(p), 32).expect("notepad 应能提取图标");
        assert!(png.len() > 100);
        // PNG 魔数
        assert_eq!(&png[..4], &[0x89, b'P', b'N', b'G']);
    }

    #[cfg(windows)]
    #[test]
    fn unregistered_ext_returns_none_via_baseline() {
        // 伪扩展名:系统无关联 → 提取结果与基线相同 → native_icon_get_in 返回 None
        let dir = std::env::temp_dir().join(format!("rdir-nativeicon-{}", std::process::id()));
        let out = native_icon_get_in(dir.clone(), "rdirfakeext0", None, 32);
        assert!(out.is_none(), "无关联扩展名应回退 None");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(windows)]
    #[test]
    fn cache_roundtrip() {
        let dir =
            std::env::temp_dir().join(format!("rdir-nativeicon-cache-{}", std::process::id()));
        let key = "test|32";
        write_cache(&dir, key, b"fakepng");
        assert_eq!(read_cache(&dir, key), Some(b"fakepng".to_vec()));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(not(windows))]
    #[test]
    fn unsupported_platform_returns_none() {
        let dir = std::env::temp_dir().join(format!("rdir-nativeicon-{}", std::process::id()));
        assert!(native_icon_get_in(dir, "docx", None, 32).is_none());
        std::fs::remove_dir_all(&dir).ok();
    }
}
