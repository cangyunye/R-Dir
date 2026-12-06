//! 表格预览(v0.55):calamine 只读解析 xlsx/xlsm/xlsb/xls/ods,仅取表格内容。
//!
//! 不解析样式/公式链/图表;单元格以 {t, v} 标签对返回
//! (t ∈ empty|s|i|f|b|d|dt|tm|dur|err,与前端 sheet-serialize.ts 的 SheetCell 一致),
//! 日期/时长经 chrono 特性转 ISO 文本;错误值映射 Excel 风格(#REF! 等)。
//! 日期 vs 日期时间的区分:Excel 只有序列数,无法从值本身区分——时间部分为零按纯日期(d)处理。
//! 大表守卫:文件 ≤ 100MB;sheet_read 按行窗分页(单窗 ≤ 2000 行),列数封顶 max_cols(≤ 512)。
//! 路由约定:非本地绝对路径 / 不支持的扩展名 → Ok(None)(numbers 是 Apple 格式,不支持,前端走 doc 卡)。

use calamine::{open_workbook_auto, Data, Reader, SheetVisible, Sheets};
use chrono::Timelike as _;
use serde::Serialize;
use std::io::BufReader;
use std::path::Path;

/// 表格文件大小上限:calamine 把工作簿整体读入内存,100MB 是防御上限(前端 50MB 预守卫)。
const MAX_SHEET_BYTES: u64 = 100 * 1024 * 1024;
/// 单窗行数上限(防御性,前端正常按 500 行分页)
const MAX_WINDOW_ROWS: u32 = 2000;
/// 单次返回列数上限
const MAX_WINDOW_COLS: u32 = 512;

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
    format!("{:02}:{:02}:{:02}", secs / 3600, (secs % 3600) / 60, secs % 60)
}

/// 工作表摘要。只含表名与隐藏标记——行列数不在 info 阶段取(calamine 0.39 无轻量
/// dimension 接口,要 parse 整表才知;尺寸随 sheet_read 首窗返回,前端懒填充页签徽章)。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetMeta {
    pub name: String,
    pub hidden: bool,
}

/// 工作簿信息
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetInfo {
    /// xlsx | xls | xlsb | ods
    pub format: String,
    pub sheets: Vec<SheetMeta>,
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

fn open_book(path: &Path) -> Result<Sheets<BufReader<std::fs::File>>, String> {
    open_workbook_auto(path).map_err(|e| format!("SHEET_OPEN|{e}"))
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
    let r_hi = row_end.min(row_start.saturating_add(MAX_WINDOW_ROWS - 1)).min(end.0);
    let max_cols = max_cols.clamp(1, MAX_WINDOW_COLS);
    let c_hi = start.1.saturating_add(max_cols - 1).min(end.1);
    let truncated = c_hi < end.1;

    let win = range.range((r_lo, start.1), (r_hi, c_hi));
    let cells: Vec<Vec<Cell>> = win.rows().map(|row| row.iter().map(cell_of).collect()).collect();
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
    tauri::async_runtime::spawn_blocking(move || sheet_read_blocking(path, sheet, row_start, row_end, max_cols))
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
        let dir = std::env::temp_dir().join(format!("rdir-sheet-test-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("demo.xlsx");
        write_fixture_xlsx(&p);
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
        assert!(sheet_info_blocking(txt.to_string_lossy().to_string()).unwrap().is_none());
        assert!(sheet_read_blocking(txt.to_string_lossy().to_string(), "s".into(), 0, 9, 16)
            .unwrap()
            .is_none());
        // 相对路径 → Ok(None)
        assert!(sheet_info_blocking("relative/demo.xlsx".into()).unwrap().is_none());
        // 表名不存在 → SHEET_NOT_FOUND
        let p = fixture_path("bad");
        let err = sheet_read_blocking(p.to_string_lossy().to_string(), "不存在".into(), 0, 9, 16)
            .unwrap_err();
        assert!(err.starts_with("SHEET_NOT_FOUND|"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(p.parent().unwrap()).ok();
    }
}
