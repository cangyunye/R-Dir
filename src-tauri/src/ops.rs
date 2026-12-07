use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// 传输进度回调事件（本地复制/移动）。
pub enum CbEvent<'a> {
    /// 开始复制一个文件（携带源文件名，展示用）
    Start(&'a str),
    /// 当前文件字节进度：(已复制字节, 总字节)
    Bytes(u64, u64),
    /// 一个顶层条目完成（含被跳过的），用于递增 done_files
    EntryDone,
}

/// 进度回调。返回 false 表示用户取消，引擎应尽快中止（就地清理半成品）。
pub type ProgressCb<'a> = &'a mut dyn FnMut(CbEvent) -> bool;

/// 回调报取消时统一走这个错误，命令层据此把提示收敛为「已取消」。
fn cancelled() -> std::io::Error {
    std::io::Error::other(crate::ERR_CANCELLED)
}

/// 一条待用户裁决的同名冲突。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub src: String,
    pub dest: String,
    /// 源类型："file" | "dir"
    pub src_kind: String,
    /// 目标已存在类型："file" | "dir"
    pub dest_kind: String,
    /// 默认改名（`name_1.ext`），保证当前不冲突
    pub suggest: String,
}

/// 用户对某条冲突的裁决。序列化为 `{ "action": "overwrite" | "skip" | "rename", "name": "..." }`
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum Resolution {
    Overwrite,
    Rename { name: String },
    Skip,
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Copy,
    Move,
}

fn kind(is_dir: bool) -> &'static str {
    if is_dir {
        "dir"
    } else {
        "file"
    }
}

/// 扫描复制/移动前需要用户裁决的同名冲突。
///
/// 规则：目录 vs 目录视为可合并，不产生冲突（递归下钻）；其余（文件 vs 文件、
/// 文件 vs 目录、目录 vs 文件）均为冲突，逐条返回。
pub fn scan_conflicts(paths: &[String], dest: &str) -> Result<Vec<Conflict>, String> {
    let dest = PathBuf::from(normalize_dest(dest));
    if !dest.is_dir() {
        return Err(format!("目标不是目录：{}", dest.display()));
    }
    let mut out = Vec::new();
    for p in paths {
        let src = Path::new(p);
        let name = src.file_name().ok_or_else(|| format!("非法路径：{}", p))?;
        scan_into(src, &dest.join(name), &mut out);
    }
    Ok(out)
}

/// v0.28.0 目录复制语义：顶层**目录**复制到某目录时，若目标已有同名目录，
/// 单独报出（scan_conflicts 对目录 vs 目录走合并不报），并给出 `name (2)`
/// 风格的唯一建议名，供「同目录复制 → 询问是否新增目录」一键改名。
pub fn scan_dir_duplicates(paths: &[String], dest: &str) -> Result<Vec<DupDir>, String> {
    let dest = PathBuf::from(normalize_dest(dest));
    if !dest.is_dir() {
        return Err(format!("目标不是目录：{}", dest.display()));
    }
    let mut out = Vec::new();
    for p in paths {
        let src = Path::new(p);
        if !src.is_dir() {
            continue;
        }
        let name = src.file_name().ok_or_else(|| format!("非法路径：{}", p))?;
        let target = dest.join(name);
        if target.is_dir() {
            out.push(DupDir {
                src: src.to_string_lossy().to_string(),
                suggest: suggest_dir_name(&target),
            });
        }
    }
    Ok(out)
}

/// 一条顶层同名目录重复（仅复制语义用）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DupDir {
    pub src: String,
    /// 目标父目录下不冲突的新名字（`name (2)` 递增）
    pub suggest: String,
}

/// `name (2)` 风格递增（对齐资源管理器「副本」命名），直到不冲突。
fn suggest_dir_name(target: &Path) -> String {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    let fname = target
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    for i in 2..10000u32 {
        let cand = format!("{} ({})", fname, i);
        if !parent.join(&cand).exists() {
            return cand;
        }
    }
    fname
}

fn scan_into(src: &Path, dst: &Path, out: &mut Vec<Conflict>) {
    if !dst.exists() {
        return;
    }
    let src_is_dir = src.is_dir();
    let dst_is_dir = dst.is_dir();
    if src_is_dir && dst_is_dir {
        // 同名目录 → 合并，继续下钻找文件级冲突
        if let Ok(rd) = fs::read_dir(src) {
            for e in rd.flatten() {
                scan_into(&e.path(), &dst.join(e.file_name()), out);
            }
        }
        return;
    }
    out.push(Conflict {
        src: src.to_string_lossy().to_string(),
        dest: dst.to_string_lossy().to_string(),
        src_kind: kind(src_is_dir).into(),
        dest_kind: kind(dst_is_dir).into(),
        suggest: suggest_name(dst),
    });
}

/// 复制条目（按裁决表处理冲突），返回实际创建路径（供撤销记录）。
/// 无裁决记录的冲突按覆盖处理。
pub fn copy_entries_plan(
    paths: &[String],
    dest: &str,
    plan: &HashMap<String, Resolution>,
    mut cb: ProgressCb,
) -> Result<Vec<String>, String> {
    let dest = PathBuf::from(normalize_dest(dest));
    if !dest.is_dir() {
        return Err(format!("目标不是目录：{}", dest.display()));
    }
    let mut created = Vec::with_capacity(paths.len());
    for p in paths {
        let src = Path::new(p);
        let name = src.file_name().ok_or_else(|| format!("非法路径：{}", p))?;
        if let Some(t) = apply_transfer(src, &dest.join(name), plan, Mode::Copy, &mut cb)? {
            created.push(t.to_string_lossy().to_string());
        }
        if !cb(CbEvent::EntryDone) {
            return Err(cancelled().to_string());
        }
    }
    Ok(created)
}

/// 移动条目（按裁决表处理冲突），返回 (源, 目标) 路径对（供撤销反向移动）。
pub fn move_entries_plan(
    paths: &[String],
    dest: &str,
    plan: &HashMap<String, Resolution>,
    mut cb: ProgressCb,
) -> Result<Vec<(String, String)>, String> {
    let dest = PathBuf::from(normalize_dest(dest));
    if !dest.is_dir() {
        return Err(format!("目标不是目录：{}", dest.display()));
    }
    let mut moved = Vec::with_capacity(paths.len());
    for p in paths {
        let src = Path::new(p);
        let name = src.file_name().ok_or_else(|| format!("非法路径：{}", p))?;
        if let Some(t) = apply_transfer(src, &dest.join(name), plan, Mode::Move, &mut cb)? {
            moved.push((p.clone(), t.to_string_lossy().to_string()));
        }
        if !cb(CbEvent::EntryDone) {
            return Err(cancelled().to_string());
        }
    }
    Ok(moved)
}

/// 应用单个条目。返回最终落点；被跳过时返回 None。
fn apply_transfer(
    src: &Path,
    dst: &Path,
    plan: &HashMap<String, Resolution>,
    mode: Mode,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> Result<Option<PathBuf>, String> {
    let mut target = dst.to_path_buf();
    if dst.exists() {
        match plan.get(&dst.to_string_lossy().to_string()) {
            Some(Resolution::Skip) => return Ok(None),
            Some(Resolution::Rename { name }) => {
                if name.trim().is_empty() {
                    return Err("改名不能为空".into());
                }
                target = dst.parent().unwrap_or_else(|| Path::new(".")).join(name);
                if target.exists() {
                    return Err(format!("改名目标已存在：{}", name));
                }
            }
            // 无裁决记录 → 覆盖（兼容旧调用方）
            Some(Resolution::Overwrite) | None => {}
        }
    }
    if src.is_dir() {
        apply_dir(src, &target, plan, mode, cb)?;
    } else {
        apply_file(src, &target, mode, cb)?;
    }
    Ok(Some(target))
}

fn apply_dir(
    src: &Path,
    target: &Path,
    plan: &HashMap<String, Resolution>,
    mode: Mode,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> Result<(), String> {
    if target.exists() {
        if target.is_dir() {
            // 合并：保留目标已有内容
        } else {
            force_remove_file(target)
                .map_err(|e| busy_or(format!("覆盖 {} 失败", target.display()), e))?;
        }
    }
    fs::create_dir_all(target).map_err(|e| format!("创建目录 {} 失败：{}", target.display(), e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("读取 {} 失败：{}", src.display(), e))?
    {
        let e = entry.map_err(|e| e.to_string())?;
        apply_transfer(&e.path(), &target.join(e.file_name()), plan, mode, cb)?;
    }
    if mode == Mode::Move {
        // 跳过项会留在源目录，非空则删除失败，保留即可
        let _ = fs::remove_dir(src);
    }
    Ok(())
}

fn apply_file(
    src: &Path,
    target: &Path,
    mode: Mode,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> Result<(), String> {
    if target.exists() && target.is_dir() {
        fs::remove_dir_all(target)
            .map_err(|e| busy_or(format!("覆盖目录 {} 失败", target.display()), e))?;
    }
    if mode == Mode::Move {
        // rename 本身即可替换已存在目标（Unix 原子；Windows 走 MOVEFILE_REPLACE_EXISTING），
        // 不再「先删目标再改名」——改名或回退复制失败时旧目标原地保留
        if rename_replace(src, target).is_ok() {
            return Ok(());
        }
        copy_file_progress(src, target, cb)
            .map_err(|e| busy_or(format!("移动 {} 失败", src.display()), e))?;
        force_remove_file(src)
            .map_err(|e| busy_or(format!("移动 {} 清理失败", src.display()), e))?;
    } else {
        copy_file_progress(src, target, cb)
            .map_err(|e| busy_or(format!("复制 {} 失败", src.display()), e))?;
    }
    Ok(())
}

/// 目标已存在时生成 `name_1.ext` 式默认改名（下划线 + 递增序号，插在扩展名前）。
fn suggest_name(dest: &Path) -> String {
    let parent = dest.parent().unwrap_or_else(|| Path::new("."));
    let fname = dest
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let (stem, ext) = split_ext(&fname);
    for i in 1..10000u32 {
        let cand = format!("{}_{}{}", stem, i, ext);
        if !parent.join(&cand).exists() {
            return cand;
        }
    }
    fname
}

/// 拆分扩展名（最后一个 `.`，且不在开头，兼容 `.bashrc`）。
/// pub(crate)：SFTP 冲突扫描的建议名生成复用同一契约（`name_1.ext`）。
pub(crate) fn split_ext(name: &str) -> (String, String) {
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.to_string(), String::new()),
    }
}

/// 复制条目（目录递归）到目标目录，同名**覆盖**（目录整体替换、类型冲突亦覆盖）。
/// 返回每个条目的实际创建路径（供撤销栈记录）。
pub fn copy_entries(
    paths: &[String],
    dest: &str,
    mut cb: ProgressCb,
) -> Result<Vec<String>, String> {
    let dest = PathBuf::from(normalize_dest(dest));
    if !dest.is_dir() {
        return Err(format!("目标不是目录：{}", dest.display()));
    }
    let mut created = Vec::with_capacity(paths.len());
    for p in paths {
        let src = Path::new(p);
        let name = src.file_name().ok_or_else(|| format!("非法路径：{}", p))?;
        let target = dest.join(name);
        copy_recursive(src, &target, &mut cb).map_err(|e| busy_or(format!("复制 {p} 失败"), e))?;
        created.push(target.to_string_lossy().to_string());
        if !cb(CbEvent::EntryDone) {
            return Err(cancelled().to_string());
        }
    }
    Ok(created)
}

/// 移动条目：同卷 rename，跨卷回退为复制 + 删除。
/// 返回每对 (源路径, 目标路径)，供撤销栈反向移动。
pub fn move_entries(
    paths: &[String],
    dest: &str,
    mut cb: ProgressCb,
) -> Result<Vec<(String, String)>, String> {
    let dest = PathBuf::from(normalize_dest(dest));
    if !dest.is_dir() {
        return Err(format!("目标不是目录：{}", dest.display()));
    }
    let mut moved = Vec::with_capacity(paths.len());
    for p in paths {
        let src = Path::new(p);
        let name = src.file_name().ok_or_else(|| format!("非法路径：{}", p))?;
        let target = dest.join(name);
        // 跨卷 rename 会失败，回退 copy+delete；同卷直接覆盖
        if fs::rename(src, &target).is_err() {
            copy_recursive(src, &target, &mut cb)
                .map_err(|e| busy_or(format!("移动 {p} 失败"), e))?;
            remove_recursive(src).map_err(|e| busy_or(format!("移动 {p} 清理失败"), e))?;
        }
        moved.push((p.clone(), target.to_string_lossy().to_string()));
        if !cb(CbEvent::EntryDone) {
            return Err(cancelled().to_string());
        }
    }
    Ok(moved)
}

/// 校验用户输入的名称是单一路径片段。
/// 前端已过滤，这里是 IPC 边界的兜底：`Path::join` 遇到绝对路径会**替换**基路径，
/// 遇到 `..` 会跳出目标目录，两者都必须挡住。
fn check_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("名称不能为空".into());
    }
    if name == "." || name == ".." {
        return Err(format!("名称不合法：{}", name));
    }
    if name.contains('/') || (cfg!(windows) && name.contains('\\')) {
        return Err("名称不能包含路径分隔符".into());
    }
    Ok(())
}

/// 重命名条目，返回新路径。
pub fn rename_entry(path: &str, new_name: &str) -> Result<String, String> {
    let p = Path::new(path);
    check_name(new_name)?;
    let parent = p.parent().ok_or("无父目录")?;
    let target = parent.join(new_name);
    if target.exists() {
        // v0.52 契约化：对齐 create 路径的 EXISTS 码（批量改名行状态可编码化解析）
        return Err(format!("EXISTS|同名条目已存在：{new_name}"));
    }
    fs::rename(p, &target).map_err(|e| busy_or("重命名失败".into(), e))?;
    Ok(target.to_string_lossy().to_string())
}

/// 将 trash crate 的错误转为人话提示（分支跨平台：Windows IFileOperation / macOS NSFileManager）。
fn map_trash_error(msg: String) -> String {
    if msg.contains("Read-only") || msg.contains("只读") {
        // 只读卷（如外置克隆系统盘的 sealed 系统卷）无法写入其废纸篓——与授权/管理员身份
        // 无关，只能永久删除或先把文件移到可写卷。NSError 文案随系统语言本地化，故中英文都匹配。
        format!("删除失败：该磁盘可能为只读（如外置系统盘的系统卷，无法写入其废纸篓），无法移入回收站；可改用永久删除，或先把文件移到可写磁盘。
详情：{}", msg)
    } else if msg.contains("拒绝访问")
        || msg.contains("Permission denied")
        || msg.contains("access")
    {
        format!(
            "删除失败：权限不足，请以管理员身份运行 R-Dir，或将文件拖到回收站后手动清空。
详情：{}",
            msg
        )
    } else if msg.contains("being used") || msg.contains("占用") {
        // 码化：前端 isInUseError 命中后弹占用详情对话框（fslock 列占用者），不再只给一句提示
        format!(
            "{}|文件正在被其他程序占用，请关闭后重试。详情：{}",
            crate::ERR_IN_USE,
            msg
        )
    } else if msg.contains("aborted") || msg.contains("Aborted") {
        // IFileOperation 的 "Some operations were aborted"：多为句柄占用或回收站瞬时不可用
        "删除失败：无法移入回收站（目录可能正被其他程序占用，或该磁盘回收站暂不可用）".to_string()
    } else {
        format!("删除失败：{}", msg)
    }
}

/// 删除条目（进回收站）。
/// IFileOperation 偶发瞬时中止（目录句柄被占用、回收站忙等），非 macOS 重试一次再报错。
/// macOS：统一走 `NSFileManager.trashItemAtURL`（无需任何 TCC 授权，跨卷 / `.Trashes`
/// 等边界由系统自处理）。不采用 trash 默认的访达 AppleScript 路径——那依赖「自动化」
/// 授权，adhoc 签名构建几乎必被拒（-1743），表现为完全无法删除；访达路径唯一的增益是
/// 访达右键的「放回原处」，不值得为此背上授权依赖。应用内撤销（restore_from_trash 读
/// `~/.Trash`）不受影响。
#[cfg(target_os = "macos")]
pub fn delete_entries(paths: &[String]) -> Result<(), String> {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    use trash::TrashContext;
    let paths: Vec<&Path> = paths.iter().map(|s| Path::new(s)).collect();
    let mut ctx = TrashContext::new();
    ctx.set_delete_method(DeleteMethod::NsFileManager);
    ctx.delete_all(&paths)
        .map_err(|e| map_trash_error(e.to_string()))
}

#[cfg(not(target_os = "macos"))]
pub fn delete_entries(paths: &[String]) -> Result<(), String> {
    let paths: Vec<&Path> = paths.iter().map(|s| Path::new(s)).collect();
    let attempt = || trash::delete_all(&paths).map_err(|e| map_trash_error(e.to_string()));
    match attempt() {
        Ok(()) => Ok(()),
        Err(_) => {
            std::thread::sleep(std::time::Duration::from_millis(250));
            attempt()
        }
    }
}

/// 永久删除条目（绕过回收站，不可恢复）。
pub fn permanent_delete_entries(paths: &[String]) -> Result<(), String> {
    for p in paths {
        let path = Path::new(p);
        remove_recursive(path).map_err(|e| busy_or(format!("永久删除 {p} 失败"), e))?;
    }
    Ok(())
}

/// 从回收站还原条目（撤销删除用）。按原始路径匹配，同路径多条取删除时间最新的一条。
/// 返回实际还原的路径。
/// 注：`trash::os_limited` 仅在 Windows 与非 macOS 的 Unix 提供（macOS 走 Finder 回收站），
/// 故 macOS 分支单独实现。
#[cfg(not(target_os = "macos"))]
pub fn restore_from_trash(paths: &[String]) -> Result<Vec<String>, String> {
    use std::collections::{HashMap, HashSet};
    use trash::os_limited;
    let want: HashSet<&str> = paths.iter().map(|s| s.as_str()).collect();
    let items = os_limited::list().map_err(|e| format!("读取回收站失败：{}", e))?;
    let mut latest: HashMap<String, trash::TrashItem> = HashMap::new();
    for item in items {
        let orig = item.original_path().to_string_lossy().to_string();
        if !want.contains(orig.as_str()) {
            continue;
        }
        match latest.get(&orig) {
            Some(prev) if prev.time_deleted >= item.time_deleted => continue,
            _ => {
                latest.insert(orig, item);
            }
        }
    }
    if latest.is_empty() {
        return Err("回收站中找不到这些条目，可能已被清空或移走".into());
    }
    let restore: Vec<trash::TrashItem> = latest.into_values().collect();
    let restored: Vec<String> = restore
        .iter()
        .map(|i| i.original_path().to_string_lossy().to_string())
        .collect();
    os_limited::restore_all(restore).map_err(|e| format!("从回收站还原失败：{}", e))?;
    Ok(restored)
}

/// macOS：trash crate 不提供 os_limited（Finder 回收站），按同名条目从 `~/.Trash` 移回原路径。
/// 覆盖常见场景（主卷、未重名冲突）；外置卷（/Volumes/X/.Trashes）与重名冲突条目会报「找不到」。
#[cfg(target_os = "macos")]
pub fn restore_from_trash(paths: &[String]) -> Result<Vec<String>, String> {
    let trash_dir = dirs::home_dir().ok_or("无法定位用户目录")?.join(".Trash");
    let mut restored = Vec::new();
    for p in paths {
        let orig = Path::new(p);
        let name = orig
            .file_name()
            .ok_or_else(|| format!("非法路径：{p}"))?
            .to_string_lossy()
            .to_string();
        let cand = trash_dir.join(&name);
        if !cand.exists() {
            return Err(format!(
                "回收站中找不到 {name}（可能已被清空、重名冲突或位于外置卷）"
            ));
        }
        if orig.exists() {
            return Err(format!("原位置已有同名项目，无法还原：{p}"));
        }
        if let Some(parent) = orig.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
        }
        if fs::rename(&cand, orig).is_err() {
            // 跨卷回退：复制 + 删除
            copy_recursive(&cand, orig, &mut |_| true).map_err(|e| format!("还原失败：{e}"))?;
            remove_recursive(&cand).map_err(|e| format!("还原清理失败：{e}"))?;
        }
        restored.push(p.clone());
    }
    Ok(restored)
}

/// 新建文件夹，返回新路径。撞名产出 EXISTS 码（i18n 错误码契约；前端自动顺延编号重试）。
pub fn create_dir(parent: &str, name: &str) -> Result<String, String> {
    check_name(name)?;
    let target = Path::new(parent).join(name);
    fs::create_dir(&target).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            format!("EXISTS|同名条目已存在：{name}")
        } else {
            format!("新建文件夹失败：{e}")
        }
    })?;
    Ok(target.to_string_lossy().to_string())
}

/// 新建空文件，返回新路径。撞名产出 EXISTS 码（同 create_dir）。
pub fn create_file(parent: &str, name: &str) -> Result<String, String> {
    check_name(name)?;
    let target = Path::new(parent).join(name);
    // create_new = 已存在即报错（fs::write 会静默覆盖，语义错误）
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                format!("EXISTS|同名文件已存在：{name}")
            } else {
                format!("新建文件失败：{e}")
            }
        })?;
    Ok(target.to_string_lossy().to_string())
}

fn copy_recursive(
    src: &Path,
    dst: &Path,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> std::io::Result<()> {
    if src.is_dir() {
        // 覆盖语义：目标已存在时先删除再复制；目标若是文件也一并清除（类型冲突同步用）
        if dst.exists() {
            if dst.is_dir() {
                std::fs::remove_dir_all(dst)?;
            } else {
                std::fs::remove_file(dst)?;
            }
        }
        fs::create_dir_all(dst)?;
        for entry in fs::read_dir(src)? {
            let e = entry?;
            copy_recursive(&e.path(), &dst.join(e.file_name()), cb)?;
        }
    } else {
        // 文件覆盖目录（类型冲突同步用）
        if dst.exists() && dst.is_dir() {
            std::fs::remove_dir_all(dst)?;
        }
        copy_file_progress(src, dst, cb)?;
    }
    Ok(())
}

/// 平台快速路径：能 reflink/克隆就不搬数据，能交给系统复制引擎就不过应用内存。
/// Ok(true) = 已由快速路径完成；Ok(false) = 平台/文件系统不支持，走回退循环；
/// Err = 快速路径中途失败（半成品已就地清理）。
#[allow(unused_variables)]
fn copy_file_fast(
    src: &Path,
    dst: &Path,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> std::io::Result<bool> {
    #[cfg(windows)]
    return copy_file_fast_windows(src, dst, cb);
    #[cfg(target_os = "macos")]
    return copy_file_fast_macos(src, dst, cb);
    #[cfg(target_os = "linux")]
    return copy_file_fast_linux(src, dst, cb);
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        let _ = (src, dst, cb);
        Ok(false)
    }
}

/// Windows：CopyFileExW（系统复制引擎，块级进度回调，回调内可取消；
/// 返回 PROGRESS_CANCEL 时系统自行删除目标半成品）。
#[cfg(windows)]
fn copy_file_fast_windows(
    src: &Path,
    dst: &Path,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> std::io::Result<bool> {
    use std::os::raw::c_void;
    use std::os::windows::ffi::OsStrExt;

    type DWORD = u32;
    type LPVOID = *mut c_void;
    const PROGRESS_CONTINUE: DWORD = 0;
    const PROGRESS_CANCEL: DWORD = 1;
    const ERROR_REQUEST_ABORTED: i32 = 1235;
    const ERROR_OPERATION_ABORTED: i32 = 995;

    extern "system" {
        fn CopyFileExW(
            lpExistingFileName: *const u16,
            lpNewFileName: *const u16,
            lpProgressRoutine: Option<
                unsafe extern "system" fn(
                    i64,
                    i64,
                    i64,
                    i64,
                    DWORD,
                    DWORD,
                    *mut c_void,
                    *mut c_void,
                    LPVOID,
                ) -> DWORD,
            >,
            lpData: LPVOID,
            lpCancel: *mut i32,
            dwCopyFlags: DWORD,
        ) -> i32;
    }

    struct Ctx<'a>(&'a mut dyn FnMut(CbEvent) -> bool);

    extern "system" fn routine(
        total: i64,
        transferred: i64,
        _stream_size: i64,
        _stream_transferred: i64,
        _stream_number: DWORD,
        _reason: DWORD,
        _hsrc: *mut c_void,
        _hdst: *mut c_void,
        data: LPVOID,
    ) -> DWORD {
        let ctx = unsafe { &mut *(data as *mut Ctx) };
        if (ctx.0)(CbEvent::Bytes(
            transferred.max(0) as u64,
            total.max(0) as u64,
        )) {
            PROGRESS_CONTINUE
        } else {
            PROGRESS_CANCEL
        }
    }

    let to_wide = |p: &Path| -> Vec<u16> {
        p.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    };
    let srcw = to_wide(src);
    let dstw = to_wide(dst);
    let mut ctx = Ctx(cb);
    let mut cancel: i32 = 0;
    let ok = unsafe {
        CopyFileExW(
            srcw.as_ptr(),
            dstw.as_ptr(),
            Some(routine),
            &mut ctx as *mut Ctx as LPVOID,
            &mut cancel,
            0,
        )
    };
    if ok != 0 {
        Ok(true)
    } else {
        let e = std::io::Error::last_os_error();
        let _ = force_remove_file(dst); // 清理半成品（取消时系统通常已删，兜底）
        if e.raw_os_error() == Some(ERROR_REQUEST_ABORTED)
            || e.raw_os_error() == Some(ERROR_OPERATION_ABORTED)
        {
            Err(cancelled())
        } else {
            Err(e)
        }
    }
}

/// macOS：clonefile（APFS 同卷 O(1) 克隆，不搬数据）；跨卷/不支持时回退。
#[cfg(target_os = "macos")]
fn copy_file_fast_macos(
    src: &Path,
    dst: &Path,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> std::io::Result<bool> {
    use std::os::unix::ffi::OsStrExt;
    let csrc = std::ffi::CString::new(src.as_os_str().as_bytes())?;
    let cdst = std::ffi::CString::new(dst.as_os_str().as_bytes())?;
    let _ = force_remove_file(dst); // clonefile 要求目标不存在；此处语义为覆盖
    let rc = unsafe { libc::clonefile(csrc.as_ptr(), cdst.as_ptr(), 0) };
    if rc == 0 {
        let total = fs::metadata(src).map(|m| m.len()).unwrap_or(0);
        if !cb(CbEvent::Bytes(total, total)) {
            let _ = force_remove_file(dst);
            return Err(cancelled());
        }
        Ok(true)
    } else {
        let e = std::io::Error::last_os_error();
        match e.raw_os_error() {
            // EXDEV 跨卷 / ENOTSUP·ENOSYS 文件系统不支持 / EPERM / EINVAL → 回退；
            // EEXIST = 目标残留且删不掉，回退循环会用 File::create 再试一次
            Some(libc::EXDEV) | Some(libc::ENOTSUP) | Some(libc::ENOSYS) | Some(libc::EPERM)
            | Some(libc::EINVAL) | Some(libc::EEXIST) => Ok(false),
            _ => Err(e),
        }
    }
}

/// Linux：FICLONE ioctl（btrfs/XFS/ZFS/NFSv4.2 等 reflink，不搬数据）；不支持时回退。
/// （不再走 copy_file_range：本地常规文件上它只是内核态循环，收益可忽略，徒增部分拷贝的回退复杂度。）
#[cfg(target_os = "linux")]
fn copy_file_fast_linux(
    src: &Path,
    dst: &Path,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> std::io::Result<bool> {
    use std::os::unix::io::AsRawFd;
    let srcf = fs::File::open(src)?;
    let _ = force_remove_file(dst);
    let dstf = fs::File::create(dst)?;
    let rc = unsafe { libc::ioctl(dstf.as_raw_fd(), libc::FICLONE, srcf.as_raw_fd()) };
    if rc == 0 {
        let total = fs::metadata(src).map(|m| m.len()).unwrap_or(0);
        if !cb(CbEvent::Bytes(total, total)) {
            let _ = force_remove_file(dst);
            return Err(cancelled());
        }
        Ok(true)
    } else {
        // 文件系统不支持 reflink：删掉空目标，走用户态回退循环
        drop(dstf);
        let _ = force_remove_file(dst);
        Ok(false)
    }
}

/// 同目录临时文件名（事务化复制的中转）：固定前缀 + 进程 id + 原名哈希 + 进程内序号，
/// 避免与用户文件撞名；长度有界，长路径场景不会把临时路径顶过 MAX_PATH。
/// 与 dst 同卷保证最后一步 rename 是原子替换。
///
/// 序号保证每次调用拿到不同的名字。此前同名目标固定映射到同一个临时路径：一次覆盖失败
/// 若留下删不掉的半成品（Windows 只读属性 / macOS uchg 被快速路径从源原样带过来），
/// 之后每次复制同名文件都撞上它，再怎么重试都失败、换资源管理器却正常。
fn tmp_sibling(dst: &Path) -> PathBuf {
    use std::hash::{Hash, Hasher};
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let name = dst
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    name.hash(&mut h);
    dst.with_file_name(format!(
        ".rdir-tmp-{}-{:016x}-{:x}",
        std::process::id(),
        h.finish(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    ))
}

/// 取一个当前不存在的临时路径：撞上残留就强制清掉，清不掉换下一个序号。
fn fresh_tmp_sibling(dst: &Path) -> PathBuf {
    for _ in 0..8 {
        let t = tmp_sibling(dst);
        if fs::symlink_metadata(&t).is_err() || force_remove_file(&t).is_ok() {
            return t;
        }
    }
    tmp_sibling(dst)
}

/// macOS：清掉 uchg（UF_IMMUTABLE，访达「锁定」）——它阻止 unlink 与 rename 覆盖。
/// 只动这一位，其余 flags 原样保留。返回是否真的改了。
#[cfg(target_os = "macos")]
fn clear_immutable(p: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(p.as_os_str().as_bytes()) else {
        return false;
    };
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    if unsafe { libc::lstat(c.as_ptr(), &mut st) } != 0 {
        return false;
    }
    if st.st_flags & libc::UF_IMMUTABLE == 0 {
        return false;
    }
    unsafe { libc::chflags(c.as_ptr(), st.st_flags & !libc::UF_IMMUTABLE) == 0 }
}

/// 去掉阻止覆盖/删除的只读保护（尽力而为，返回是否有改动）。
///
/// Windows：FILE_ATTRIBUTE_READONLY 会让 DeleteFile 与 MoveFileEx(REPLACE_EXISTING) 都报
/// 拒绝访问（资源管理器覆盖前会先清掉它）；而 CopyFileExW 把源的只读属性原样带到副本上，
/// 所以只要复制过一次只读文件，目标就「永久」覆盖不了——粘滞失败的另一条根因。
/// Unix：unlink/rename 只看目录权限，文件自身的只读位无妨；macOS 还要清 uchg。
#[allow(clippy::permissions_set_readonly_false)]
fn make_writable(p: &Path) -> bool {
    let mut changed = false;
    #[cfg(target_os = "macos")]
    {
        changed |= clear_immutable(p);
    }
    let Ok(meta) = fs::symlink_metadata(p) else {
        return changed;
    };
    #[cfg(windows)]
    {
        let mut perm = meta.permissions();
        if perm.readonly() {
            perm.set_readonly(false);
            changed |= fs::set_permissions(p, perm).is_ok();
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = meta.permissions().mode();
        if mode & 0o200 == 0 {
            changed |= fs::set_permissions(p, fs::Permissions::from_mode(mode | 0o200)).is_ok();
        }
    }
    changed
}

/// 删除文件；被只读/锁定保护挡住就先去保护再删。不存在视为成功。
fn force_remove_file(p: &Path) -> std::io::Result<()> {
    match fs::remove_file(p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => {
            if make_writable(p) {
                fs::remove_file(p)
            } else {
                Err(e)
            }
        }
    }
}

/// 以 from 替换 to（同卷 rename，to 存在则覆盖）。目标只读/锁定导致拒绝访问时
/// 清保护再试一次；其余错误原样返回，旧目标原地保留。
fn rename_replace(from: &Path, to: &Path) -> std::io::Result<()> {
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied && make_writable(to) => {
            fs::rename(from, to)
        }
        Err(e) => Err(e),
    }
}

/// io 错误加一句人话：拒绝访问直说两大真实来源，比 os error 5 有用。
/// （实测主源：盘根目录/受保护目录普通权限不可写，与"占用"无关——笼统的占用
/// 提示曾让用户误判源文件被锁）
fn io_hint(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        format!("{e}（目标目录可能需要管理员权限——盘根目录/受保护目录；也可能为只读、已锁定或正被其他程序占用）")
    } else {
        e.to_string()
    }
}

/// 目标目录防歧义：裸盘符 "C:" 在 Win32 是盘相对路径（指向该盘当前目录，写入位置
/// 不可预测），统一补成根 "C:\"。其余路径原样返回。
fn normalize_dest(dest: &str) -> String {
    let t = dest.trim();
    let b = t.as_bytes();
    if b.len() == 2 && b[1] == b':' && b[0].is_ascii_alphabetic() {
        format!("{t}\\")
    } else {
        dest.to_string()
    }
}

/// 占用类 io 错误判定：Windows 共享冲突/锁冲突（os error 32/33）、Unix EBUSY。
#[cfg(windows)]
fn is_busy_io(e: &std::io::Error) -> bool {
    matches!(e.raw_os_error(), Some(32) | Some(33))
}

#[cfg(unix)]
fn is_busy_io(e: &std::io::Error) -> bool {
    e.raw_os_error() == Some(libc::EBUSY)
}

/// 占用类 io 错误统一产出 IN_USE 码（前端 isInUseError 命中后弹占用详情对话框，
/// fslock::probe_file_lock 列占用者），其余错误保持「{prefix}：{io_hint(e)}」原文案。
fn busy_or(prefix: String, e: std::io::Error) -> String {
    if is_busy_io(&e) {
        format!("{}|{}：{}", crate::ERR_IN_USE, prefix, io_hint(e))
    } else {
        format!("{}：{}", prefix, io_hint(e))
    }
}

/// 流式复制文件并回报进度。优先平台快速路径（reflink/系统复制引擎，
/// FastCopy 思路：避开用户态逐块搬运），不支持时回退 1MB 缓冲循环。
///
/// 事务化：数据先落同目录临时文件，全部成功后一次性 rename 覆盖目标。
/// 失败/取消只清理临时文件，已存在的目标保持原样——此前任一失败路径都会把
/// 旧目标删掉或截断（外部粘贴选「覆盖」后目标文件消失的根因）。
fn copy_file_progress(
    src: &Path,
    dst: &Path,
    cb: &mut dyn FnMut(CbEvent) -> bool,
) -> std::io::Result<()> {
    let name = src
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    if !cb(CbEvent::Start(&name)) {
        return Err(cancelled());
    }
    let tmp = fresh_tmp_sibling(dst);
    let mut fill = |tmp: &Path| -> std::io::Result<()> {
        match copy_file_fast(src, tmp, cb)? {
            true => Ok(()),
            false => {
                let total = src.metadata().map(|m| m.len()).unwrap_or(0);
                let mut r = fs::File::open(src)?;
                let mut w = fs::File::create(tmp)?;
                let mut buf = vec![0u8; 1024 * 1024];
                let mut done: u64 = 0;
                loop {
                    let n = r.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    w.write_all(&buf[..n])?;
                    done += n as u64;
                    if !cb(CbEvent::Bytes(done, total)) {
                        return Err(cancelled());
                    }
                }
                w.flush()?;
                Ok(())
            }
        }
    };
    if let Err(e) = fill(&tmp) {
        let _ = force_remove_file(&tmp); // 只清自己的半成品，目标原地保留
        return Err(e);
    }
    rename_replace(&tmp, dst).map_err(|e| {
        let _ = force_remove_file(&tmp);
        e
    })
}

fn remove_recursive(path: &Path) -> std::io::Result<()> {
    if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rdir-ops-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn plan(items: &[(&str, Resolution)]) -> HashMap<String, Resolution> {
        items
            .iter()
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect()
    }

    fn noop() -> impl FnMut(CbEvent) -> bool {
        |_| true
    }

    #[test]
    fn scan_merges_same_name_dir_and_reports_nested_file() {
        let base = tmp("scan-merge");
        let src = base.join("src/A");
        let dst = base.join("dst/A");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(src.join("x.txt"), "new").unwrap();
        fs::write(src.join("only_src.txt"), "s").unwrap();
        fs::write(dst.join("x.txt"), "old").unwrap();
        fs::write(dst.join("extra.txt"), "keep").unwrap();

        let conflicts = scan_conflicts(
            &[base.join("src/A").to_string_lossy().to_string()],
            &base.join("dst").to_string_lossy().to_string(),
        )
        .unwrap();
        // 目录本身不冲突；只报内部同名文件
        assert_eq!(conflicts.len(), 1, "应只报 1 条冲突: {conflicts:?}");
        // 用 PathBuf 比较：scan_conflicts 以 "/" 拼接，Windows 下与 join 的 "\\" 不同
        assert_eq!(
            std::path::PathBuf::from(&conflicts[0].dest),
            dst.join("x.txt")
        );
        assert_eq!(conflicts[0].dest_kind, "file");
        assert_eq!(conflicts[0].suggest, "x_1.txt");
    }

    #[test]
    fn scan_type_mismatch_is_conflict() {
        let base = tmp("scan-type");
        let src = base.join("src/a");
        let dst = base.join("dst/a");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(src.join("f.txt"), "x").unwrap();
        // 目标 a 是文件，源 a 是目录 → 类型不匹配冲突
        let dst2 = base.join("dst2");
        fs::create_dir_all(&dst2).unwrap();
        fs::write(dst2.join("a"), "iamfile").unwrap();
        let conflicts = scan_conflicts(
            &[base.join("src/a").to_string_lossy().to_string()],
            &dst2.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].src_kind, "dir");
        assert_eq!(conflicts[0].dest_kind, "file");
        assert_eq!(conflicts[0].suggest, "a_1");
    }

    #[test]
    fn suggest_name_underscore_increment_skips_taken() {
        let base = tmp("suggest");
        fs::write(base.join("name.txt"), "1").unwrap();
        fs::write(base.join("name_1.txt"), "2").unwrap();
        assert_eq!(suggest_name(&base.join("name.txt")), "name_2.txt");
        fs::write(base.join("dir"), "").unwrap();
        fs::write(base.join("dir_1"), "").unwrap();
        assert_eq!(suggest_name(&base.join("dir")), "dir_2");
        // 点开头文件无扩展名
        fs::write(base.join(".bashrc"), "").unwrap();
        assert_eq!(suggest_name(&base.join(".bashrc")), ".bashrc_1");
    }

    #[test]
    fn copy_plan_overwrite_replaces_file() {
        let base = tmp("copy-overwrite");
        let src = base.join("src.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new").unwrap();
        fs::write(dest.join("src.txt"), "old").unwrap();
        let d = dest.join("src.txt").to_string_lossy().to_string();
        let created = copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(&d, Resolution::Overwrite)]),
            &mut noop(),
        )
        .unwrap();
        assert_eq!(created, vec![d.clone()]);
        assert_eq!(fs::read_to_string(&d).unwrap(), "new");
    }

    /// 回归（外部剪贴板粘贴覆盖后文件消失的根因）：复制中途失败（源不可读）时，
    /// 已存在的目标必须原样保留——此前平台快速路径会先把旧目标删掉再试复制，
    /// 失败后旧文件就没了（覆盖语义变成数据丢失）。
    #[cfg(unix)]
    #[test]
    fn copy_failure_keeps_existing_target() {
        use std::os::unix::fs::PermissionsExt;
        let base = tmp("copy-fail-keep");
        let src = base.join("src.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new").unwrap();
        let target = dest.join("src.txt");
        fs::write(&target, "old").unwrap();
        fs::set_permissions(&src, fs::Permissions::from_mode(0o000)).unwrap();
        let d = target.to_string_lossy().to_string();
        let r = copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(&d, Resolution::Overwrite)]),
            &mut noop(),
        );
        fs::set_permissions(&src, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(r.is_err(), "源不可读时复制应失败");
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "old",
            "复制失败后旧目标必须原样保留"
        );
    }

    /// 回归：复制中途取消（进度回调返回 false）时，已存在的目标必须原样保留。
    #[test]
    fn copy_cancel_keeps_existing_target() {
        let base = tmp("copy-cancel-keep");
        let src = base.join("src.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new content").unwrap();
        let target = dest.join("src.txt");
        fs::write(&target, "old").unwrap();
        let d = target.to_string_lossy().to_string();
        let mut saw_bytes = false;
        let r = copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(&d, Resolution::Overwrite)]),
            &mut |ev| match ev {
                CbEvent::Bytes(..) if !saw_bytes => {
                    saw_bytes = true;
                    false // 首个字节进度帧即取消
                }
                _ => true,
            },
        );
        assert!(r.is_err(), "取消应以错误收场");
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "old",
            "取消后旧目标必须原样保留"
        );
    }

    // ---- 粘滞失败回归：一次覆盖失败后再复制同名文件必须能成功 ----

    fn leftover_tmps(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with(".rdir-tmp-"))
            .collect()
    }

    #[test]
    fn tmp_sibling_differs_per_call() {
        let dst = Path::new("/x/y/same-name.txt");
        let a = tmp_sibling(dst);
        let b = tmp_sibling(dst);
        assert_ne!(a, b, "同名目标每次应拿到不同的临时路径（残留不可再撞名）");
        assert_eq!(
            a.parent(),
            dst.parent(),
            "临时文件必须与目标同目录（同卷原子 rename）"
        );
        assert!(a
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(".rdir-tmp-"));
    }

    /// 目标被标成只读后再覆盖：Windows 下 MoveFileEx(REPLACE_EXISTING) 对只读目标报拒绝访问，
    /// 资源管理器会先清掉只读位；我们也必须这样，否则复制过一次只读文件后目标永远覆盖不了。
    #[test]
    fn copy_overwrite_readonly_target_succeeds() {
        let base = tmp("copy-ro-target");
        let src = base.join("src.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new").unwrap();
        let target = dest.join("src.txt");
        fs::write(&target, "old").unwrap();
        let mut perm = fs::metadata(&target).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&target, perm).unwrap();

        let d = target.to_string_lossy().to_string();
        copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(&d, Resolution::Overwrite)]),
            &mut noop(),
        )
        .unwrap_or_else(|e| panic!("只读目标应可被覆盖：{e}"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "new");
        assert!(leftover_tmps(&dest).is_empty(), "不应残留临时文件");
    }

    /// 源文件本身只读：平台快速路径会把只读属性带到副本上，第二次覆盖同名文件时
    /// 目标已是只读——这正是用户遇到的「复制一次失败后再复制还是失败」。
    #[test]
    fn copy_readonly_source_twice_overwrites_both_times() {
        let base = tmp("copy-ro-src-twice");
        let src = base.join("ro.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "v1").unwrap();
        let mut perm = fs::metadata(&src).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&src, perm).unwrap();

        let target = dest.join("ro.txt");
        let d = target.to_string_lossy().to_string();
        let run = || {
            copy_entries_plan(
                &[src.to_string_lossy().to_string()],
                &dest.to_string_lossy().to_string(),
                &plan(&[(&d, Resolution::Overwrite)]),
                &mut noop(),
            )
        };
        run().unwrap_or_else(|e| panic!("首次复制只读源应成功：{e}"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "v1");
        run().unwrap_or_else(|e| panic!("第二次覆盖（目标已继承只读）应成功：{e}"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "v1");
        assert!(leftover_tmps(&dest).is_empty(), "不应残留临时文件");

        let mut perm = fs::metadata(&src).unwrap().permissions();
        perm.set_readonly(false);
        let _ = fs::set_permissions(&src, perm);
    }

    /// 一次失败（源不可读）之后修好源再复制：必须成功，且失败那次不能留下临时文件。
    #[cfg(unix)]
    #[test]
    fn copy_retry_after_failure_succeeds_without_leftover() {
        use std::os::unix::fs::PermissionsExt;
        let base = tmp("copy-retry");
        let src = base.join("src.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new").unwrap();
        let target = dest.join("src.txt");
        fs::write(&target, "old").unwrap();
        let d = target.to_string_lossy().to_string();
        let run = || {
            copy_entries_plan(
                &[src.to_string_lossy().to_string()],
                &dest.to_string_lossy().to_string(),
                &plan(&[(&d, Resolution::Overwrite)]),
                &mut noop(),
            )
        };

        fs::set_permissions(&src, fs::Permissions::from_mode(0o000)).unwrap();
        assert!(run().is_err(), "源不可读时应失败");
        assert!(
            leftover_tmps(&dest).is_empty(),
            "失败后不应残留临时文件：{:?}",
            leftover_tmps(&dest)
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "old");

        fs::set_permissions(&src, fs::Permissions::from_mode(0o644)).unwrap();
        run().unwrap_or_else(|e| panic!("修复源后重试应成功：{e}"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "new");
        assert!(leftover_tmps(&dest).is_empty());
    }

    #[test]
    fn force_remove_file_clears_readonly_and_tolerates_missing() {
        let base = tmp("force-remove");
        let f = base.join("ro.txt");
        fs::write(&f, "x").unwrap();
        let mut perm = fs::metadata(&f).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&f, perm).unwrap();
        force_remove_file(&f).unwrap_or_else(|e| panic!("只读文件应可强制删除：{e}"));
        assert!(!f.exists());
        force_remove_file(&f).expect("不存在视为成功");
    }

    #[test]
    fn io_hint_explains_permission_denied() {
        let e = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "拒绝访问");
        let s = io_hint(e);
        assert!(s.contains("拒绝访问") && s.contains("只读"), "{s}");
        let other = std::io::Error::new(std::io::ErrorKind::NotFound, "nope");
        assert_eq!(io_hint(other), "nope");
    }

    #[test]
    fn copy_plan_rename_keeps_original() {
        let base = tmp("copy-rename");
        let src = base.join("a.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new").unwrap();
        fs::write(dest.join("a.txt"), "old").unwrap();
        let conflict = dest.join("a.txt").to_string_lossy().to_string();
        let renamed = dest.join("a_1.txt").to_string_lossy().to_string();
        let created = copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(
                &conflict,
                Resolution::Rename {
                    name: "a_1.txt".into(),
                },
            )]),
            &mut noop(),
        )
        .unwrap();
        assert_eq!(created, vec![renamed.clone()]);
        assert_eq!(fs::read_to_string(dest.join("a.txt")).unwrap(), "old");
        assert_eq!(fs::read_to_string(&renamed).unwrap(), "new");
    }

    #[test]
    fn copy_plan_skip_leaves_dest_untouched() {
        let base = tmp("copy-skip");
        let src = base.join("a.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "new").unwrap();
        fs::write(dest.join("a.txt"), "old").unwrap();
        let d = dest.join("a.txt").to_string_lossy().to_string();
        let created = copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(&d, Resolution::Skip)]),
            &mut noop(),
        )
        .unwrap();
        assert!(created.is_empty(), "跳过不应产生创建记录");
        assert_eq!(fs::read_to_string(&d).unwrap(), "old");
    }

    #[test]
    fn dir_merge_preserves_extra_and_updates_same_name() {
        let base = tmp("dir-merge");
        let src = base.join("src/A");
        let dst = base.join("dst/A");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(src.join("x.txt"), "new").unwrap();
        fs::write(src.join("only_src.txt"), "s").unwrap();
        fs::write(dst.join("x.txt"), "old").unwrap();
        fs::write(dst.join("extra.txt"), "keep").unwrap();
        let conflict = dst.join("x.txt").to_string_lossy().to_string();
        copy_entries_plan(
            &[base.join("src/A").to_string_lossy().to_string()],
            &base.join("dst").to_string_lossy().to_string(),
            &plan(&[(&conflict, Resolution::Overwrite)]),
            &mut noop(),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(dst.join("x.txt")).unwrap(), "new");
        assert_eq!(fs::read_to_string(dst.join("extra.txt")).unwrap(), "keep");
        assert_eq!(fs::read_to_string(dst.join("only_src.txt")).unwrap(), "s");
    }

    #[test]
    fn file_overwrites_existing_dir_of_same_name() {
        let base = tmp("file-vs-dir");
        let src = base.join("a");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "iamfile").unwrap();
        fs::create_dir_all(dest.join("a")).unwrap();
        fs::write(dest.join("a/inside.txt"), "x").unwrap();
        let d = dest.join("a").to_string_lossy().to_string();
        copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(&d, Resolution::Overwrite)]),
            &mut noop(),
        )
        .unwrap();
        assert!(dest.join("a").is_file(), "同名目录应被文件覆盖");
        assert_eq!(fs::read_to_string(dest.join("a")).unwrap(), "iamfile");
    }

    #[test]
    fn move_plan_renames_and_removes_source() {
        let base = tmp("move-rename");
        let src = base.join("a.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "data").unwrap();
        fs::write(dest.join("a.txt"), "old").unwrap();
        let conflict = dest.join("a.txt").to_string_lossy().to_string();
        let renamed = dest.join("a_1.txt").to_string_lossy().to_string();
        let moved = move_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(
                &conflict,
                Resolution::Rename {
                    name: "a_1.txt".into(),
                },
            )]),
            &mut noop(),
        )
        .unwrap();
        assert_eq!(moved.len(), 1);
        assert_eq!(moved[0].1, renamed);
        assert!(!src.exists(), "移动后源应消失");
        assert_eq!(fs::read_to_string(dest.join("a.txt")).unwrap(), "old");
        assert_eq!(fs::read_to_string(&renamed).unwrap(), "data");
    }

    #[test]
    fn rename_to_taken_name_errors() {
        let base = tmp("rename-taken");
        let src = base.join("a.txt");
        let dest = base.join("dst");
        fs::create_dir_all(&dest).unwrap();
        fs::write(&src, "x").unwrap();
        fs::write(dest.join("a.txt"), "old").unwrap();
        fs::write(dest.join("taken.txt"), "t").unwrap();
        let conflict = dest.join("a.txt").to_string_lossy().to_string();
        let r = copy_entries_plan(
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
            &plan(&[(
                &conflict,
                Resolution::Rename {
                    name: "taken.txt".into(),
                },
            )]),
            &mut noop(),
        );
        assert!(r.is_err(), "改名撞已有文件应报错");
    }

    // ---- 单条目的新建 / 重命名 / 永久删除（此前完全无覆盖） ----

    #[test]
    fn create_dir_and_file_then_rename() {
        let base = tmp("create-rename");
        let p = base.to_string_lossy().to_string();

        let dir = create_dir(&p, "新文件夹").unwrap();
        assert!(Path::new(&dir).is_dir());
        assert_eq!(Path::new(&dir).file_name().unwrap(), "新文件夹");

        let file = create_file(&p, "空.txt").unwrap();
        assert!(Path::new(&file).is_file());
        assert_eq!(fs::metadata(&file).unwrap().len(), 0);

        let renamed = rename_entry(&file, "改名后.txt").unwrap();
        assert!(Path::new(&renamed).is_file());
        assert!(!Path::new(&file).exists(), "旧路径应已不存在");
    }

    #[test]
    fn rename_rejects_empty_and_taken_name() {
        let base = tmp("rename-err");
        let a = base.join("a.txt");
        fs::write(&a, "x").unwrap();
        fs::write(base.join("b.txt"), "y").unwrap();
        let a = a.to_string_lossy().to_string();

        assert!(rename_entry(&a, "").is_err(), "空名应报错");
        assert!(rename_entry(&a, "b.txt").is_err(), "撞已有文件应报错");
        assert!(Path::new(&a).exists(), "失败时不应动原文件");
    }

    /// 新建撞名产出 EXISTS 码（i18n 错误码契约；前端自动顺延编号重试的依据）
    #[test]
    fn create_taken_name_emits_exists_code() {
        let base = tmp("create-exists");
        let p = base.to_string_lossy().to_string();
        fs::create_dir_all(base.join("已占用")).unwrap();
        fs::write(base.join("已占用.txt"), "x").unwrap();

        let dir_err = create_dir(&p, "已占用").unwrap_err();
        assert!(
            dir_err.starts_with("EXISTS|"),
            "目录撞名应产出 EXISTS 码：{dir_err}"
        );

        let file_err = create_file(&p, "已占用.txt").unwrap_err();
        assert!(
            file_err.starts_with("EXISTS|"),
            "文件撞名应产出 EXISTS 码：{file_err}"
        );

        // 非撞名错误不带 EXISTS 码（如非法名）
        let bad = create_dir(&p, "a/b").unwrap_err();
        assert!(!bad.starts_with("EXISTS|"), "非法名不是撞名：{bad}");
    }

    /// IPC 边界兜底：绝对路径会被 Path::join 当成替换，`..` 会跳出目标目录
    #[test]
    fn name_cannot_escape_parent() {
        let base = tmp("escape");
        let p = base.to_string_lossy().to_string();

        for bad in ["..", ".", "../evil", "/tmp/evil", "a/b"] {
            assert!(create_dir(&p, bad).is_err(), "create_dir 应拒绝 {bad}");
            assert!(create_file(&p, bad).is_err(), "create_file 应拒绝 {bad}");
        }
        let victim = base.join("victim.txt");
        fs::write(&victim, "x").unwrap();
        let victim = victim.to_string_lossy().to_string();
        assert!(rename_entry(&victim, "../escaped.txt").is_err());
        assert!(rename_entry(&victim, "/tmp/escaped.txt").is_err());
        assert!(Path::new(&victim).exists(), "被拒后原文件应还在");
        assert!(!base.parent().unwrap().join("escaped.txt").exists());
    }

    #[test]
    fn permanent_delete_removes_dir_recursively() {
        let base = tmp("perm-del");
        let victim = base.join("victim");
        fs::create_dir_all(victim.join("nested")).unwrap();
        fs::write(victim.join("nested/x.txt"), "x").unwrap();

        permanent_delete_entries(&[victim.to_string_lossy().to_string()]).unwrap();
        assert!(!victim.exists(), "目录及其内容应被递归删除");
        assert!(base.exists(), "父目录不应受影响");
    }

    #[test]
    fn permanent_delete_missing_path_errors_without_panic() {
        let base = tmp("perm-del-missing");
        let ghost = base.join("nope").to_string_lossy().to_string();
        assert!(permanent_delete_entries(&[ghost]).is_err());
    }

    #[test]
    fn trash_error_readonly_volume_maps_to_actionable_hint() {
        // NSFileManager.trashItemAtURL 在只读卷（外置克隆系统盘的 sealed 系统卷）上的
        // 两种真实形态：英文 errno 文案 / 中文本地化 NSError
        let en = r#"While deleting '"/Volumes/Sys/a.txt"', `trashItemAtURL` failed: Error Domain=NSCocoaErrorDomain Code=6402 ""a.txt" couldn't be moved to the Trash because the volume is Read-only.""#;
        let zh = "While deleting '/Volumes/Sys/a.txt', `trashItemAtURL` failed: 只读文件系统 (os error 30)";
        for raw in [en, zh] {
            let mapped = map_trash_error(raw.to_string());
            assert!(mapped.contains("只读"), "应提示只读卷: {mapped}");
            assert!(mapped.contains("永久删除"), "应给出永久删除出口: {mapped}");
            assert!(mapped.contains(raw), "详情应保留原始报错: {mapped}");
        }
    }

    #[test]
    fn trash_error_other_branches_unchanged() {
        assert!(map_trash_error("xxx 拒绝访问 xxx".into()).contains("权限不足"));
        assert!(map_trash_error("file is being used by another process".into()).contains("占用"));
        assert!(map_trash_error("Some operations were aborted".into()).contains("暂不可用"));
        assert_eq!(
            map_trash_error("weird failure".into()),
            "删除失败：weird failure"
        );
    }

    // ---- 进度事件协议（Start/Bytes/EntryDone）与取消 ----

    /// 统计进度事件：Start 次数、EntryDone 次数、最大 (done,total)
    #[derive(Debug, Default)]
    struct Events {
        starts: usize,
        entry_dones: usize,
        max_done: u64,
        max_total: u64,
        last_name: String,
    }

    fn track(ev: &mut Events, e: CbEvent) -> bool {
        match e {
            CbEvent::Start(name) => {
                ev.starts += 1;
                ev.last_name = name.to_string();
            }
            CbEvent::Bytes(done, total) => {
                ev.max_done = ev.max_done.max(done);
                ev.max_total = ev.max_total.max(total);
            }
            CbEvent::EntryDone => ev.entry_dones += 1,
        }
        true
    }

    #[test]
    fn copy_reports_start_bytes_entrydone() {
        let base = tmp("events");
        let dir = base.join("d");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.bin"), vec![0u8; 100]).unwrap();
        fs::write(dir.join("b.bin"), b"small").unwrap();
        fs::write(base.join("top.bin"), vec![0u8; 10]).unwrap();
        fs::create_dir_all(base.join("out")).unwrap();

        let mut ev = Events::default();
        copy_entries(
            &[
                dir.to_string_lossy().to_string(),
                base.join("top.bin").to_string_lossy().to_string(),
            ],
            &base.join("out").to_string_lossy().to_string(),
            &mut |e| track(&mut ev, e),
        )
        .unwrap();
        // 目录内 2 个文件 + 顶层 1 个文件 = 3 次 Start
        assert_eq!(ev.starts, 3, "每个文件一次 Start: {ev:?}");
        // 顶层条目 2 个 = 2 次 EntryDone（目录整体算一条）
        assert_eq!(ev.entry_dones, 2, "每个顶层条目一次 EntryDone: {ev:?}");
        assert_eq!(ev.max_done, 100);
        assert!(ev.max_total >= 100);
    }

    #[test]
    fn copy_cancel_aborts_with_error() {
        let base = tmp("cancel-cb");
        fs::write(base.join("f.txt"), b"data").unwrap();
        fs::create_dir_all(base.join("out")).unwrap();
        let r = copy_entries(
            &[base.join("f.txt").to_string_lossy().to_string()],
            &base.join("out").to_string_lossy().to_string(),
            &mut |_| false,
        );
        assert!(r.is_err(), "回调返回 false 应中止");
        // 空文件也能走完 Start → EntryDone 协议（0 字节不产生 Bytes）
        fs::write(base.join("empty.txt"), b"").unwrap();
        let mut ev = Events::default();
        copy_entries(
            &[base.join("empty.txt").to_string_lossy().to_string()],
            &base.join("out").to_string_lossy().to_string(),
            &mut |e| track(&mut ev, e),
        )
        .unwrap();
        assert_eq!(ev.starts, 1);
        assert_eq!(ev.entry_dones, 1);
    }

    // ---- v0.28.0 目录复制语义：顶层同名目录重复检测 ----

    #[test]
    fn scan_dir_duplicates_reports_only_top_level_dir_clashes() {
        let base = tmp("dup-dirs");
        let dest = base.join("dest");
        fs::create_dir_all(dest.join("A")).unwrap();
        fs::create_dir_all(dest.join("B")).unwrap();
        fs::write(dest.join("f.txt"), "x").unwrap();
        // 源：A 同名目录、B 同名目录、C 新目录、f.txt 同名文件
        fs::create_dir_all(base.join("s/A")).unwrap();
        fs::create_dir_all(base.join("s/B")).unwrap();
        fs::create_dir_all(base.join("s/C")).unwrap();
        fs::write(base.join("s/f.txt"), "y").unwrap();
        fs::write(base.join("s/A/inner.txt"), "i").unwrap();

        let dups = scan_dir_duplicates(
            &[
                base.join("s/A").to_string_lossy().to_string(),
                base.join("s/B").to_string_lossy().to_string(),
                base.join("s/C").to_string_lossy().to_string(),
                base.join("s/f.txt").to_string_lossy().to_string(),
            ],
            &dest.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(dups.len(), 2, "只报 A/B 两个顶层目录重复: {dups:?}");
        let names: Vec<&str> = dups
            .iter()
            .map(|d| d.src.rsplit(['/', '\\']).next().unwrap())
            .collect();
        assert!(names.contains(&"A") && names.contains(&"B"));
        // 建议名 = "name (2)" 且不冲突
        for d in &dups {
            assert!(
                d.suggest.ends_with(" (2)"),
                "建议名应为 name (2): {}",
                d.suggest
            );
            assert!(!dest.join(&d.suggest).exists());
        }
    }

    #[test]
    fn scan_dir_duplicates_suggest_increments_past_taken() {
        let base = tmp("dup-suggest");
        let dest = base.join("dest");
        fs::create_dir_all(dest.join("A")).unwrap();
        fs::create_dir_all(dest.join("A (2)")).unwrap();
        fs::create_dir_all(base.join("s/A")).unwrap();

        let dups = scan_dir_duplicates(
            &[base.join("s/A").to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(dups.len(), 1);
        assert_eq!(
            dups[0].suggest, "A (3)",
            "被占用时顺延: {}",
            dups[0].suggest
        );
    }

    #[test]
    fn scan_dir_duplicates_ignores_files_and_same_path() {
        let base = tmp("dup-skip");
        let dest = base.join("dest");
        fs::create_dir_all(&dest).unwrap();
        fs::write(dest.join("same.txt"), "x").unwrap();
        fs::write(base.join("same.txt"), "y").unwrap();

        let dups = scan_dir_duplicates(
            &[base.join("same.txt").to_string_lossy().to_string()],
            &dest.to_string_lossy().to_string(),
        )
        .unwrap();
        assert!(dups.is_empty(), "同名文件不是目录重复: {dups:?}");
    }
}

#[cfg(test)]
mod dest_norm_tests {
    use super::*;

    #[test]
    fn normalize_drive_relative_dest() {
        assert_eq!(normalize_dest("C:"), "C:\\");
        assert_eq!(normalize_dest("d:"), "d:\\");
        assert_eq!(normalize_dest("C:\\"), "C:\\");
        assert_eq!(normalize_dest("C:\\Users"), "C:\\Users");
        assert_eq!(normalize_dest("/mock/home"), "/mock/home");
        assert_eq!(normalize_dest(""), "");
    }

    #[test]
    fn permission_denied_hint_mentions_target_dir() {
        // 按 ErrorKind 构造而非 raw_os_error(5)：Linux 的 5 是 EIO（Input/output
        // error）而非拒绝访问，平台无关地锁定 PermissionDenied 语义
        let e = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let msg = io_hint(e);
        assert!(msg.contains("目标目录可能需要管理员权限"), "got: {msg}");
        assert!(msg.contains("只读、已锁定"), "got: {msg}");
    }
}

// MARKER_TEST_XYZ
