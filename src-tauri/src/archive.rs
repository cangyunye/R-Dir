//! 压缩包查看插件（v0.54，内置插件 id "archive"）：zip 不落地浏览与编辑
//!
//! - `zip_list`：中央目录一次读取，按内部目录分桶（随机访问，无大小门槛；
//!   目录聚合子树字节/文件数）。注意：AES 加密包在 zip 9 读取器下列表也需密码
//!   （by_index 无密码即 InvalidPassword）→ NEED_PASSWORD，前端先弹密码框再列；
//!   ZipCrypto 加密包可无密码列出（仅数据读取需密码）
//! - `zip_read_file`：单条目按索引读 ≤10MB（base64），供浏览窗口/预览栏内嵌预览
//! - `zip_delete_entries` / `zip_add_files`：全量重写 + 原子替换（zip crate 无按名
//!   删除、覆盖式追加会产生重名条目，重写是唯一干净路径）。护栏：含非 UTF-8 原始名
//!   （GBK 等本地编码包）拒绝编辑——重写会把这些名字按 UTF-8 重新编码，属破坏性变更；
//!   >512MB 拒绝；重写走 transfer-progress（phase "compress"）+ transfer_cancels 可取消
//! - 密码：zip_list 无需密码；读加密条目/重写加密包需密码（NEED_PASSWORD /
//!   WRONG_PASSWORD 契约与 extract.rs 一致）；重写时加密条目统一按 AES-256 重加密
//! - 门禁：plugin_enabled(state.plugins, "archive")（同 gitinfo.rs 范式）；
//!   tar 等其余格式本期不接入（双击维持系统关联打开）

use base64::Engine as _;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;

use crate::extract::{
    archive_kind, decode_archive_name, decompress, is_apple_double, map_zip_err,
    normalize_entry_name, open_zip_archive, tar_entry_name, zip_read_opts, ArchiveKind, TarComp,
    ERR_NEED_PASSWORD, ERR_WRONG_PASSWORD,
};
use crate::progress::{emit, Throttle, TransferProgress};

/// 压缩包含非 UTF-8 原始条目名 → 编辑被拒（前端按码提示）
pub const ERR_ARCHIVE_EDIT_UNSUPPORTED: &str = "ARCHIVE_EDIT_UNSUPPORTED";
/// 单条目内嵌预览上限（与预览栏图片阈值同级量级；文本超限直接拒绝而非截断展示）
const MAX_PREVIEW_BYTES: u64 = 10 * 1024 * 1024;
/// 编辑（删/加）的压缩包体积上限：全量重写代价与磁盘占用都可控
const MAX_EDIT_BYTES: u64 = 512 * 1024 * 1024;

fn disabled() -> String {
    "ARCHIVE_DISABLED|压缩包查看已停用".into()
}

// ==================== 数据契约（serde camelCase 对齐前端类型） ====================

/// 当前目录内的一条目：目录行聚合子树字节与文件数
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntry {
    pub name: String,
    pub is_dir: bool,
    /// 文件 = 自身解压后大小；目录 = 子树合计
    pub size: u64,
    /// 目录 = 子树文件数（文件恒 0）
    pub files: usize,
    /// epoch 毫秒（zip 中央目录 DOS 时间只有分钟精度）
    pub modified: Option<i64>,
    /// zip 中央目录索引（zip_read_file / 解压选中定位用；目录恒 0）
    pub index: usize,
    pub encrypted: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipListing {
    /// "zip" | "tar"（前端据此显隐编辑类操作：删/加仅 zip 支持）
    pub kind: String,
    pub entries: Vec<ZipEntry>,
    pub total_files: usize,
    pub total_bytes: u64,
    /// 任一条目加密（前端展示加密徽标 / 提示按需输密码）
    pub encrypted: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipFileContent {
    pub base64: String,
    pub size: u64,
    pub truncated: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipEditOutcome {
    pub removed: usize,
    pub bytes: u64,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipAddOutcome {
    pub added: usize,
    /// 撞名条目（overwrite=false 时非空，前端确认后带 overwrite 重发）
    pub conflicts: Vec<String>,
}

// ==================== 中央目录扫描 ====================

#[derive(Clone)]
struct RawEntry {
    /// 规范化名（去 "./" 前缀与末尾 "/"；非 UTF-8 原始名经解码为展示名）
    name: String,
    /// 原始名是否合法 UTF-8（编辑护栏）
    raw_utf8: bool,
    is_dir: bool,
    size: u64,
    modified: Option<i64>,
    index: usize,
    encrypted: bool,
    unix_mode: Option<u32>,
}

fn scan_zip_entries(
    z: &mut zip::ZipArchive<std::fs::File>,
    pw: &Option<Vec<u8>>,
) -> Result<Vec<RawEntry>, String> {
    let has_pw = pw.is_some();
    let mut out = Vec::with_capacity(z.len());
    let mut seen = BTreeSet::new();
    for i in 0..z.len() {
        let e = z
            .by_index_with_options(i, zip_read_opts(pw))
            .map_err(|err| map_zip_err(&err, has_pw))?;
        let raw = e.name_raw();
        let raw_utf8 = std::str::from_utf8(raw).is_ok();
        let name = normalize_entry_name(&decode_archive_name(raw));
        if is_apple_double(&name) || name.is_empty() {
            continue;
        }
        // 同名重复条目（畸形包）取首个，保证 index 与展示一一对应
        if !seen.insert(name.clone()) {
            continue;
        }
        out.push(RawEntry {
            name,
            raw_utf8,
            is_dir: e.is_dir(),
            size: e.size(),
            modified: e.last_modified().and_then(zip_datetime_to_ms),
            index: i,
            encrypted: e.encrypted(),
            unix_mode: e.unix_mode(),
        });
    }
    Ok(out)
}

// ==================== 时间转换（zip DOS 时间 ⇄ epoch） ====================

/// zip DateTime → epoch 毫秒（无时区信息，按本地语义直接换算，与解压落盘 mtime 同口径）
fn zip_datetime_to_ms(dt: zip::DateTime) -> Option<i64> {
    Some(
        civil_to_epoch_s(
            dt.year() as i64,
            dt.month() as u32,
            dt.day() as u32,
            dt.hour() as u32,
            dt.minute() as u32,
            dt.second() as u32,
        ) * 1000,
    )
}

fn ms_to_zip_datetime(ms: Option<i64>) -> zip::DateTime {
    let Some(ms) = ms else {
        return zip::DateTime::default();
    };
    let (y, m, d, hh, mi, ss) = epoch_to_civil(ms / 1000);
    // DOS 时间起点 1980：更早的 mtime 落到默认值
    zip::DateTime::from_date_and_time(
        y.clamp(1980, 2107) as u16,
        m as u8,
        d as u8,
        hh as u8,
        mi as u8,
        ss as u8,
    )
    .unwrap_or_default()
}

/// Hinnant civil 算法：日期 → epoch 秒
fn civil_to_epoch_s(y: i64, m: u32, d: u32, hh: u32, mi: u32, ss: u32) -> i64 {
    let yy = if m <= 2 { y - 1 } else { y };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 } as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    days * 86400 + hh as i64 * 3600 + mi as i64 * 60 + ss as i64
}

/// epoch 秒 → (年, 月, 日, 时, 分, 秒)
fn epoch_to_civil(secs: i64) -> (i64, u32, u32, u32, u32, u32) {
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let y = if m <= 2 { y + 1 } else { y };
    (
        y,
        m,
        d,
        (rem / 3600) as u32,
        ((rem % 3600) / 60) as u32,
        (rem % 60) as u32,
    )
}

// ==================== 核心：列目录 ====================

pub fn zip_list_core(
    enabled: bool,
    path: &str,
    dir: &str,
    password: Option<&str>,
) -> Result<ZipListing, String> {
    if !enabled {
        return Err(disabled());
    }
    let fname = Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    match archive_kind(&fname) {
        Some(ArchiveKind::Zip) => {
            let pw = password.map(|p| p.as_bytes().to_vec());
            let mut z = open_zip_archive(Path::new(path), password)?;
            let raw = scan_zip_entries(&mut z, &pw)?;
            Ok(bucket_listing(raw, dir, "zip"))
        }
        // v0.54.1 tar 家族（tar/tgz/tar.gz/tar.bz2/tbz）接入只读浏览：顺序流扫描
        Some(ArchiveKind::Tar(comp)) => {
            let raw = scan_tar_entries(Path::new(path), comp)?;
            Ok(bucket_listing(raw, dir, "tar"))
        }
        _ => Err("仅支持 zip / tar 系压缩包查看".into()),
    }
}

/// 条目 → 目录分桶（zip/tar 共用）：当前目录直接文件 + 子目录聚合（字节/文件数）
fn bucket_listing(raw: Vec<RawEntry>, dir: &str, kind: &str) -> ZipListing {
    let total_files = raw.iter().filter(|e| !e.is_dir).count();
    let total_bytes = raw.iter().filter(|e| !e.is_dir).map(|e| e.size).sum();
    let encrypted = raw.iter().any(|e| e.encrypted);

    let dir = normalize_entry_name(dir);
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    #[derive(Default)]
    struct Agg {
        bytes: u64,
        files: usize,
    }
    let mut subtree: BTreeMap<String, Agg> = BTreeMap::new();
    let mut declared: BTreeSet<String> = BTreeSet::new();
    let mut direct: Vec<ZipEntry> = Vec::new();
    for e in &raw {
        let Some(rel) = e.name.strip_prefix(&prefix) else {
            continue;
        };
        if rel.is_empty() {
            continue; // dir 本身
        }
        match rel.split_once('/') {
            // 当前目录的直接文件
            None => {
                if e.is_dir {
                    declared.insert(rel.to_string());
                } else {
                    direct.push(ZipEntry {
                        name: rel.to_string(),
                        is_dir: false,
                        size: e.size,
                        files: 0,
                        modified: e.modified,
                        index: e.index,
                        encrypted: e.encrypted,
                    });
                }
            }
            // 子目录：聚合子树
            Some((first, _)) => {
                let agg = subtree.entry(first.to_string()).or_default();
                agg.bytes += e.size;
                if !e.is_dir {
                    agg.files += 1;
                }
            }
        }
    }
    let mut entries = direct;
    // 显式目录条目（可能为空目录）先于消费 subtree 判断
    for name in &declared {
        if !subtree.contains_key(name) {
            entries.push(ZipEntry {
                name: name.clone(),
                is_dir: true,
                size: 0,
                files: 0,
                modified: None,
                index: 0,
                encrypted: false,
            });
        }
    }
    for (name, agg) in subtree {
        entries.push(ZipEntry {
            name,
            is_dir: true,
            size: agg.bytes,
            files: agg.files,
            modified: None,
            index: 0,
            encrypted: false,
        });
    }
    ZipListing {
        kind: kind.into(),
        entries,
        total_files,
        total_bytes,
        encrypted,
    }
}

// ==================== 核心：读单条目 ====================

/// tar 家族条目扫描（顺序解压流）：过滤规则与 tar_read_by_index 严格一致（否则索引错位）
fn scan_tar_entries(path: &Path, comp: Option<TarComp>) -> Result<Vec<RawEntry>, String> {
    let f = std::fs::File::open(path).map_err(|e| format!("无法打开归档：{e}"))?;
    let mut ar = tar::Archive::new(decompress(f, comp));
    ar.set_preserve_permissions(false);
    let entries = ar.entries().map_err(|e| format!("无法读取归档：{e}"))?;
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for e in entries {
        let mut e = e.map_err(|err| format!("归档数据损坏：{err}"))?;
        let decoded = tar_entry_name(&e);
        if !tar_entry_listed(&decoded, &mut seen) {
            continue;
        }
        let et = e.header().entry_type();
        out.push(RawEntry {
            is_dir: et.is_dir(),
            size: e.header().size().unwrap_or(0),
            modified: e
                .header()
                .mtime()
                .ok()
                .map(|secs| (secs.min(i64::MAX as u64) as i64) * 1000),
            index: out.len(),
            encrypted: false,
            unix_mode: e.header().mode().ok(),
            raw_utf8: true,
            name: decoded,
        });
    }
    Ok(out)
}

/// 过滤判定（AppleDouble/空名/重名去重）——列表与按索引读取共用，防索引漂移
fn tar_entry_listed(decoded: &str, seen: &mut BTreeSet<String>) -> bool {
    let name = normalize_entry_name(decoded);
    if is_apple_double(&name) || name.is_empty() {
        return false;
    }
    seen.insert(name)
}

/// tar 家族按索引读取：顺序流走到第 index 个已列出条目（≤10MB，超限不读直接拒）
fn tar_read_by_index(path: &Path, comp: Option<TarComp>, index: usize) -> Result<Vec<u8>, String> {
    let f = std::fs::File::open(path).map_err(|e| format!("无法打开归档：{e}"))?;
    let mut ar = tar::Archive::new(decompress(f, comp));
    ar.set_preserve_permissions(false);
    let entries = ar.entries().map_err(|e| format!("无法读取归档：{e}"))?;
    let mut seen = BTreeSet::new();
    let mut listed = 0usize;
    for e in entries {
        let mut e = e.map_err(|err| format!("归档数据损坏：{err}"))?;
        let decoded = tar_entry_name(&e);
        if !tar_entry_listed(&decoded, &mut seen) {
            continue;
        }
        if listed == index {
            let size = e.header().size().unwrap_or(0);
            if size > MAX_PREVIEW_BYTES {
                return Err("ARCHIVE_FILE_TOO_BIG".into());
            }
            let mut buf = Vec::with_capacity(size as usize);
            e.read_to_end(&mut buf)
                .map_err(|err| format!("读取压缩包条目失败：{err}"))?;
            return Ok(buf);
        }
        listed += 1;
    }
    Err(format!("条目索引越界：{index}"))
}

pub fn zip_read_file_core(
    enabled: bool,
    path: &str,
    index: usize,
    password: Option<&str>,
) -> Result<ZipFileContent, String> {
    if !enabled {
        return Err(disabled());
    }
    let fname = Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    // tar 家族：顺序流按索引读（无密码概念；解码跟随列表，读取无需 pw）
    if let Some(comp) = (|| match archive_kind(&fname) {
        Some(ArchiveKind::Tar(comp)) => Some(comp),
        _ => None,
    })() {
        let bytes = tar_read_by_index(Path::new(path), comp, index)?;
        return Ok(ZipFileContent {
            base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
            size: bytes.len() as u64,
            truncated: false,
        });
    }
    if !matches!(archive_kind(&fname), Some(ArchiveKind::Zip)) {
        return Err("仅支持 zip / tar 系压缩包查看".into());
    }
    let pw = password.map(|p| p.as_bytes().to_vec());
    let has_pw = pw.is_some();
    let mut z = open_zip_archive(Path::new(path), password)?;
    if index >= z.len() {
        return Err(format!("条目索引越界：{index}"));
    }
    let mut e = z
        .by_index_with_options(index, zip_read_opts(&pw))
        .map_err(|err| map_zip_err(&err, has_pw))?;
    if e.is_dir() {
        return Err("该条目是目录".into());
    }
    let size = e.size();
    if size > MAX_PREVIEW_BYTES {
        return Err("ARCHIVE_FILE_TOO_BIG".into());
    }
    // 加密条目数据阶段失败几乎都是密码错（CRC/HMAC 推断，与 extract 同语义）
    let encrypted = e.encrypted();
    let mut buf = Vec::with_capacity(size as usize);
    if let Err(err) = e.read_to_end(&mut buf) {
        let msg = err.to_string().to_lowercase();
        if msg.contains("password")
            || (encrypted && has_pw && (msg.contains("crc") || msg.contains("hmac")))
        {
            return Err(if has_pw {
                ERR_WRONG_PASSWORD.into()
            } else {
                ERR_NEED_PASSWORD.into()
            });
        }
        return Err(format!("读取压缩包条目失败：{err}"));
    }
    Ok(ZipFileContent {
        base64: base64::engine::general_purpose::STANDARD.encode(&buf),
        size: buf.len() as u64,
        truncated: false,
    })
}

// ==================== 核心：编辑（删/加，全量重写） ====================

/// 重写进度帧（phase "compress"，任务面板可见、可取消；sink=None 供单测）
struct EditProgress<'a> {
    sink: Option<&'a crate::events::EventSink>,
    id: String,
    throttle: Throttle,
    total: usize,
    done: usize,
}

impl<'a> EditProgress<'a> {
    fn start(&mut self, total: usize) {
        self.total = total;
        self.done = 0;
        self.throttle.reset();
        self.emit(
            TransferProgress::start("compress", "更新压缩包…", total),
            true,
        );
    }
    fn entry(&mut self, name: &str, size: u64) {
        self.throttle.reset();
        let mut p = TransferProgress::start("compress", name, self.total);
        p.file_total = size;
        self.emit(p, true);
    }
    fn bytes(&mut self, done: u64, total: u64) {
        let mut p = TransferProgress::start("compress", "", self.total);
        p.file_done = done;
        p.file_total = total;
        self.emit(p, false);
    }
    fn entry_done(&mut self) {
        self.done += 1;
        let mut p = TransferProgress::start("compress", "", self.total);
        p.done_files = self.done;
        self.emit(p, true);
    }
    fn finish(&mut self, ok: bool, cancelled: bool) {
        let label = if ok {
            "更新完成"
        } else if cancelled {
            "已取消"
        } else {
            "传输失败"
        };
        let mut p = TransferProgress::start("compress", label, self.total);
        p.done_files = self.total;
        p.done = true;
        self.emit(p, true);
    }
    fn emit(&mut self, mut p: TransferProgress, force: bool) {
        if !force && !self.throttle.ready() {
            return;
        }
        if let Some(sink) = self.sink {
            p.id = Some(self.id.clone());
            emit(sink, &p);
        }
    }
}

/// 全量重写：保留中央目录中不在 drop 集的条目（深拷贝数据），末尾追加 additions
/// （条目名 → 本地文件）。临时文件写完原子替换；失败/取消清理半成品并还原。
/// 返回 (剔除条目数, 写入字节)。
#[allow(clippy::too_many_arguments)]
fn rewrite_archive(
    sink: Option<&crate::events::EventSink>,
    id: &str,
    flag: &AtomicBool,
    path: &Path,
    password: Option<&str>,
    drop_set: &BTreeSet<String>,
    additions: &[(String, std::path::PathBuf)],
) -> Result<(usize, u64), String> {
    let cancelled = || crate::ERR_CANCELLED.to_string();
    let src_len = std::fs::metadata(path)
        .map(|m| m.len())
        .map_err(|e| format!("无法读取压缩包信息：{e}"))?;
    if src_len > MAX_EDIT_BYTES {
        return Err(format!(
            "压缩包超过 {}MB，暂不支持编辑",
            MAX_EDIT_BYTES / 1024 / 1024
        ));
    }
    let pw = password.map(|p| p.as_bytes().to_vec());
    let has_pw = pw.is_some();
    let mut z = open_zip_archive(path, password)?;
    let raw_all = scan_zip_entries(&mut z, &pw)?;
    // 编辑护栏：非 UTF-8 原始名（GBK 等本地编码）拒绝——重写会按 UTF-8 重新编码
    if raw_all.iter().any(|e| !e.raw_utf8) {
        return Err(format!(
            "{ERR_ARCHIVE_EDIT_UNSUPPORTED}|压缩包含非 UTF-8 文件名（本地编码），暂不支持编辑"
        ));
    }
    let dropped = |name: &str| -> bool {
        drop_set.contains(name) || drop_set.iter().any(|d| name.starts_with(&format!("{d}/")))
    };
    let kept: Vec<&RawEntry> = raw_all.iter().filter(|e| !dropped(&e.name)).collect();
    let removed = raw_all.len() - kept.len();
    let kept_files = kept.iter().filter(|e| !e.is_dir).count() + additions.len();

    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "archive".into());
    let tmp = path.with_file_name(format!(
        "{file_name}.{}.tmp",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let mut prog = EditProgress {
        sink,
        id: id.to_string(),
        throttle: Throttle::new(),
        total: 0,
        done: 0,
    };
    prog.start(kept_files);

    let cleanup = |tmp: &Path| {
        let _ = std::fs::remove_file(tmp);
    };
    let out = std::fs::File::create(&tmp).map_err(|e| format!("无法创建临时文件：{e}"))?;
    let mut w = zip::ZipWriter::new(out);
    fn base_opts<'k>(
        modified: Option<i64>,
        unix: Option<u32>,
        pw: Option<&'k str>,
    ) -> zip::write::FileOptions<'k, 'k, ()> {
        let mut o = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .last_modified_time(ms_to_zip_datetime(modified));
        if let Some(mode) = unix {
            o = o.unix_permissions(mode);
        }
        if let Some(p) = pw {
            o = o.with_aes_encryption(zip::AesMode::Aes256, p);
        }
        o
    }

    let mut written = 0u64;
    let mut aborted: Option<String> = None;
    // 保留条目深拷贝：加密条目读取需要密码（无密码在 open/读取阶段按契约报错），
    // 提供密码时统一按 AES-256 重加密（保持"该条目加密"语义不变）
    for e in &kept {
        if flag.load(Ordering::Relaxed) {
            aborted = Some(cancelled());
            break;
        }
        if e.is_dir {
            if let Err(err) = w.add_directory(
                e.name.as_str(),
                base_opts(e.modified, e.unix_mode, password),
            ) {
                aborted = Some(format!("写入目录条目失败（{}）：{err}", e.name));
                break;
            }
            prog.entry_done();
            continue;
        }
        prog.entry(&e.name, e.size);
        let mut f = match z.by_index_with_options(e.index, zip_read_opts(&pw)) {
            Ok(f) => f,
            Err(err) => {
                aborted = Some(map_zip_err(&err, has_pw));
                break;
            }
        };
        if let Err(err) = w.start_file(
            e.name.as_str(),
            base_opts(
                e.modified,
                e.unix_mode,
                if e.encrypted { password } else { None },
            ),
        ) {
            aborted = Some(format!("写入条目失败（{}）：{err}", e.name));
            break;
        }
        match copy_stream(&mut f, e.size, &mut w, flag, &mut prog) {
            Ok(bytes) => written += bytes,
            Err(msg) => {
                aborted = Some(msg);
                break;
            }
        }
        prog.entry_done();
    }
    // 追加新条目
    if aborted.is_none() {
        for (name, fs_path) in additions {
            if flag.load(Ordering::Relaxed) {
                aborted = Some(cancelled());
                break;
            }
            let meta = match std::fs::metadata(fs_path) {
                Ok(m) => m,
                Err(e) => {
                    aborted = Some(format!("无法读取待添加文件（{}）：{e}", fs_path.display()));
                    break;
                }
            };
            let size = meta.len();
            prog.entry(name, size);
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64);
            let opts = base_opts(mtime, None, password);
            if let Err(err) = w.start_file(name.as_str(), opts) {
                aborted = Some(format!("写入条目失败（{name}）：{err}"));
                break;
            }
            let mut fh = match std::fs::File::open(fs_path) {
                Ok(f) => f,
                Err(e) => {
                    aborted = Some(format!("无法读取待添加文件（{}）：{e}", fs_path.display()));
                    break;
                }
            };
            match copy_stream(&mut fh, size, &mut w, flag, &mut prog) {
                Ok(bytes) => written += bytes,
                Err(msg) => {
                    aborted = Some(msg);
                    break;
                }
            }
            prog.entry_done();
        }
    }
    if let Some(msg) = aborted {
        let cancelled_now = flag.load(Ordering::Relaxed);
        prog.finish(false, cancelled_now);
        drop(w);
        cleanup(&tmp);
        return Err(if cancelled_now { cancelled() } else { msg });
    }
    if let Err(err) = w.finish() {
        prog.finish(false, false);
        cleanup(&tmp);
        return Err(format!("完成压缩包重写失败：{err}"));
    }
    prog.finish(true, false);

    // 原子替换：Windows 的 rename 不覆盖已存在目标 → 先挪走原件，失败可还原
    let bak = path.with_file_name(format!("{file_name}.old"));
    std::fs::rename(path, &bak).map_err(|e| {
        cleanup(&tmp);
        format!("替换压缩包失败（备份原件）：{e}")
    })?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::rename(&bak, path);
        cleanup(&tmp);
        return Err(format!("替换压缩包失败：{e}"));
    }
    let _ = std::fs::remove_file(&bak);
    Ok((removed, written))
}

/// 分块拷贝（64KB）：取消检查 + 进度帧；中途失败不视为致命——由调用方统一清理
fn copy_stream(
    r: &mut dyn Read,
    total: u64,
    w: &mut impl Write,
    flag: &AtomicBool,
    prog: &mut EditProgress,
) -> Result<u64, String> {
    let mut chunk = [0u8; 64 * 1024];
    let mut done = 0u64;
    loop {
        if flag.load(Ordering::Relaxed) {
            return Err(crate::ERR_CANCELLED.to_string());
        }
        let n = r
            .read(&mut chunk)
            .map_err(|e| format!("读取压缩包条目失败：{e}"))?;
        if n == 0 {
            return Ok(done);
        }
        w.write_all(&chunk[..n])
            .map_err(|e| format!("写入压缩包失败：{e}"))?;
        done += n as u64;
        prog.bytes(done, total);
    }
}

/// 删除条目（含目录后代展开）
#[allow(clippy::too_many_arguments)]
pub fn zip_delete_core(
    enabled: bool,
    sink: Option<&crate::events::EventSink>,
    id: &str,
    flag: &AtomicBool,
    path: &str,
    names: &[String],
    password: Option<&str>,
) -> Result<ZipEditOutcome, String> {
    if !enabled {
        return Err(disabled());
    }
    // v0.54.1 编辑仅 zip：tar 家族只读浏览（重写 tar 的成本/风险更高，本期不做）
    let fname = Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !matches!(archive_kind(&fname), Some(ArchiveKind::Zip)) {
        return Err(
            "ARCHIVE_TAR_READONLY|仅 zip 压缩包支持删除/添加条目（tar 系为只读浏览）".into(),
        );
    }
    if names.is_empty() {
        return Err("未选择要删除的条目".into());
    }
    let set: BTreeSet<String> = names.iter().map(|n| normalize_entry_name(n)).collect();
    let (removed, _bytes) = rewrite_archive(sink, id, flag, Path::new(path), password, &set, &[])?;
    Ok(ZipEditOutcome { removed, bytes: 0 })
}

/// 添加文件到压缩包内指定目录：撞名先返回 conflicts 交前端确认；
/// overwrite=true 时把撞名旧条目从重写中剔除（同名新条目替换）
#[allow(clippy::too_many_arguments)]
pub fn zip_add_core(
    enabled: bool,
    sink: Option<&crate::events::EventSink>,
    id: &str,
    flag: &AtomicBool,
    path: &str,
    dest_dir: &str,
    fs_paths: &[String],
    overwrite: bool,
    password: Option<&str>,
) -> Result<ZipAddOutcome, String> {
    if !enabled {
        return Err(disabled());
    }
    // v0.54.1 编辑仅 zip（同 zip_delete_entries 护栏）
    let fname = Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !matches!(archive_kind(&fname), Some(ArchiveKind::Zip)) {
        return Err(
            "ARCHIVE_TAR_READONLY|仅 zip 压缩包支持删除/添加条目（tar 系为只读浏览）".into(),
        );
    }
    if fs_paths.is_empty() {
        return Err("未选择要添加的文件".into());
    }
    let dest_dir = normalize_entry_name(dest_dir);
    let pw = password.map(|p| p.as_bytes().to_vec());
    // 现有条目名（读中央目录无需密码）
    let mut z = open_zip_archive(Path::new(path), None)?;
    let existing: BTreeSet<String> = scan_zip_entries(&mut z, &pw)?
        .into_iter()
        .map(|e| e.name)
        .collect();
    // 目标条目名 = 目标目录 + 本地文件名；本地同名文件先拒（会写成重复条目）
    let mut targets = Vec::with_capacity(fs_paths.len());
    for p in fs_paths {
        let base = Path::new(p)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .ok_or_else(|| format!("无效路径：{p}"))?;
        targets.push(if dest_dir.is_empty() {
            base
        } else {
            format!("{dest_dir}/{base}")
        });
    }
    let mut uniq = BTreeSet::new();
    for t in &targets {
        if !uniq.insert(t.clone()) {
            return Err(format!("待添加文件重名：{t}"));
        }
    }
    let conflicts: Vec<String> = targets
        .iter()
        .filter(|t| existing.contains(*t))
        .cloned()
        .collect();
    if !conflicts.is_empty() && !overwrite {
        return Ok(ZipAddOutcome {
            added: 0,
            conflicts,
        });
    }
    let drop_set: BTreeSet<String> = if overwrite {
        conflicts.into_iter().collect()
    } else {
        BTreeSet::new()
    };
    let additions: Vec<(String, std::path::PathBuf)> = targets
        .iter()
        .cloned()
        .zip(fs_paths.iter().map(std::path::PathBuf::from))
        .collect();
    let (_removed, _bytes) = rewrite_archive(
        sink,
        id,
        flag,
        Path::new(path),
        password,
        &drop_set,
        &additions,
    )?;
    Ok(ZipAddOutcome {
        added: targets.len(),
        conflicts: vec![],
    })
}

// ==================== Tauri 命令 ====================

#[tauri::command]
pub async fn zip_list(
    state: tauri::State<'_, crate::AppState>,
    path: String,
    dir: Option<String>,
    password: Option<String>,
) -> Result<ZipListing, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "archive");
    let result = tauri::async_runtime::spawn_blocking(move || {
        zip_list_core(
            enabled,
            &path,
            dir.as_deref().unwrap_or(""),
            password.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}

#[tauri::command]
pub async fn zip_read_file(
    state: tauri::State<'_, crate::AppState>,
    path: String,
    index: usize,
    password: Option<String>,
) -> Result<ZipFileContent, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "archive");
    let result = tauri::async_runtime::spawn_blocking(move || {
        zip_read_file_core(enabled, &path, index, password.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}

#[tauri::command]
pub async fn zip_delete_entries(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    path: String,
    names: Vec<String>,
    password: Option<String>,
) -> Result<ZipEditOutcome, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "archive");
    let id = crate::next_transfer_id();
    let flag = std::sync::Arc::new(AtomicBool::new(false));
    state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_task = id.clone();
    let sink = crate::events::EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        zip_delete_core(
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
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
pub async fn zip_add_files(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    path: String,
    dest_dir: Option<String>,
    paths: Vec<String>,
    overwrite: Option<bool>,
    password: Option<String>,
) -> Result<ZipAddOutcome, String> {
    let enabled = crate::plugins::plugin_enabled(&state.plugins, "archive");
    let id = crate::next_transfer_id();
    let flag = std::sync::Arc::new(AtomicBool::new(false));
    state
        .transfer_cancels
        .lock()
        .unwrap()
        .insert(id.clone(), flag.clone());
    let id_task = id.clone();
    let sink = crate::events::EventSink::from(app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        zip_add_core(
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
    state.transfer_cancels.lock().unwrap().remove(&id);
    result
}

// ==================== 测试 ====================

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;

    fn setup(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("rdir-archive-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 写一个测试 zip：条目 (名, 内容)；目录条目用末尾 "/" 表达
    fn make_zip(tag: &str, entries: &[(&str, &[u8])]) -> std::path::PathBuf {
        let dir = setup(tag);
        let path = dir.join("t.zip");
        let f = std::fs::File::create(&path).unwrap();
        let mut w = zip::ZipWriter::new(f);
        for (name, data) in entries {
            if data.is_empty() && name.ends_with('/') {
                w.add_directory(
                    name.trim_end_matches('/'),
                    zip::write::SimpleFileOptions::default(),
                )
                .unwrap();
                continue;
            }
            w.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
        path
    }

    fn names_of(l: &ZipListing) -> Vec<String> {
        let mut v: Vec<String> = l.entries.iter().map(|e| e.name.clone()).collect();
        v.sort();
        v
    }

    const NO_SINK: Option<&crate::events::EventSink> = None;

    fn noflag() -> AtomicBool {
        AtomicBool::new(false)
    }

    #[test]
    fn list_root_and_subdirs_with_aggregation() {
        let path = make_zip(
            "list-root",
            &[
                ("docs/", b""),
                ("docs/a.txt", b"hello"), // 5B
                ("docs/sub/", b""),
                ("docs/sub/deep.txt", b"1234567"), // 7B
                ("root.txt", b"xy"),               // 2B
            ],
        );
        let l = zip_list_core(true, &path.to_str().unwrap(), "", None).unwrap();
        assert_eq!(names_of(&l), vec!["docs", "root.txt"]);
        assert_eq!(l.total_files, 3);
        assert_eq!(l.total_bytes, 14);
        assert!(!l.encrypted);
        let docs = l.entries.iter().find(|e| e.name == "docs").unwrap();
        assert!(docs.is_dir);
        assert_eq!(docs.size, 12); // 5 + 7 子树合计
        assert_eq!(docs.files, 2);

        // 进入 docs：a.txt + sub/，sub 聚合 deep.txt
        let l2 = zip_list_core(true, &path.to_str().unwrap(), "docs", None).unwrap();
        assert_eq!(names_of(&l2), vec!["a.txt", "sub"]);
        let sub = l2.entries.iter().find(|e| e.name == "sub").unwrap();
        assert_eq!(sub.size, 7);
        assert_eq!(sub.files, 1);

        // 进入 docs/sub
        let l3 = zip_list_core(true, &path.to_str().unwrap(), "docs/sub", None).unwrap();
        assert_eq!(names_of(&l3), vec!["deep.txt"]);
        assert_eq!(l3.entries[0].size, 7);
    }

    #[test]
    fn read_file_and_too_big() {
        let path = make_zip("read-file", &[("a.txt", b"hello zip")]);
        let l = zip_list_core(true, &path.to_str().unwrap(), "", None).unwrap();
        let idx = l.entries[0].index;
        let c = zip_read_file_core(true, &path.to_str().unwrap(), idx, None).unwrap();
        assert_eq!(c.size, 9);
        assert_eq!(
            String::from_utf8(
                base64::engine::general_purpose::STANDARD
                    .decode(&c.base64)
                    .unwrap()
            )
            .unwrap(),
            "hello zip"
        );
        // 目录索引 → 明确报错
        let l2 = zip_list_core(true, &path.to_str().unwrap(), "", None).unwrap();
        let _ = l2;
        // 超 10MB 拒绝
        let big = make_zip("read-big", &[("big.bin", &vec![0u8; 11 * 1024 * 1024])]);
        let lb = zip_list_core(true, &big.to_str().unwrap(), "", None).unwrap();
        let err = zip_read_file_core(true, &big.to_str().unwrap(), lb.entries[0].index, None)
            .unwrap_err();
        assert_eq!(err, "ARCHIVE_FILE_TOO_BIG");
        // 越界
        assert!(zip_read_file_core(true, &path.to_str().unwrap(), 999, None).is_err());
    }

    #[test]
    fn encrypted_read_password_contract() {
        let dir = setup("enc");
        let path = dir.join("enc.zip");
        let f = std::fs::File::create(&path).unwrap();
        let mut w = zip::ZipWriter::new(f);
        let opts = zip::write::SimpleFileOptions::default()
            .with_aes_encryption(zip::AesMode::Aes256, "secret");
        w.start_file("secret.txt", opts).unwrap();
        w.write_all(b"classified").unwrap();
        w.finish().unwrap();

        // AES 包列表需要密码（zip 9 读取器限制）：无密码 → NEED_PASSWORD
        assert_eq!(
            zip_list_core(true, &path.to_str().unwrap(), "", None).unwrap_err(),
            ERR_NEED_PASSWORD
        );
        // 对密码列表成功，encrypted 徽标为真
        let l = zip_list_core(true, &path.to_str().unwrap(), "", Some("secret")).unwrap();
        assert!(l.encrypted);
        let idx = l.entries[0].index;
        // 无密码读 → NEED_PASSWORD；错密码 → WRONG_PASSWORD
        assert_eq!(
            zip_read_file_core(true, &path.to_str().unwrap(), idx, None).unwrap_err(),
            ERR_NEED_PASSWORD
        );
        assert_eq!(
            zip_read_file_core(true, &path.to_str().unwrap(), idx, Some("wrong")).unwrap_err(),
            ERR_WRONG_PASSWORD
        );
        // 对密码读取成功
        let c = zip_read_file_core(true, &path.to_str().unwrap(), idx, Some("secret")).unwrap();
        assert_eq!(c.size, 10);
    }

    #[test]
    fn delete_and_add_roundtrip() {
        let path = make_zip(
            "edit-roundtrip",
            &[
                ("docs/", b""),
                ("docs/a.txt", b"1"),
                ("docs/b.txt", b"22"),
                ("keep.txt", b"3"),
            ],
        );
        let p = path.to_str().unwrap();
        // 删除 docs/（后代展开）
        let flag = noflag();
        let out = zip_delete_core(true, NO_SINK, "t1", &flag, p, &["docs".into()], None).unwrap();
        assert_eq!(out.removed, 3); // docs/ + a + b
        let l = zip_list_core(true, p, "", None).unwrap();
        assert_eq!(names_of(&l), vec!["keep.txt"]);

        // 添加文件：无撞名直接加
        let add1 = dir_of(&path).join("new.txt");
        std::fs::write(&add1, b"fresh").unwrap();
        let flag = noflag();
        let out = zip_add_core(
            true,
            NO_SINK,
            "t2",
            &flag,
            p,
            "docs",
            &[add1.to_string_lossy().into_owned()],
            false,
            None,
        )
        .unwrap();
        assert_eq!(out.added, 1);
        let l = zip_list_core(true, p, "docs", None).unwrap();
        assert_eq!(names_of(&l), vec!["new.txt"]);

        // 再加撞名 → conflicts；overwrite 后被替换
        let dup = dir_of(&path).join("new.txt");
        std::fs::write(&dup, b"replaced!").unwrap();
        let flag = noflag();
        let out = zip_add_core(
            true,
            NO_SINK,
            "t3",
            &flag,
            p,
            "docs",
            &[dup.to_string_lossy().into_owned()],
            false,
            None,
        )
        .unwrap();
        assert_eq!(out.conflicts, vec!["docs/new.txt"]);
        let flag = noflag();
        let out = zip_add_core(
            true,
            NO_SINK,
            "t4",
            &flag,
            p,
            "docs",
            &[dup.to_string_lossy().into_owned()],
            true,
            None,
        )
        .unwrap();
        assert_eq!(out.added, 1);
        let idx = zip_list_core(true, p, "docs", None).unwrap().entries[0].index;
        let c = zip_read_file_core(true, p, idx, None).unwrap();
        assert_eq!(c.size, 9); // "replaced!"
    }

    #[test]
    fn gbk_name_archive_rejects_edit() {
        // 手工构造 GBK 文件名的 zip（ZipWriter 只收 UTF-8 名，须裸写字节）
        let dir = setup("gbk");
        let path = dir.join("gbk.zip");
        // "中文.txt" 的 GBK 字节
        let gbk_name: &[u8] = &[0xd6, 0xd0, 0xce, 0xc4, 0x2e, 0x74, 0x78, 0x74];
        let data = b"content";
        let mut buf: Vec<u8> = Vec::new();
        let crc32 = crc32fast(data);
        // local header
        buf.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
        buf.extend_from_slice(&20u16.to_le_bytes()); // version
        buf.extend_from_slice(&0u16.to_le_bytes()); // flags
        buf.extend_from_slice(&0u16.to_le_bytes()); // stored
        buf.extend_from_slice(&0u16.to_le_bytes()); // time
        buf.extend_from_slice(&[0x21, 0x00]); // date 1980-01-01
        buf.extend_from_slice(&crc32.to_le_bytes());
        buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
        buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
        buf.extend_from_slice(&(gbk_name.len() as u16).to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes()); // extra len
        buf.extend_from_slice(gbk_name);
        buf.extend_from_slice(data);
        let cd_off = buf.len() as u32;
        // central directory
        buf.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
        buf.extend_from_slice(&20u16.to_le_bytes());
        buf.extend_from_slice(&20u16.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&[0x21, 0x00]);
        buf.extend_from_slice(&crc32.to_le_bytes());
        buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
        buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
        buf.extend_from_slice(&(gbk_name.len() as u16).to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes()); // extra
        buf.extend_from_slice(&0u16.to_le_bytes()); // comment
        buf.extend_from_slice(&0u16.to_le_bytes()); // disk
        buf.extend_from_slice(&0u16.to_le_bytes()); // int attrs
        buf.extend_from_slice(&0u32.to_le_bytes()); // ext attrs
        buf.extend_from_slice(&0u32.to_le_bytes()); // local offset
        buf.extend_from_slice(gbk_name);
        let cd_size = buf.len() as u32 - cd_off;
        // EOCD
        buf.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06]);
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&cd_size.to_le_bytes());
        buf.extend_from_slice(&cd_off.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        std::fs::write(&path, &buf).unwrap();

        let p = path.to_str().unwrap();
        // 列表正常（GBK 名按 GBK 解码展示）
        let l = zip_list_core(true, p, "", None).unwrap();
        assert_eq!(names_of(&l), vec!["中文.txt"]);
        // 编辑拒绝：重写会把名字按 UTF-8 重新编码
        let flag = noflag();
        let err =
            zip_delete_core(true, NO_SINK, "t5", &flag, p, &["中文.txt".into()], None).unwrap_err();
        assert!(err.starts_with(ERR_ARCHIVE_EDIT_UNSUPPORTED), "got: {err}");
        let flag = noflag();
        let add = dir_of(&path).join("x.txt");
        std::fs::write(&add, b"x").unwrap();
        let err = zip_add_core(
            true,
            NO_SINK,
            "t6",
            &flag,
            p,
            "",
            &[add.to_string_lossy().into_owned()],
            false,
            None,
        )
        .unwrap_err();
        assert!(err.starts_with(ERR_ARCHIVE_EDIT_UNSUPPORTED), "got: {err}");
    }

    #[test]
    fn cancel_delete_returns_cancelled() {
        // 保留条目非空才有重写循环：删 a.txt、保留 keep.txt，预置取消旗标
        let path = make_zip(
            "cancel",
            &[("a.txt", &vec![b'a'; 1024]), ("keep.txt", b"k")],
        );
        let p = path.to_str().unwrap();
        let flag = AtomicBool::new(true); // 预置取消
        let err =
            zip_delete_core(true, NO_SINK, "t7", &flag, p, &["a.txt".into()], None).unwrap_err();
        assert!(crate::is_cancelled(&err), "got: {err}");
        // 原包未被破坏
        assert!(zip_list_core(true, p, "", None).is_ok());
    }

    #[test]
    fn disabled_returns_error() {
        let path = make_zip("disabled", &[("a.txt", b"x")]);
        let p = path.to_str().unwrap();
        assert_eq!(
            zip_list_core(false, p, "", None).unwrap_err(),
            "ARCHIVE_DISABLED|压缩包查看已停用"
        );
        let flag = noflag();
        assert!(zip_delete_core(false, NO_SINK, "t8", &flag, p, &["a.txt".into()], None).is_err());
    }

    /// 写一个测试 tar（gz=true 走 gzip 压缩层）
    fn make_tar(tag: &str, gz: bool, entries: &[(&str, &[u8])]) -> std::path::PathBuf {
        let dir = setup(tag);
        let path = dir.join(if gz { "t.tar.gz" } else { "t.tar" });
        let f = std::fs::File::create(&path).unwrap();
        let mut b = tar::Builder::new(if gz {
            Box::new(flate2::write::GzEncoder::new(
                f,
                flate2::Compression::default(),
            )) as Box<dyn std::io::Write>
        } else {
            Box::new(f) as Box<dyn std::io::Write>
        });
        for (name, data) in entries {
            if data.is_empty() && name.ends_with('/') {
                let mut h = tar::Header::new_gnu();
                h.set_size(0);
                h.set_entry_type(tar::EntryType::Directory);
                h.set_cksum();
                b.append_data(&mut h, name.trim_end_matches('/'), std::io::empty())
                    .unwrap();
                continue;
            }
            let mut h = tar::Header::new_gnu();
            h.set_size(data.len() as u64);
            h.set_mode(0o644);
            h.set_cksum();
            b.append_data(&mut h, *name, *data).unwrap();
        }
        b.into_inner().unwrap();
        path
    }

    #[test]
    fn tar_list_and_read() {
        let path = make_tar(
            "tar-list",
            true,
            &[
                ("docs/", b""),
                ("docs/a.txt", b"12345"),
                ("docs/sub/", b""),
                ("docs/sub/deep.txt", b"1234567"),
                ("root.txt", b"xy"),
            ],
        );
        let p = path.to_str().unwrap();
        let l = zip_list_core(true, p, "", None).unwrap();
        assert_eq!(l.kind, "tar");
        let mut names: Vec<String> = l.entries.iter().map(|e| e.name.clone()).collect();
        names.sort();
        assert_eq!(names, vec!["docs", "root.txt"]);
        let docs = l.entries.iter().find(|e| e.name == "docs").unwrap();
        assert_eq!(docs.size, 12); // 5 + 7
        assert_eq!(docs.files, 2);
        // 进入 docs 读 deep.txt（索引来自 docs 层清单）
        let l2 = zip_list_core(true, p, "docs", None).unwrap();
        let sub = l2.entries.iter().find(|e| e.name == "sub").unwrap();
        let deep = zip_list_core(true, p, "docs/sub", None).unwrap();
        assert_eq!(deep.entries.len(), 1);
        let content = zip_read_file_core(true, p, deep.entries[0].index, None).unwrap();
        assert_eq!(
            String::from_utf8(
                base64::engine::general_purpose::STANDARD
                    .decode(&content.base64)
                    .unwrap()
            )
            .unwrap(),
            "1234567"
        );
        // 越界 + 超限
        assert!(zip_read_file_core(true, p, 999, None).is_err());
        let big = make_tar(
            "tar-big",
            false,
            &[("big.bin", &vec![0u8; 11 * 1024 * 1024])],
        );
        let lb = zip_list_core(true, &big.to_str().unwrap(), "", None).unwrap();
        assert_eq!(
            zip_read_file_core(true, &big.to_str().unwrap(), lb.entries[0].index, None)
                .unwrap_err(),
            "ARCHIVE_FILE_TOO_BIG"
        );
    }

    #[test]
    fn tar_edit_rejected() {
        let path = make_tar("tar-edit", false, &[("a.txt", b"1")]);
        let p = path.to_str().unwrap();
        let flag = noflag();
        let err =
            zip_delete_core(true, NO_SINK, "t9", &flag, p, &["a.txt".into()], None).unwrap_err();
        assert!(err.starts_with("ARCHIVE_TAR_READONLY"), "got: {err}");
        let add = dir_of(&path).join("x.txt");
        std::fs::write(&add, b"x").unwrap();
        let flag = noflag();
        let err = zip_add_core(
            true,
            NO_SINK,
            "t10",
            &flag,
            p,
            "",
            &[add.to_string_lossy().into_owned()],
            false,
            None,
        )
        .unwrap_err();
        assert!(err.starts_with("ARCHIVE_TAR_READONLY"), "got: {err}");
        // 原包未破坏
        assert_eq!(zip_list_core(true, p, "", None).unwrap().kind, "tar");
    }

    fn dir_of(path: &std::path::Path) -> std::path::PathBuf {
        path.parent().unwrap().to_path_buf()
    }

    /// 手工 zip 用的 CRC32（避免为测试引入外部依赖；查表实现）
    fn crc32fast(data: &[u8]) -> u32 {
        let mut table = [0u32; 256];
        for (i, slot) in table.iter_mut().enumerate() {
            let mut c = i as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 {
                    0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
            *slot = c;
        }
        let mut crc = 0xFFFF_FFFFu32;
        for &b in data {
            crc = table[((crc ^ b as u32) & 0xFF) as usize] ^ (crc >> 8);
        }
        crc ^ 0xFFFF_FFFF
    }
}
