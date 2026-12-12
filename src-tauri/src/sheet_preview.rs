//! 表格预览(v0.55):calamine 只读解析 xlsx/xlsm/xlsb/xls/ods,仅取表格内容。
//! v0.56:CSV / TSV / Tab 分隔文本也走同一套 SheetInfo/SheetData 协议,复用前端表格视图。
//!
//! 不解析样式/公式链/图表;单元格以 {t, v} 标签对返回
//! (t ∈ empty|s|i|f|b|d|dt|tm|dur|err,与前端 sheet-serialize.ts 的 SheetCell 一致),
//! 日期/时长经 chrono 特性转 ISO 文本;错误值映射 Excel 风格(#REF! 等)。
//! 日期 vs 日期时间的区分:Excel 只有序列数,无法从值本身区分——时间部分为零按纯日期(d)处理。
//! 大表守卫:文件 ≤ 100MB;sheet_read 按行窗分页(单窗 ≤ 2000 行),列数封顶 max_cols(≤ 512)。
//! 分隔文本先按 UTF-8(去 BOM)严格解码,失败回退 GBK(encoding_rs),默认 UTF-8;
//! 分隔符在 .csv 下按前 32 条记录嗅探(逗号/Tab/分号/竖线),.tsv/.tab 固定 Tab。
//! 路由约定:非本地绝对路径 / 不支持的扩展名 → Ok(None)(numbers 是 Apple 格式,不支持,前端走 doc 卡)。

use calamine::{open_workbook_auto, Data, Reader, SheetVisible, Sheets};
use chrono::Timelike as _;
use serde::Serialize;
use std::collections::VecDeque;
use std::io::BufReader;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::SystemTime;

use crate::text_diff::{decode_auto, NonUtf8};

/// 表格文件大小上限:calamine 把工作簿整体读入内存,100MB 是防御上限(前端 50MB 预守卫)。
const MAX_SHEET_BYTES: u64 = 100 * 1024 * 1024;
/// 单窗行数上限(防御性,前端正常按 500 行分页)
const MAX_WINDOW_ROWS: u32 = 2000;
/// 单次返回列数上限
const MAX_WINDOW_COLS: u32 = 512;
/// 全量搜索列数上限:与前端预览列数(MAX_COLS=256)一致,保证命中列可跳转显示。
const SEARCH_MAX_COLS: u32 = 256;
/// 搜索命中收集上限(超出只计数不收集,防大表命中爆炸)。
const SEARCH_DEFAULT_MAX_HITS: u32 = 500;
/// 单次搜索命中收集硬上限(前端可传更小值)。
const SEARCH_ABS_MAX_HITS: u32 = 2000;
/// 分隔文本行索引块：每 500 行记一个起始字节偏移，窗口跳转最多回扫 499 行。
const ROW_INDEX_BLOCK: usize = 500;
/// 分隔文本解析缓存：最多 4 个文件 / 约 64MB 解码文本 + 偏移，超出按 LRU 淘汰。
const DELIMITED_CACHE_MAX_ENTRIES: usize = 4;
const DELIMITED_CACHE_MAX_BYTES: usize = 64 * 1024 * 1024;

/// 支持解析的扩展名 → 格式标识
fn sheet_format(ext: &str) -> Option<&'static str> {
    match ext {
        "xlsx" | "xlsm" => Some("xlsx"),
        "xls" => Some("xls"),
        "xlsb" => Some("xlsb"),
        "ods" => Some("ods"),
        _ => None,
    }
}

/// 分隔文本扩展名 → (格式标识, 默认分隔符)
fn delimited_format(ext: &str) -> Option<(&'static str, u8)> {
    match ext {
        "csv" => Some(("csv", b',')),
        "tsv" | "tab" => Some(("tsv", b'\t')),
        _ => None,
    }
}

/// 分隔文本解析缓存条目：解码文本 + 全文件统计 + 每 500 行的起始字节偏移。
/// 缓存按（路径, mtime, 长度）失效；偏移让翻页只回扫不足一个块（≤499 行）。
struct CachedDelimited {
    path: String,
    modified: Option<SystemTime>,
    len: u64,
    text: String,
    encoding: &'static str,
    delimiter: u8,
    total_rows: usize,
    max_cols: usize,
    row_offsets: Vec<u32>,
}

impl CachedDelimited {
    fn approx_bytes(&self) -> usize {
        self.text.len() + self.row_offsets.len() * std::mem::size_of::<u32>()
    }
}

static DELIMITED_CACHE: LazyLock<Mutex<VecDeque<Arc<CachedDelimited>>>> =
    LazyLock::new(|| Mutex::new(VecDeque::new()));

fn delimited_cache_get(
    path: &str,
    modified: Option<SystemTime>,
    len: u64,
) -> Option<Arc<CachedDelimited>> {
    let mut cache = DELIMITED_CACHE.lock().ok()?;
    let idx = cache
        .iter()
        .position(|e| e.path == path && e.len == len && e.modified == modified)?;
    let entry = cache.remove(idx)?;
    cache.push_back(entry.clone());
    Some(entry)
}

fn delimited_cache_put(entry: Arc<CachedDelimited>) {
    let Ok(mut cache) = DELIMITED_CACHE.lock() else {
        return;
    };
    // 同路径旧版本（改过文件）先清掉；同 key 的并发重复插入也顺手去重。
    cache.retain(|e| e.path != entry.path);
    cache.push_back(entry);
    while cache.len() > DELIMITED_CACHE_MAX_ENTRIES {
        cache.pop_front();
    }
    while cache.len() > 1
        && cache.iter().map(|e| e.approx_bytes()).sum::<usize>() > DELIMITED_CACHE_MAX_BYTES
    {
        cache.pop_front();
    }
}

/// 读取/解码/扫描分隔文本：命中缓存直接复用，未命中才整文件解码并建行索引。
fn load_delimited(path: &Path) -> Result<Arc<CachedDelimited>, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("SHEET_OPEN|读取失败: {e}"))?;
    if !meta.is_file() {
        return Err("NOT_FILE|路径不是常规文件".into());
    }
    let len = meta.len();
    if len > MAX_SHEET_BYTES {
        return Err(format!(
            "SHEET_TOO_LARGE|表格超过 {}MB 上限",
            MAX_SHEET_BYTES / 1024 / 1024
        ));
    }
    let modified = meta.modified().ok();
    let key = path.to_string_lossy().to_string();
    if let Some(hit) = delimited_cache_get(&key, modified, len) {
        return Ok(hit);
    }

    let bytes = std::fs::read(path).map_err(|e| format!("SHEET_OPEN|读取失败: {e}"))?;
    let decoded = decode_auto(bytes, NonUtf8::GbkOrLossy)
        .ok_or_else(|| "SHEET_PARSE|疑似二进制文件，无法按表格读取".to_string())?;
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let delimiter = delimiter_of(&ext, &decoded.text);
    let (total_rows, max_cols, row_offsets) = scan_all(&decoded.text, delimiter);
    let entry = Arc::new(CachedDelimited {
        path: key,
        modified,
        len,
        text: decoded.text,
        encoding: decoded.encoding,
        delimiter,
        total_rows,
        max_cols,
        row_offsets,
    });
    delimited_cache_put(entry.clone());
    Ok(entry)
}

/// 分隔文本伪表名：文件 stem（无扩展名），空则回退 CSV/TSV。
fn delimited_sheet_name(path: &Path, format: &str) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format.to_uppercase())
}

/// 扫描一条记录的结束位置与字段数。引号只在字段起始处开启；引号内分隔符/换行不生效，
/// 连续两个双引号视为转义。绝不因畸形引号报错（容忍不规范的 CSV）。
fn scan_record(bytes: &[u8], mut i: usize, delim: u8) -> (usize, usize) {
    let n = bytes.len();
    let mut fields = 0usize;
    let mut in_quotes = false;
    let mut at_field_start = true;
    while i < n {
        let b = bytes[i];
        if in_quotes {
            if b == b'"' {
                if i + 1 < n && bytes[i + 1] == b'"' {
                    i += 2;
                } else {
                    in_quotes = false;
                    i += 1;
                }
            } else {
                i += 1;
            }
            continue;
        }
        if b == b'"' && at_field_start {
            in_quotes = true;
            at_field_start = false;
            i += 1;
        } else if b == delim {
            fields += 1;
            at_field_start = true;
            i += 1;
        } else if b == b'\n' {
            return (i + 1, fields + 1);
        } else if b == b'\r' {
            i += 1;
            if i < n && bytes[i] == b'\n' {
                i += 1;
            }
            return (i, fields + 1);
        } else {
            at_field_start = false;
            i += 1;
        }
    }
    (i, fields + 1)
}

/// 扫描全文件：总记录数 + 最大字段数（不分配字段内容）+ 每 ROW_INDEX_BLOCK 行的
/// 起始字节偏移（用于翻页快速跳转；1M 行只占约 8KB）。
fn scan_all(text: &str, delim: u8) -> (usize, usize, Vec<u32>) {
    let bytes = text.as_bytes();
    let mut i = 0usize;
    let mut rows = 0usize;
    let mut max_cols = 0usize;
    let mut row_offsets: Vec<u32> = Vec::new();
    while i < bytes.len() {
        if rows % ROW_INDEX_BLOCK == 0 {
            row_offsets.push(i as u32);
        }
        let (next, cols) = scan_record(bytes, i, delim);
        if next <= i {
            break;
        }
        rows += 1;
        max_cols = max_cols.max(cols);
        i = next;
    }
    (rows, max_cols, row_offsets)
}

/// 解析一条记录的字段内容（去引号、还原连续双引号转义）。只在命中窗口时调用，跳过行不分配。
fn parse_record_fields(text: &str, mut i: usize, delim: u8) -> (usize, Vec<String>) {
    let bytes = text.as_bytes();
    let n = bytes.len();
    let mut fields: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut at_field_start = true;
    while i < n {
        let b = bytes[i];
        if in_quotes {
            if b == b'"' {
                if i + 1 < n && bytes[i + 1] == b'"' {
                    field.push('"');
                    i += 2;
                } else {
                    in_quotes = false;
                    i += 1;
                }
            } else {
                let start = i;
                while i < n && bytes[i] != b'"' {
                    i += 1;
                }
                field.push_str(&text[start..i]);
            }
            continue;
        }
        if b == b'"' && at_field_start {
            in_quotes = true;
            at_field_start = false;
            i += 1;
        } else if b == delim {
            fields.push(std::mem::take(&mut field));
            at_field_start = true;
            i += 1;
        } else if b == b'\n' {
            fields.push(std::mem::take(&mut field));
            return (i + 1, fields);
        } else if b == b'\r' {
            fields.push(std::mem::take(&mut field));
            i += 1;
            if i < n && bytes[i] == b'\n' {
                i += 1;
            }
            return (i, fields);
        } else {
            let start = i;
            while i < n
                && bytes[i] != delim
                && bytes[i] != b'\n'
                && bytes[i] != b'\r'
                && !(bytes[i] == b'"' && at_field_start)
            {
                i += 1;
            }
            field.push_str(&text[start..i]);
            at_field_start = false;
        }
    }
    fields.push(field);
    (i, fields)
}

/// 前 limit 条记录的字段数（分隔符嗅探用）。
fn sample_field_counts(text: &str, delim: u8, limit: usize) -> Vec<usize> {
    let bytes = text.as_bytes();
    let mut i = 0usize;
    let mut out = Vec::new();
    while i < bytes.len() && out.len() < limit {
        let (next, cols) = scan_record(bytes, i, delim);
        if next <= i {
            break;
        }
        out.push(cols);
        i = next;
    }
    out
}

/// .csv 分隔符嗅探：候选器各解析前 32 条记录，取「字段数最一致且列数最多」者；
/// 全为单列时默认逗号。.tsv/.tab 不嗅探，固定 Tab。
fn sniff_delimiter(text: &str) -> u8 {
    const CANDIDATES: [u8; 4] = [b',', b'\t', b';', b'|'];
    let mut best = b',';
    let mut best_score = (0usize, 0usize);
    for delim in CANDIDATES {
        let counts = sample_field_counts(text, delim, 32);
        if counts.is_empty() {
            continue;
        }
        let mut best_mode = 1usize;
        let mut best_freq = 0usize;
        for &n in &counts {
            let freq = counts.iter().filter(|&&x| x == n).count();
            if (freq, n) > (best_freq, best_mode) {
                best_freq = freq;
                best_mode = n;
            }
        }
        // 先看列数（mode），再看一致性（freq）：单列候选即便每行都一致，
        // 也不能压过真正能分出 3 列的逗号（否则带引号换行的 CSV 会被嗅成 1 列）。
        if (best_mode > 1 && (best_mode, best_freq) > best_score) {
            best_score = (best_mode, best_freq);
            best = delim;
        }
    }
    best
}

fn delimiter_of(ext: &str, text: &str) -> u8 {
    match ext {
        "tsv" | "tab" => b'\t',
        _ => sniff_delimiter(text),
    }
}

/// 类型化单元格:serde 标签对 {"t":"d","v":"2026-12-01"}(tag=t, content=v)
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "t", content = "v", rename_all = "lowercase")]
pub enum Cell {
    Empty,
    S(String),
    I(i64),
    F(f64),
    B(bool),
    /// 纯日期(YYYY-MM-DD)
    D(String),
    /// 日期时间(ISO:YYYY-MM-DDTHH:MM:SS[.fff])
    Dt(String),
    /// 时间(HH:MM:SS)
    Tm(String),
    /// 时长([H]H:MM:SS,小时可超 24)
    Dur(String),
    /// Excel 错误值(#REF! 等)
    Err(String),
}

/// calamine 的 Data → Cell。DateTime 的 duration/datetime 判别交给 ExcelDateTime
/// (numFmt 已在解析层消费);时间全零按纯日期(d),否则日期时间(dt,毫秒非零补 .fff)。
fn cell_of(d: &Data) -> Cell {
    match d {
        Data::Empty => Cell::Empty,
        Data::Int(v) => Cell::I(*v),
        Data::Float(v) => Cell::F(*v),
        Data::String(s) => Cell::S(s.clone()),
        Data::Bool(b) => Cell::B(*b),
        Data::Error(e) => Cell::Err(e.to_string()),
        Data::DateTime(xdt) => {
            if xdt.is_duration() {
                Cell::Dur(
                    xdt.as_duration()
                        .map(format_duration)
                        .unwrap_or_else(|| xdt.as_f64().to_string()),
                )
            } else {
                match xdt.as_datetime() {
                    Some(dt) if dt.time() == chrono::NaiveTime::MIN => {
                        Cell::D(dt.format("%Y-%m-%d").to_string())
                    }
                    Some(dt) => {
                        let base = dt.format("%Y-%m-%dT%H:%M:%S").to_string();
                        Cell::Dt(if dt.nanosecond() == 0 {
                            base
                        } else {
                            format!("{base}.{:03}", dt.nanosecond() / 1_000_000)
                        })
                    }
                    None => Cell::F(xdt.as_f64()),
                }
            }
        }
        // ISO 字符串变体(xlsx 手写公式缓存等场景):原样透传
        Data::DateTimeIso(s) => Cell::Dt(s.clone()),
        Data::DurationIso(s) => Cell::Dur(s.clone()),
    }
}

/// 时长格式化:总秒数 → [H]H:MM:SS(小时可超 24,与 Excel [hh]:mm:ss 一致)
fn format_duration(td: chrono::Duration) -> String {
    let secs = td.num_seconds().max(0);
    format!(
        "{:02}:{:02}:{:02}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    )
}

/// 工作表摘要。只含表名与隐藏标记——行列数不在 info 阶段取(calamine 0.39 无轻量
/// dimension 接口,要 parse 整表才知;尺寸随 sheet_read 首窗返回,前端懒填充页签徽章)。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetMeta {
    pub name: String,
    pub hidden: bool,
}

/// 工作簿信息（v0.56 起也覆盖 csv/tsv/tab 分隔文本）
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetInfo {
    /// xlsx | xls | xlsb | ods | csv | tsv
    pub format: String,
    pub sheets: Vec<SheetMeta>,
    /// 分隔文本实际采用的解码（UTF-8 / GBK / UTF-16LE …）；二进制工作簿为 None
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encoding: Option<String>,
}

/// 行窗读取结果:cells 覆盖绝对行 [row_start, row_end) 与用区交集,列数封顶 max_cols。
/// start_row/start_col 是用区首行/首列(绝对坐标),前端行号/列字母由此起算。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetData {
    pub start_row: u32,
    pub start_col: u32,
    pub total_rows: u32,
    pub total_cols: u32,
    pub cells: Vec<Vec<Cell>>,
    /// 列被 max_cols 截断
    pub truncated: bool,
}

/// 全量搜索命中(绝对单元格坐标,0 起;row/col 与 sheet_read 的 startRow/startCol 同口径)
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSearchHit {
    pub sheet: String,
    pub hidden: bool,
    pub row: u32,
    pub col: u32,
    pub value: String,
}

/// 全量搜索结果。budget_exceeded = 解析前估算超限,此时未做任何解析、hits 为空。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSearchResult {
    pub hits: Vec<SheetSearchHit>,
    /// 命中总数(不受 hits 收集上限影响)
    pub total_hits: u64,
    /// hits 被 max_hits 截断
    pub truncated: bool,
    pub budget_exceeded: bool,
    /// 解析前的工作簿内存估算(解压后 XML 字节数;xls/分隔文本按体积折算)
    pub estimated_bytes: u64,
    /// 工作表实际列数超过搜索列上限(仅搜前 SEARCH_MAX_COLS 列)
    pub column_truncated: bool,
}

fn open_book(path: &Path) -> Result<Sheets<BufReader<std::fs::File>>, String> {
    open_workbook_auto(path).map_err(|e| format!("SHEET_OPEN|{e}"))
}

/// 单元格展示文本:与前端 SheetView.cellText 同口径(布尔 TRUE/FALSE、日期时间 T→空格)。
fn cell_display_text(cell: &Cell) -> String {
    match cell {
        Cell::Empty => String::new(),
        Cell::S(s) => s.clone(),
        Cell::I(v) => v.to_string(),
        Cell::F(v) => v.to_string(),
        Cell::B(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        Cell::Dt(v) => v.replace('T', " "),
        Cell::D(v) | Cell::Tm(v) | Cell::Dur(v) | Cell::Err(v) => v.clone(),
    }
}

/// 解析前内存估算:zip 系读中央目录的 uncompressed size(不解析、不解压);
/// 当前表取「最大单表 + 共享字符串」上界,全表取总和。xls/分隔文本按文件体积折算。
fn estimate_parse_bytes(p: &Path, ext: &str, all_sheets: bool) -> u64 {
    let file_len = || std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let zip_estimate = |sheet_prefix: &[&str], shared_prefixes: &[&str]| -> Option<u64> {
        let file = std::fs::File::open(p).ok()?;
        let mut archive = zip::ZipArchive::new(file).ok()?;
        let mut sheets: Vec<u64> = Vec::new();
        let mut shared = 0u64;
        for i in 0..archive.len() {
            let Ok(entry) = archive.by_index_raw(i) else {
                continue;
            };
            let Ok(name) = entry.name() else {
                continue;
            };
            let size = entry.size();
            if sheet_prefix.iter().any(|prefix| name.starts_with(prefix)) {
                sheets.push(size);
            } else if shared_prefixes.iter().any(|prefix| name.starts_with(prefix)) {
                shared = shared.saturating_add(size);
            }
        }
        if sheets.is_empty() {
            return None;
        }
        let sheet_bytes = if all_sheets {
            sheets.iter().copied().sum::<u64>()
        } else {
            sheets.iter().copied().max().unwrap_or(0)
        };
        Some(sheet_bytes.saturating_add(shared))
    };
    match ext {
        "xlsx" | "xlsm" | "xlsb" => zip_estimate(&["xl/worksheets/"], &["xl/sharedStrings"])
            .unwrap_or_else(|| file_len().saturating_mul(12)),
        "ods" => zip_estimate(&["content.xml"], &[])
            .unwrap_or_else(|| file_len().saturating_mul(12)),
        "xls" => file_len().saturating_mul(4),
        _ => file_len().saturating_mul(2),
    }
}

/// 全量搜索(阻塞体)。scope = "current" 只搜指定工作表,"all" 搜全部工作表(含隐藏表)。
/// 两者都扫描整表全部行、前 SEARCH_MAX_COLS 列;预算超限直接返回(不解析)。
fn sheet_search_blocking(
    path: String,
    sheet: Option<String>,
    scope: Option<String>,
    query: String,
    max_hits: Option<u32>,
    budget_bytes: Option<u64>,
) -> Result<Option<SheetSearchResult>, String> {
    let p = Path::new(&path);
    if !p.is_absolute() {
        return Ok(None);
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let all_sheets = match scope.as_deref().unwrap_or("current") {
        "all" => true,
        "current" => false,
        other => return Err(format!("SHEET_SCOPE|未知搜索范围: {other}")),
    };
    let query_trimmed = query.trim();
    if query_trimmed.is_empty() {
        return Err("SHEET_QUERY|搜索词不能为空".into());
    }
    let q_lower = query_trimmed.to_lowercase();
    let max_hits = max_hits
        .unwrap_or(SEARCH_DEFAULT_MAX_HITS)
        .clamp(1, SEARCH_ABS_MAX_HITS) as usize;
    let budget = budget_bytes.unwrap_or(0);

    // 分隔文本:先用缓存/体积估算,超预算不加载;否则复用缓存整表扫描。
    if let Some((format, _)) = delimited_format(&ext) {
        return delimited_search_blocking(
            p,
            format,
            all_sheets,
            sheet.as_deref(),
            &q_lower,
            max_hits,
            budget,
        );
    }
    let Some(_format) = sheet_format(&ext) else {
        return Ok(None);
    };
    let meta = std::fs::metadata(p).map_err(|e| format!("SHEET_OPEN|读取失败: {e}"))?;
    if !meta.is_file() {
        return Err("NOT_FILE|路径不是常规文件".into());
    }
    if meta.len() > MAX_SHEET_BYTES {
        return Err(format!(
            "SHEET_TOO_LARGE|表格超过 {}MB 上限",
            MAX_SHEET_BYTES / 1024 / 1024
        ));
    }

    let estimated_bytes = estimate_parse_bytes(p, &ext, all_sheets);
    if budget > 0 && estimated_bytes > budget {
        return Ok(Some(SheetSearchResult {
            hits: Vec::new(),
            total_hits: 0,
            truncated: false,
            budget_exceeded: true,
            estimated_bytes,
            column_truncated: false,
        }));
    }

    let mut book = open_book(p)?;
    let metas: Vec<(String, bool)> = book
        .sheets_metadata()
        .iter()
        .map(|s| (s.name.clone(), s.visible != SheetVisible::Visible))
        .collect();
    let targets: Vec<(String, bool)> = if all_sheets {
        metas
    } else {
        let wanted = sheet
            .as_deref()
            .ok_or_else(|| "SHEET_NOT_FOUND|缺少工作表名".to_string())?;
        match metas.into_iter().find(|(name, _)| name == wanted) {
            Some(hit) => vec![hit],
            None => return Err(format!("SHEET_NOT_FOUND|工作表 {wanted} 不存在")),
        }
    };

    let mut hits: Vec<SheetSearchHit> = Vec::new();
    let mut total_hits: u64 = 0;
    let mut column_truncated = false;
    for (name, hidden) in targets {
        // 单表解析失败不影响其余表(图表页等非表格工作表)
        let Ok(range) = book.worksheet_range(&name) else {
            continue;
        };
        let (Some(start), Some(end)) = (range.start(), range.end()) else {
            continue;
        };
        let total_cols = end.1.saturating_sub(start.1) + 1;
        if total_cols > SEARCH_MAX_COLS {
            column_truncated = true;
        }
        for (r, row) in range.rows().enumerate() {
            let abs_row = start.0.saturating_add(r as u32);
            for (c, data) in row.iter().enumerate() {
                if c as u32 >= SEARCH_MAX_COLS {
                    break;
                }
                let text = cell_display_text(&cell_of(data));
                if text.is_empty() || !text.to_lowercase().contains(&q_lower) {
                    continue;
                }
                total_hits += 1;
                if hits.len() < max_hits {
                    hits.push(SheetSearchHit {
                        sheet: name.clone(),
                        hidden,
                        row: abs_row,
                        col: start.1.saturating_add(c as u32),
                        value: text,
                    });
                }
            }
        }
    }
    Ok(Some(SheetSearchResult {
        truncated: total_hits > hits.len() as u64,
        hits,
        total_hits,
        budget_exceeded: false,
        estimated_bytes,
        column_truncated,
    }))
}

/// 分隔文本全量搜索:缓存命中直接用解码文本;未命中先按体积估算,超预算不读文件。
fn delimited_search_blocking(
    p: &Path,
    format: &str,
    all_sheets: bool,
    sheet: Option<&str>,
    q_lower: &str,
    max_hits: usize,
    budget: u64,
) -> Result<Option<SheetSearchResult>, String> {
    let meta = std::fs::metadata(p).map_err(|e| format!("SHEET_OPEN|读取失败: {e}"))?;
    if !meta.is_file() {
        return Err("NOT_FILE|路径不是常规文件".into());
    }
    let len = meta.len();
    if len > MAX_SHEET_BYTES {
        return Err(format!(
            "SHEET_TOO_LARGE|表格超过 {}MB 上限",
            MAX_SHEET_BYTES / 1024 / 1024
        ));
    }
    // 缓存命中用真实解码占用;未命中按文件体积 ×2 估算(解码 String + 行索引)。
    let modified = meta.modified().ok();
    let key = p.to_string_lossy().to_string();
    let estimated_bytes = match delimited_cache_get(&key, modified, len) {
        Some(entry) => entry.approx_bytes() as u64,
        None => len.saturating_mul(2),
    };
    if budget > 0 && estimated_bytes > budget {
        return Ok(Some(SheetSearchResult {
            hits: Vec::new(),
            total_hits: 0,
            truncated: false,
            budget_exceeded: true,
            estimated_bytes,
            column_truncated: false,
        }));
    }
    let entry = load_delimited(p)?;
    // 分隔文本只有一个伪工作表(文件 stem);全表与当前表等价。
    let name = delimited_sheet_name(p, format);
    if !all_sheets && sheet.is_some_and(|wanted| wanted != name) {
        return Err(format!(
            "SHEET_NOT_FOUND|工作表 {} 不存在",
            sheet.unwrap_or("")
        ));
    }
    let mut hits: Vec<SheetSearchHit> = Vec::new();
    let mut total_hits: u64 = 0;
    let mut column_truncated = false;
    let bytes = entry.text.as_bytes();
    let mut i = 0usize;
    let mut row = 0u32;
    while i < bytes.len() {
        let (next, fields) = parse_record_fields(&entry.text, i, entry.delimiter);
        if next <= i {
            break;
        }
        if fields.len() > SEARCH_MAX_COLS as usize {
            column_truncated = true;
        }
        for (c, field) in fields.iter().take(SEARCH_MAX_COLS as usize).enumerate() {
            if field.is_empty() || !field.to_lowercase().contains(q_lower) {
                continue;
            }
            total_hits += 1;
            if hits.len() < max_hits {
                hits.push(SheetSearchHit {
                    sheet: name.clone(),
                    hidden: false,
                    row,
                    col: c as u32,
                    value: field.clone(),
                });
            }
        }
        i = next;
        row += 1;
    }
    Ok(Some(SheetSearchResult {
        truncated: total_hits > hits.len() as u64,
        hits,
        total_hits,
        budget_exceeded: false,
        estimated_bytes,
        column_truncated,
    }))
}

/// sheet_info 阻塞体:守卫(绝对路径/常规文件/大小上限)→ 逐表 dimension。
fn sheet_info_blocking(path: String) -> Result<Option<SheetInfo>, String> {
    let p = Path::new(&path);
    if !p.is_absolute() {
        return Ok(None);
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if let Some((format, _)) = delimited_format(&ext) {
        return delimited_info_blocking(p, format);
    }
    let Some(format) = sheet_format(&ext) else {
        return Ok(None);
    };
    let meta = std::fs::metadata(p).map_err(|e| format!("SHEET_OPEN|读取失败: {e}"))?;
    if !meta.is_file() {
        return Err("NOT_FILE|路径不是常规文件".into());
    }
    if meta.len() > MAX_SHEET_BYTES {
        return Err(format!(
            "SHEET_TOO_LARGE|表格超过 {}MB 上限",
            MAX_SHEET_BYTES / 1024 / 1024
        ));
    }
    let mut book = open_book(p)?;
    let sheets = book
        .sheets_metadata()
        .iter()
        .map(|sheet| SheetMeta {
            name: sheet.name.clone(),
            hidden: sheet.visible != SheetVisible::Visible,
        })
        .collect();
    Ok(Some(SheetInfo {
        format: format.to_string(),
        sheets,
        encoding: None,
    }))
}

/// 分隔文本摘要：单个伪工作表（文件 stem），附带实际解码名（v0.56）。
fn delimited_info_blocking(p: &Path, format: &str) -> Result<Option<SheetInfo>, String> {
    // 解码 + 全文件扫描顺带预热缓存：随后 sheet_read 首窗直接复用。
    let entry = load_delimited(p)?;
    Ok(Some(SheetInfo {
        format: format.to_string(),
        sheets: vec![SheetMeta {
            name: delimited_sheet_name(p, format),
            hidden: false,
        }],
        encoding: Some(entry.encoding.to_string()),
    }))
}

/// 分隔文本按行窗读取：全文件扫描得到总行数/最大列数，跳过前置记录，只解析命中窗口。
/// 所有行补齐到窗口列宽（短行补空单元），避免首行偏短时 CSS 网格错位。
fn delimited_read_blocking(
    p: &Path,
    row_start: u32,
    row_end: u32,
    max_cols: u32,
) -> Result<Option<SheetData>, String> {
    let entry = load_delimited(p)?;
    let requested = max_cols.clamp(1, MAX_WINDOW_COLS) as usize;
    let c_hi = entry.max_cols.min(requested);
    let truncated = entry.max_cols > requested;
    let start = row_start as usize;
    let end = row_start.saturating_add(MAX_WINDOW_ROWS - 1).min(row_end) as usize;

    let bytes = entry.text.as_bytes();
    // 先跳到最近的行索引块（每 500 行），再最多回扫 499 行到目标窗口。
    let (mut i, mut row) = if start < entry.total_rows {
        match entry.row_offsets.get(start / ROW_INDEX_BLOCK) {
            Some(&off) => (off as usize, (start / ROW_INDEX_BLOCK) * ROW_INDEX_BLOCK),
            None => (0usize, 0usize),
        }
    } else {
        (bytes.len(), start)
    };
    while row < start && i < bytes.len() {
        let (next, _) = scan_record(bytes, i, entry.delimiter);
        if next <= i {
            break;
        }
        i = next;
        row += 1;
    }

    let mut cells: Vec<Vec<Cell>> = Vec::new();
    while row <= end && i < bytes.len() {
        let (next, mut fields) = parse_record_fields(&entry.text, i, entry.delimiter);
        if next <= i {
            break;
        }
        fields.truncate(c_hi);
        let mut row_cells: Vec<Cell> = fields
            .into_iter()
            .map(|s| {
                if s.is_empty() {
                    Cell::Empty
                } else {
                    Cell::S(s)
                }
            })
            .collect();
        row_cells.resize(c_hi, Cell::Empty);
        cells.push(row_cells);
        i = next;
        row += 1;
    }

    Ok(Some(SheetData {
        start_row: 0,
        start_col: 0,
        total_rows: entry.total_rows.min(u32::MAX as usize) as u32,
        total_cols: entry.max_cols.min(u32::MAX as usize) as u32,
        cells,
        truncated,
    }))
}

/// sheet_read 阻塞体:打开工作簿 → 取整表 Range → 切行窗。
fn sheet_read_blocking(
    path: String,
    sheet: String,
    row_start: u32,
    row_end: u32,
    max_cols: u32,
) -> Result<Option<SheetData>, String> {
    let p = Path::new(&path);
    if !p.is_absolute() {
        return Ok(None);
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if delimited_format(&ext).is_some() {
        return delimited_read_blocking(p, row_start, row_end, max_cols);
    }
    if sheet_format(&ext).is_none() {
        return Ok(None);
    }
    let meta = std::fs::metadata(p).map_err(|e| format!("SHEET_OPEN|读取失败: {e}"))?;
    if !meta.is_file() {
        return Err("NOT_FILE|路径不是常规文件".into());
    }
    if meta.len() > MAX_SHEET_BYTES {
        return Err(format!(
            "SHEET_TOO_LARGE|表格超过 {}MB 上限",
            MAX_SHEET_BYTES / 1024 / 1024
        ));
    }
    let mut book = open_book(p)?;
    // 表名先验(廉价):区分「表不存在」与「解析失败」
    if !book.sheet_names().iter().any(|name| name == &sheet) {
        return Err(format!("SHEET_NOT_FOUND|工作表 {sheet} 不存在"));
    }
    // 用区整体:Range 端点为含端闭区间;空表(start/end 为 None)→ 零尺寸
    let range = book
        .worksheet_range(&sheet)
        .map_err(|e| format!("SHEET_PARSE|{e}"))?;
    let (start, end) = match (range.start(), range.end()) {
        (Some(s), Some(e)) => (s, e),
        _ => {
            return Ok(Some(SheetData {
                start_row: 0,
                start_col: 0,
                total_rows: 0,
                total_cols: 0,
                cells: Vec::new(),
                truncated: false,
            }));
        }
    };

    // 行窗夹到用区内;行数/列数防御性封顶
    let r_lo = row_start.max(start.0);
    let r_hi = row_end
        .min(row_start.saturating_add(MAX_WINDOW_ROWS - 1))
        .min(end.0);
    let max_cols = max_cols.clamp(1, MAX_WINDOW_COLS);
    let c_hi = start.1.saturating_add(max_cols - 1).min(end.1);
    let truncated = c_hi < end.1;

    let win = range.range((r_lo, start.1), (r_hi, c_hi));
    let cells: Vec<Vec<Cell>> = win
        .rows()
        .map(|row| row.iter().map(cell_of).collect())
        .collect();
    Ok(Some(SheetData {
        start_row: start.0,
        start_col: start.1,
        total_rows: end.0.saturating_sub(start.0) + 1,
        total_cols: end.1.saturating_sub(start.1) + 1,
        cells,
        truncated,
    }))
}

/// 工作簿摘要(表名/隐藏/行列数)。非本地绝对路径 / 不支持的扩展名 → Ok(None)。
#[tauri::command]
pub async fn sheet_info(path: String) -> Result<Option<SheetInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || sheet_info_blocking(path))
        .await
        .map_err(|e| format!("表格任务失败: {e}"))?
}

/// 按行窗读取工作表内容。row_start/row_end 为绝对行号(0 起,含端)。列数按 max_cols 封顶。
#[tauri::command]
pub async fn sheet_read(
    path: String,
    sheet: String,
    row_start: u32,
    row_end: u32,
    max_cols: u32,
) -> Result<Option<SheetData>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sheet_read_blocking(path, sheet, row_start, row_end, max_cols)
    })
    .await
    .map_err(|e| format!("表格任务失败: {e}"))?
}

/// 全量搜索(v0.63):scope = current(指定工作表) / all(全部工作表,含隐藏表)。
/// 扫描整表全部行、前 256 列;budget_bytes > 0 时解析前估算超限直接返回(不解析)。
#[tauri::command]
pub async fn sheet_search(
    path: String,
    sheet: Option<String>,
    scope: Option<String>,
    query: String,
    max_hits: Option<u32>,
    budget_bytes: Option<u64>,
) -> Result<Option<SheetSearchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sheet_search_blocking(path, sheet, scope, query, max_hits, budget_bytes)
    })
    .await
    .map_err(|e| format!("表格任务失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;
    use std::path::PathBuf;

    /// Excel 序列日期 → (日期序列, ISO 文本);epoch = 1899-12-30。
    fn serial_date(y: i32, m: u32, d: u32) -> i64 {
        let date = chrono::NaiveDate::from_ymd_opt(y, m, d).unwrap();
        (date - chrono::NaiveDate::from_ymd_opt(1899, 12, 30).unwrap()).num_days()
    }

    /// 手拼最小 xlsx(仅表内容,无共享字符串表):覆盖 s/i/f/b/d/dt/dur/err/空/多行串/中文表名。
    /// 样式表:xim xf1 = 内建日期 numFmt 14,xf2 = 自定义 [hh]:mm:ss(时长判别)。
    fn write_fixture_xlsx(path: &PathBuf) {
        use zip::ZipWriter;
        let file = std::fs::File::create(path).unwrap();
        let mut w = ZipWriter::new(file);
        let opts: zip::write::SimpleFileOptions = Default::default();
        let mut entry = |w: &mut ZipWriter<_>, name: &str, body: &str| {
            w.start_file(name, opts).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        };
        entry(
            &mut w,
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"#,
        );
        entry(
            &mut w,
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#,
        );
        entry(
            &mut w,
            "xl/workbook.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets>
</workbook>"#,
        );
        entry(
            &mut w,
            "xl/_rels/workbook.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"#,
        );
        entry(
            &mut w,
            "xl/styles.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="[hh]:mm:ss"/></numFmts>
<fonts count="1"><font/></fonts>
<fills count="1"><fill/></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="3"><xf/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>
</styleSheet>"#,
        );
        // 内容:3 行 × 5 列(A..E)
        // 行1 表头(inlineStr 中文);行2: 串/浮点/日期/布尔/多行串;行3: 串/整数/正午日期时间/错误/时长33h
        let d1 = serial_date(2026, 12, 1);
        let d2 = serial_date(2026, 12, 2);
        let sheet1 = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:E3"/>
<sheetData>
<row r="1">
<c r="A1" t="inlineStr"><is><t>订单号</t></is></c>
<c r="B1" t="inlineStr"><is><t>金额</t></is></c>
<c r="C1" t="inlineStr"><is><t>下单日期</t></is></c>
<c r="D1" t="inlineStr"><is><t>已付</t></is></c>
<c r="E1" t="inlineStr"><is><t>备注</t></is></c>
</row>
<row r="2">
<c r="A2" t="inlineStr"><is><t>SO-001</t></is></c>
<c r="B2"><v>1234.5</v></c>
<c r="C2" s="1"><v>{d1}</v></c>
<c r="D2" t="b"><v>1</v></c>
<c r="E2" t="inlineStr"><is><t xml:space="preserve">l1
l2</t></is></c>
</row>
<row r="3">
<c r="A3" t="inlineStr"><is><t>SO-002</t></is></c>
<c r="B3"><v>980</v></c>
<c r="C3" s="1"><v>{d2}.5</v></c>
<c r="D3" t="e"><v>#REF!</v></c>
<c r="E3" s="2"><v>1.375</v></c>
</row>
</sheetData>
</worksheet>"#
        );
        entry(&mut w, "xl/worksheets/sheet1.xml", &sheet1);
        w.finish().unwrap();
    }

    fn fixture_path(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("rdir-sheet-test-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("demo.xlsx");
        write_fixture_xlsx(&p);
        p
    }

    /// 双工作表夹具（第二表隐藏）：用于全量搜索的 current / all 两档与隐藏表标记。
    fn write_fixture_multi_xlsx(path: &PathBuf) {
        use zip::ZipWriter;
        let file = std::fs::File::create(path).unwrap();
        let mut w = ZipWriter::new(file);
        let opts: zip::write::SimpleFileOptions = Default::default();
        let mut entry = |w: &mut ZipWriter<_>, name: &str, body: &str| {
            w.start_file(name, opts).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        };
        entry(
            &mut w,
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>"#,
        );
        entry(
            &mut w,
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#,
        );
        entry(
            &mut w,
            "xl/workbook.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="可见" sheetId="1" r:id="rId1"/><sheet name="隐藏" sheetId="2" state="hidden" r:id="rId2"/></sheets>
</workbook>"#,
        );
        entry(
            &mut w,
            "xl/_rels/workbook.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>"#,
        );
        entry(
            &mut w,
            "xl/worksheets/sheet1.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:B2"/>
<sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>SO-001</t></is></c><c r="B1"><v>100</v></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>hello世界</t></is></c></row>
</sheetData>
</worksheet>"#,
        );
        entry(
            &mut w,
            "xl/worksheets/sheet2.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:B2"/>
<sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>SO-001 隐藏</t></is></c><c r="B1"><v>200</v></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>HELLO世界</t></is></c></row>
</sheetData>
</worksheet>"#,
        );
        w.finish().unwrap();
    }

    fn fixture_multi_path(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("rdir-sheet-test-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("multi.xlsx");
        write_fixture_multi_xlsx(&p);
        p
    }

    #[test]
    fn sheet_info_reports_meta() {
        let p = fixture_path("info");
        let info = sheet_info_blocking(p.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert_eq!(info.format, "xlsx");
        assert_eq!(info.sheets.len(), 1);
        let s = &info.sheets[0];
        assert_eq!(s.name, "数据");
        assert!(!s.hidden);
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_read_typed_cells() {
        let p = fixture_path("typed");
        let data = sheet_read_blocking(p.to_string_lossy().to_string(), "数据".into(), 0, 100, 512)
            .unwrap()
            .unwrap();
        assert_eq!((data.start_row, data.start_col), (0, 0));
        assert_eq!((data.total_rows, data.total_cols), (3, 5));
        assert!(!data.truncated);
        let r1 = &data.cells[0];
        assert_eq!(r1[0], Cell::S("订单号".into()));
        assert_eq!(r1[4], Cell::S("备注".into()));
        let r2 = &data.cells[1];
        assert_eq!(r2[0], Cell::S("SO-001".into()));
        assert_eq!(r2[1], Cell::F(1234.5));
        assert_eq!(r2[2], Cell::D("2026-12-01".into()));
        assert_eq!(r2[3], Cell::B(true));
        assert_eq!(r2[4], Cell::S("l1\nl2".into()));
        let r3 = &data.cells[2];
        assert_eq!(r3[0], Cell::S("SO-002".into()));
        // calamine 对 xlsx 数值单元一律出 Float(Int 变体只在 xls 等场景出现)
        assert_eq!(r3[1], Cell::F(980.0));
        assert_eq!(r3[2], Cell::Dt("2026-12-02T12:00:00".into()));
        assert_eq!(r3[3], Cell::Err("#REF!".into()));
        assert_eq!(r3[4], Cell::Dur("33:00:00".into()));
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_read_window_and_col_cap() {
        let p = fixture_path("window");
        // 只取第 2~3 行(绝对行 1..=2),列封顶 2
        let data = sheet_read_blocking(p.to_string_lossy().to_string(), "数据".into(), 1, 2, 2)
            .unwrap()
            .unwrap();
        assert_eq!(data.cells.len(), 2);
        assert_eq!(data.cells[0][0], Cell::S("SO-001".into()));
        assert_eq!(data.total_cols, 5);
        assert!(data.truncated);
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn unsupported_and_invalid_inputs() {
        let dir = std::env::temp_dir().join(format!("rdir-sheet-test-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // 不支持的扩展名 → Ok(None)
        let txt = dir.join("a.txt");
        std::fs::write(&txt, b"hi").unwrap();
        assert!(sheet_info_blocking(txt.to_string_lossy().to_string())
            .unwrap()
            .is_none());
        assert!(
            sheet_read_blocking(txt.to_string_lossy().to_string(), "s".into(), 0, 9, 16)
                .unwrap()
                .is_none()
        );
        // 相对路径 → Ok(None)
        assert!(sheet_info_blocking("relative/demo.xlsx".into())
            .unwrap()
            .is_none());
        // 表名不存在 → SHEET_NOT_FOUND
        let p = fixture_path("bad");
        let err = sheet_read_blocking(p.to_string_lossy().to_string(), "不存在".into(), 0, 9, 16)
            .unwrap_err();
        assert!(err.starts_with("SHEET_NOT_FOUND|"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    /// 分隔文本夹具：独立临时目录 + 原始字节（便于构造 GBK）。
    fn fixture_text(tag: &str, name: &str, bytes: &[u8]) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("rdir-text-sheet-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn csv_utf8_quotes_crlf_and_info() {
        let text = "姓名,金额,备注\r\n张三,1234.50,\"含,逗号\"\r\n李四,980,\"第一行\n第二行\"\r\n";
        let p = fixture_text("csv-utf8", "员工.csv", text.as_bytes());
        let info = sheet_info_blocking(p.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert_eq!(info.format, "csv");
        assert_eq!(info.encoding.as_deref(), Some("UTF-8"));
        assert_eq!(info.sheets.len(), 1);
        assert_eq!(info.sheets[0].name, "员工");

        let data = sheet_read_blocking(p.to_string_lossy().to_string(), "员工".into(), 0, 499, 256)
            .unwrap()
            .unwrap();
        assert_eq!((data.total_rows, data.total_cols), (3, 3));
        assert!(!data.truncated);
        assert_eq!(
            data.cells[0],
            vec![
                Cell::S("姓名".into()),
                Cell::S("金额".into()),
                Cell::S("备注".into())
            ]
        );
        assert_eq!(
            data.cells[1],
            vec![
                Cell::S("张三".into()),
                Cell::S("1234.50".into()),
                Cell::S("含,逗号".into())
            ]
        );
        // 引号内换行保留为单元格内容
        assert_eq!(data.cells[2][2], Cell::S("第一行\n第二行".into()));
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn csv_gbk_fallback_and_semicolon_sniff() {
        let (bytes, _, _) = encoding_rs::GBK.encode("名称;数值\n中文;1\n");
        let p = fixture_text("csv-gbk", "gbk.csv", &bytes);
        let info = sheet_info_blocking(p.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert_eq!(info.encoding.as_deref(), Some("GBK"));
        let data = sheet_read_blocking(p.to_string_lossy().to_string(), "gbk".into(), 0, 9, 16)
            .unwrap()
            .unwrap();
        assert_eq!((data.total_rows, data.total_cols), (2, 2));
        assert_eq!(data.cells[0][0], Cell::S("名称".into()));
        assert_eq!(data.cells[1][0], Cell::S("中文".into()));
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn csv_window_pad_leading_zeros_and_tsv() {
        // 首行 2 列、后续出现 3 列：所有行补齐到 3 列；编号保留前导零
        let p = fixture_text("csv-pad", "pad.csv", b"a,b\n1,00123\n4,5,6\n");
        let data = sheet_read_blocking(p.to_string_lossy().to_string(), "pad".into(), 1, 2, 16)
            .unwrap()
            .unwrap();
        assert_eq!((data.total_rows, data.total_cols), (3, 3));
        assert_eq!(data.cells.len(), 2);
        assert_eq!(
            data.cells[0],
            vec![Cell::S("1".into()), Cell::S("00123".into()), Cell::Empty]
        );
        assert_eq!(data.cells[1].len(), 3);
        std::fs::remove_dir_all(p.parent().unwrap()).ok();

        // .tsv 固定 Tab：字段里的逗号不参与分列
        let p = fixture_text("tsv-fixed", "fixed.tsv", b"a\tb\tc\n1,5\t2\t3\n");
        let data = sheet_read_blocking(p.to_string_lossy().to_string(), "fixed".into(), 0, 9, 16)
            .unwrap()
            .unwrap();
        assert_eq!(data.total_cols, 3);
        assert_eq!(data.cells[1][0], Cell::S("1,5".into()));
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn csv_block_index_windows_and_cache_invalidation() {
        let mut text = String::from("id,val\n");
        for i in 0..1205 {
            text.push_str(&format!("R{i},{i}\n"));
        }
        let p = fixture_text("csv-index", "index.csv", text.as_bytes());
        let path = p.to_string_lossy().to_string();

        // 精确块边界（1000 = 2×500）：直接跳到块偏移，首行应是 R999
        let data = sheet_read_blocking(path.clone(), "index".into(), 1000, 1499, 16)
            .unwrap()
            .unwrap();
        assert_eq!((data.total_rows, data.total_cols), (1206, 2));
        assert_eq!(data.cells.len(), 206);
        assert_eq!(data.cells[0][0], Cell::S("R999".into()));

        // 块内回扫（750 = 500 + 250）：行号仍按绝对坐标
        let mid = sheet_read_blocking(path.clone(), "index".into(), 750, 760, 16)
            .unwrap()
            .unwrap();
        assert_eq!(mid.cells[0][0], Cell::S("R749".into()));
        assert_eq!(mid.cells.len(), 11);

        // 改写文件（长度变化）→ 缓存键失效，重读新内容
        std::fs::write(&p, b"id,val\nNEW,1\n").unwrap();
        let fresh = sheet_read_blocking(path, "index".into(), 0, 9, 16)
            .unwrap()
            .unwrap();
        assert_eq!(fresh.total_rows, 2);
        assert_eq!(fresh.cells[1][0], Cell::S("NEW".into()));
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_search_current_scope_and_case() {
        let p = fixture_multi_path("search-current");
        let path = p.to_string_lossy().to_string();

        // 当前表 + 大小写不敏感：只命中「可见」表
        let r = sheet_search_blocking(
            path.clone(),
            Some("可见".into()),
            Some("current".into()),
            "so-001".into(),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert!(!r.budget_exceeded);
        assert_eq!(r.total_hits, 1);
        assert_eq!(r.hits.len(), 1);
        assert_eq!(r.hits[0].sheet, "可见");
        assert!(!r.hits[0].hidden);
        assert_eq!((r.hits[0].row, r.hits[0].col), (0, 0));
        assert_eq!(r.hits[0].value, "SO-001");

        // 数字按展示文本匹配（100.0 不会出现，cell_display_text 走 Float to_string）
        let r2 = sheet_search_blocking(
            path.clone(),
            Some("可见".into()),
            Some("current".into()),
            "100".into(),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(r2.total_hits, 1);
        assert_eq!((r2.hits[0].row, r2.hits[0].col), (0, 1));

        // 表名不存在 → SHEET_NOT_FOUND
        let err = sheet_search_blocking(
            path,
            Some("不存在".into()),
            Some("current".into()),
            "x".into(),
            None,
            None,
        )
        .unwrap_err();
        assert!(err.starts_with("SHEET_NOT_FOUND|"), "{err}");
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_search_datetime_and_boolean_display_text() {
        let p = fixture_path("search-display");
        let path = p.to_string_lossy().to_string();
        // 日期时间按展示口径（T → 空格）匹配；布尔 TRUE/FALSE
        let dt = sheet_search_blocking(
            path.clone(),
            Some("数据".into()),
            Some("current".into()),
            "2026-12-02 12:00".into(),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(dt.total_hits, 1, "{:?}", dt.hits);
        assert_eq!((dt.hits[0].row, dt.hits[0].col), (2, 2));
        assert_eq!(dt.hits[0].value, "2026-12-02 12:00:00");
        let bool_hit = sheet_search_blocking(
            path,
            Some("数据".into()),
            Some("current".into()),
            "true".into(),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(bool_hit.total_hits, 1);
        assert_eq!(bool_hit.hits[0].value, "TRUE");
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_search_all_scope_includes_hidden() {
        let p = fixture_multi_path("search-all");
        let path = p.to_string_lossy().to_string();
        let r = sheet_search_blocking(
            path,
            None,
            Some("all".into()),
            "so-001".into(),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(r.total_hits, 2);
        let hidden_hit = r.hits.iter().find(|h| h.hidden).expect("隐藏表命中缺失");
        assert_eq!(hidden_hit.sheet, "隐藏");
        assert!(hidden_hit.value.contains("隐藏"));
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_search_budget_and_hit_truncation() {
        let p = fixture_multi_path("search-budget");
        let path = p.to_string_lossy().to_string();

        // 预算 1 字节 → 解析前直接超限，不返回命中
        let r = sheet_search_blocking(
            path.clone(),
            Some("可见".into()),
            Some("current".into()),
            "hello".into(),
            None,
            Some(1),
        )
        .unwrap()
        .unwrap();
        assert!(r.budget_exceeded);
        assert_eq!(r.total_hits, 0);
        assert!(r.hits.is_empty());
        assert!(r.estimated_bytes > 1);

        // 命中收集上限 1：total_hits 仍为 2（两表各一处），hits 只留 1 条
        let r2 = sheet_search_blocking(
            path,
            None,
            Some("all".into()),
            "hello".into(),
            Some(1),
            None,
        )
        .unwrap()
        .unwrap();
        assert!(!r2.budget_exceeded);
        assert_eq!(r2.total_hits, 2);
        assert_eq!(r2.hits.len(), 1);
        assert!(r2.truncated);
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_search_delimited_scope() {
        let p = fixture_text(
            "search-csv",
            "员工.csv",
            "姓名,部门\n张三,研发\n李四,财务\n".as_bytes(),
        );
        let path = p.to_string_lossy().to_string();
        let r = sheet_search_blocking(
            path.clone(),
            Some("员工".into()),
            Some("all".into()),
            "研发".into(),
            None,
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(r.total_hits, 1);
        assert_eq!(r.hits[0].sheet, "员工");
        assert_eq!((r.hits[0].row, r.hits[0].col), (1, 1));

        // 当前表名与伪表名（文件 stem）不符 → SHEET_NOT_FOUND
        let err = sheet_search_blocking(
            path,
            Some("其它".into()),
            Some("current".into()),
            "研发".into(),
            None,
            None,
        )
        .unwrap_err();
        assert!(err.starts_with("SHEET_NOT_FOUND|"), "{err}");
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }

    #[test]
    fn sheet_search_rejects_empty_query_and_bad_scope() {
        let p = fixture_multi_path("search-bad");
        let path = p.to_string_lossy().to_string();
        let err = sheet_search_blocking(
            path.clone(),
            Some("可见".into()),
            Some("current".into()),
            "   ".into(),
            None,
            None,
        )
        .unwrap_err();
        assert!(err.starts_with("SHEET_QUERY|"), "{err}");
        let err2 = sheet_search_blocking(
            path,
            None,
            Some("worksheet".into()),
            "x".into(),
            None,
            None,
        )
        .unwrap_err();
        assert!(err2.starts_with("SHEET_SCOPE|"), "{err2}");
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }
}
