/**
 * xlsx 表格预览的序列化器(v0.55):把后端 sheet_preview 返回的类型化单元格
 * 序列化为 CSV / TSV / JSON / YAML / Markdown 五种文本,供预览右键「复制为」。
 *
 * CSV 采用「类型区分」约定(本次产品决策):字符串一律双引号包裹(内部引号翻倍),
 * 数字/布尔裸值,日期输出 ISO——复制结果肉眼可辨类型,且 Excel/数据库导入均兼容。
 * 日期在传输格式上是 ISO(YYYY-MM-DD / YYYY-MM-DDTHH:MM:SS),
 * CSV/TSV/MD 落地时把日期时间的 "T" 换成空格(Excel 粘贴更友好),JSON/YAML 保留 ISO。
 */

export type SheetCopyFormat = "csv" | "tsv" | "json" | "yaml" | "md" | "html";

/** 类型化单元格——与后端 sheet_preview.rs 的 Cell 标签对(tag="t", content="v")一致 */
export type SheetCell =
  | { t: "empty" }
  | { t: "s"; v: string }
  | { t: "i"; v: number }
  | { t: "f"; v: number }
  | { t: "b"; v: boolean }
  | { t: "d" | "dt" | "tm" | "dur" | "err"; v: string };

/** 待序列化的表格:header=null 表示无表头模式(JSON/YAML 出数组、MD 用列字母) */
export type SheetTable = { header: string[] | null; rows: SheetCell[][] };

/** Excel 列字母:0→A, 25→Z, 26→AA … */
export function colLabel(i: number): string {
  let s = "";
  let n = i;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

/** 表头名:首行单元格文本,空名/重名回退 Excel 列字母(保证 JSON/YAML 的 key 唯一非空) */
export function headerNames(firstRow: SheetCell[] | undefined, colCount: number, headerOn: boolean): string[] {
  if (!headerOn) return Array.from({ length: colCount }, (_, i) => colLabel(i));
  const names: string[] = [];
  const used = new Set<string>();
  for (let c = 0; c < colCount; c++) {
    const cell = firstRow?.[c];
    const raw = cell && cell.t === "s" ? cell.v.trim() : cell && cell.t !== "empty" ? String(cell.v).trim() : "";
    const name = raw && !used.has(raw) ? raw : colLabel(c);
    names.push(name);
    used.add(name);
  }
  return names;
}

/** CSV/TSV/MD 的单元格文本(空单元 → 空字段;布尔用 Excel 风格 TRUE/FALSE) */
function cellText(cell: SheetCell | undefined): string {
  if (!cell || cell.t === "empty") return "";
  switch (cell.t) {
    case "s": return cell.v;
    case "b": return cell.v ? "TRUE" : "FALSE";
    case "i": return String(cell.v);
    case "f": return Number.isFinite(cell.v) ? String(cell.v) : "#NUM!";
    case "dt": return cell.v.replace("T", " "); // 2026-12-03T09:30:00 → 2026-12-03 09:30:00
    default: return cell.v; // d / tm / dur / err 原样
  }
}

/** JSON/YAML 的取值:空/错误 → null,数字/布尔保类型,日期 ISO 字符串 */
function cellValue(cell: SheetCell | undefined): string | number | boolean | null {
  if (!cell || cell.t === "empty" || cell.t === "err") return null;
  switch (cell.t) {
    case "s": return cell.v;
    case "i": case "f": return cell.v;
    case "b": return cell.v;
    default: return cell.v;
  }
}

function csvField(cell: SheetCell | undefined): string {
  const text = cellText(cell);
  // 字符串一律双引号(空字符串 → "",与空单元的裸空字段区分)
  if (cell && cell.t === "s") return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function tsvField(cell: SheetCell | undefined): string {
  return tsvEscape(cellText(cell));
}

/** TSV 无引号机制:字符串内的制表/换行/反斜杠转义保证可逆 */
function tsvEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\r?\n/g, "\\n");
}

/** YAML 纯标量是否必须加引号(空串、特殊开头、含 ": "/" #"、数字/布尔/null 形等) */
function yamlNeedsQuote(s: string): boolean {
  if (s === "") return true;
  if (/^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(s)) return true;
  if (/:\s/.test(s) || / #/.test(s)) return true;
  if (/\s$/.test(s) || /\r|\n/.test(s)) return true;
  if (/^(true|false|null|yes|no|on|off|~)$/i.test(s)) return true;
  if (/^[-+.0-9][0-9,._:eExXa-fA-F-]*$/.test(s)) return true; // 数字/日期形纯标量防误读
  return false;
}

function yamlScalar(value: string | number | boolean | null): string {
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return yamlNeedsQuote(value) ? JSON.stringify(value) : value;
}

function mdField(cell: SheetCell | undefined): string {
  // 竖线反义转义,换行压 <br>(MD 表格单元格不能换行)
  return cellText(cell).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function padRows(rows: SheetCell[][], colCount: number): SheetCell[][] {
  return rows.map((row) => (row.length >= colCount ? row : [...row, ...Array.from({ length: colCount - row.length }, () => ({ t: "empty" as const }))]));
}

export function serializeSheet(table: SheetTable, fmt: SheetCopyFormat): string {
  const colCount = table.rows.reduce((m, r) => Math.max(m, r.length), table.header?.length ?? 0);
  const rows = padRows(table.rows, colCount);
  const names = table.header ?? headerNames(rows[0], colCount, false);

  switch (fmt) {
    case "csv": {
      const body = rows.map((row) => row.map(csvField).join(","));
      // 表头开时首行一并输出(复制结果 = 完整表格)
      if (table.header) body.unshift(names.map((name) => `"${name.replace(/"/g, '""')}"`).join(","));
      return body.join("\n");
    }
    case "tsv": {
      const body = rows.map((row) => row.map(tsvField).join("\t"));
      if (table.header) body.unshift(names.map(tsvEscape).join("\t"));
      return body.join("\n");
    }
    case "json": {
      if (table.header) {
        const objs = rows.map((row) => Object.fromEntries(names.map((name, c) => [name, cellValue(row[c])])));
        return JSON.stringify(objs, null, 2);
      }
      return JSON.stringify(rows.map((row) => row.map(cellValue)), null, 2);
    }
    case "yaml": {
      const lines: string[] = [];
      if (table.header) {
        for (const row of rows) {
          const kv = names.map((name, c) => [name, cellValue(row[c])] as const);
          kv.forEach(([name, value], i) => {
            const key = yamlNeedsQuote(name) ? JSON.stringify(name) : name;
            lines.push(`${i === 0 ? "- " : "  "}${key}: ${yamlScalar(value)}`);
          });
        }
      } else {
        for (const row of rows) {
          row.forEach((cell, c) => {
            // 内嵌序列:`- - x` 是 [[x,…]] 的合法 YAML 写法,后续项缩进两格
            lines.push(`${c === 0 ? "- - " : "  - "}${yamlScalar(cellValue(cell))}`);
          });
        }
      }
      return lines.join("\n");
    }
    case "md": {
      const lines = [
        `| ${names.map((name) => name.replace(/\|/g, "\\|")).join(" | ")} |`,
        `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`,
        ...rows.map((row) => `| ${row.map(mdField).join(" | ")} |`),
      ];
      return lines.join("\n");
    }
    case "html": {
      // HTML 表格(docs/design/table_view_demo.html 口径):转义 &<>"';数字 td 右对齐样式留给宿主 CSS
      const esc = (s: string) =>
        s
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      const head = names.map((name) => `<th>${esc(name)}</th>`).join("");
      const body = rows
        .map((row) => `    <tr>${row.map((cell) => `<td>${esc(cellText(cell))}</td>`).join("")}</tr>`)
        .join("\n");
      return `<table>\n  <thead>\n    <tr>${head}</tr>\n  </thead>\n  <tbody>\n${body}\n  </tbody>\n</table>`;
    }
  }
}

/** 选取矩形区域(行列均含端点),供「复制选区」裁切 */
export function sliceCells(rows: SheetCell[][], r0: number, c0: number, r1: number, c1: number): SheetCell[][] {
  return rows
    .slice(Math.min(r0, r1), Math.max(r0, r1) + 1)
    .map((row) => row.slice(Math.min(c0, c1), Math.max(c0, c1) + 1));
}
