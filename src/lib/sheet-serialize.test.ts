import { describe, it, expect } from "vitest";
import { colLabel, headerNames, serializeSheet, sliceCells } from "./sheet-serialize";
import type { SheetCell, SheetTable } from "./sheet-serialize";

function row(cells: SheetCell[]): SheetCell[] {
  return cells;
}

/** 夹具:订单表——字符串/数字/日期/布尔/空/错误齐备 */
const HEADER = row([
  { t: "s", v: "订单号" },
  { t: "s", v: "金额" },
  { t: "s", v: "下单日期" },
  { t: "s", v: "已付" },
]);
const DATA: SheetCell[][] = [
  row([{ t: "s", v: "SO-001" }, { t: "f", v: 1234.5 }, { t: "d", v: "2026-12-01" }, { t: "b", v: true }]),
  row([{ t: "s", v: '他说"好的"' }, { t: "i", v: 980 }, { t: "dt", v: "2026-12-03T09:30:00" }, { t: "b", v: false }]),
  row([{ t: "s", v: "" }, { t: "empty" }, { t: "err", v: "#REF!" }, { t: "s", v: "含,逗号" }]),
];
const T: SheetTable = { header: ["订单号", "金额", "下单日期", "已付"], rows: DATA };
const T_NOHDR: SheetTable = { header: null, rows: [HEADER, DATA[0]] };

describe("colLabel", () => {
  it("Excel 列字母(A/Z/AA/BA)", () => {
    expect(colLabel(0)).toBe("A");
    expect(colLabel(25)).toBe("Z");
    expect(colLabel(26)).toBe("AA");
    expect(colLabel(52)).toBe("BA");
    expect(colLabel(700)).toBe("ZY");
    expect(colLabel(701)).toBe("ZZ");
    expect(colLabel(702)).toBe("AAA");
  });
});

describe("headerNames", () => {
  it("正常名 / 空名与重名回退列字母", () => {
    const first = row([{ t: "s", v: "甲" }, { t: "empty" }, { t: "s", v: "甲" }, { t: "s", v: " 乙 " }]);
    expect(headerNames(first, 4, true)).toEqual(["甲", "B", "C", "乙"]);
  });
  it("数字形表头也算名字,空行回退全列字母", () => {
    const first = row([{ t: "i", v: 2026 }, { t: "empty" }]);
    expect(headerNames(first, 3, true)).toEqual(["2026", "B", "C"]);
    expect(headerNames(undefined, 2, true)).toEqual(["A", "B"]);
  });
  it("无表头模式 → 全列字母", () => {
    expect(headerNames(HEADER, 4, false)).toEqual(["A", "B", "C", "D"]);
  });
});

describe("CSV", () => {
  it("字符串一律双引号、引号翻倍;数字/布尔裸值;空串与空单元裸空区分", () => {
    const out = serializeSheet(T, "csv");
    const lines = out.split("\n");
    expect(lines[0]).toBe('"订单号","金额","下单日期","已付"');
    expect(lines[1]).toBe('"SO-001",1234.5,2026-12-01,TRUE');
    // 字符串含引号 → 翻倍;日期时间 T→空格
    expect(lines[2]).toBe('"他说""好的""",980,2026-12-03 09:30:00,FALSE');
    // 空字符串 → "",空单元 → 裸空;错误值裸出(仅字符串加引号);含逗号字符串被引号保护
    expect(lines[3]).toBe('"",,#REF!,"含,逗号"');
  });
});

describe("TSV", () => {
  it("\\t \\n \\\\ 转义保可逆;布尔 TRUE/FALSE", () => {
    const table: SheetTable = {
      header: null,
      rows: [row([{ t: "s", v: "a\tb" }, { t: "s", v: "x\\y" }, { t: "s", v: "l1\nl2" }, { t: "i", v: 7 }])],
    };
    expect(serializeSheet(table, "tsv")).toBe("a\\tb\tx\\\\y\tl1\\nl2\t7");
  });
});

describe("JSON", () => {
  it("表头开 → 对象数组,类型保真(数字 number/布尔 bool/日期 ISO/错误空→null)", () => {
    const out = JSON.parse(serializeSheet(T, "json"));
    expect(out[0]).toEqual({ 订单号: "SO-001", 金额: 1234.5, 下单日期: "2026-12-01", 已付: true });
    expect(out[2]).toEqual({ 订单号: "", 金额: null, 下单日期: null, 已付: "含,逗号" });
  });
  it("表头关 → 二维数组", () => {
    const out = JSON.parse(serializeSheet(T_NOHDR, "json"));
    expect(out).toEqual([
      ["订单号", "金额", "下单日期", "已付"],
      ["SO-001", 1234.5, "2026-12-01", true],
    ]);
  });
});

describe("YAML", () => {
  it("表头开 → map 列表;数字形值加引号防误读", () => {
    const table: SheetTable = {
      header: ["名称", "编号", "已付"],
      rows: [row([{ t: "s", v: "A-01" }, { t: "s", v: "007" }, { t: "b", v: true }])],
    };
    const out = serializeSheet(table, "yaml");
    expect(out).toBe("- 名称: A-01\n  编号: \"007\"\n  已付: true");
  });
  it("表头关 → 嵌套列表(内嵌序列写法;日期形标量加引号防 YAML 1.1 误读)", () => {
    const table: SheetTable = {
      header: null,
      rows: [row([{ t: "s", v: "x" }, { t: "i", v: 1 }]), row([{ t: "empty" }, { t: "d", v: "2026-12-01" }])],
    };
    expect(serializeSheet(table, "yaml")).toBe('- - x\n  - 1\n- - null\n  - "2026-12-01"');
  });
  it("特殊键名加引号;#开头字符串值必须引号;普通中文键不加引号", () => {
    const table: SheetTable = {
      header: ["a: b", "序"],
      rows: [row([{ t: "s", v: "#REF!" }, { t: "empty" }])],
    };
    expect(serializeSheet(table, "yaml")).toBe('- "a: b": "#REF!"\n  序: null');
  });
});

describe("Markdown", () => {
  it("管道转义 + 对齐分隔行;表头关用列字母", () => {
    const table: SheetTable = {
      header: null,
      rows: [row([{ t: "s", v: "a|b" }, { t: "i", v: 1 }])],
    };
    expect(serializeSheet(table, "md")).toBe("| A | B |\n| --- | --- |\n| a\\|b | 1 |");
  });
  it("单元格换行压 <br>", () => {
    const table: SheetTable = {
      header: ["注"],
      rows: [row([{ t: "s", v: "l1\nl2" }])],
    };
    expect(serializeSheet(table, "md")).toBe("| 注 |\n| --- |\n| l1<br>l2 |");
  });
});

describe("边界", () => {
  it("短行自动补空单元(ragged 行)", () => {
    const table: SheetTable = { header: ["a", "b"], rows: [row([{ t: "i", v: 1 }])] };
    expect(serializeSheet(table, "csv")).toBe('"a","b"\n1,');
  });
  it("空表格不出错", () => {
    expect(serializeSheet({ header: null, rows: [] }, "json")).toBe("[]");
    expect(serializeSheet({ header: null, rows: [] }, "csv")).toBe("");
  });
});

describe("sliceCells", () => {
  it("矩形裁切(含端点,端点可逆序)", () => {
    const rows = [
      row([{ t: "i", v: 1 }, { t: "i", v: 2 }, { t: "i", v: 3 }]),
      row([{ t: "i", v: 4 }, { t: "i", v: 5 }, { t: "i", v: 6 }]),
      row([{ t: "i", v: 7 }, { t: "i", v: 8 }, { t: "i", v: 9 }]),
    ];
    expect(sliceCells(rows, 0, 1, 2, 1)).toEqual([[{ t: "i", v: 2 }], [{ t: "i", v: 5 }], [{ t: "i", v: 8 }]]);
    // 逆序端点:矩形语义,两端点之间的行列全在区域内
    expect(sliceCells(rows, 2, 2, 0, 0)).toEqual(rows);
  });
});

describe("HTML(表格样式,docs/design/table_view_demo.html 口径)", () => {
  it("thead 表头 + tbody 行;特殊字符转义(&<>\"');布尔 TRUE/FALSE", () => {
    const table: SheetTable = {
      header: ["a&b", 'x"y'],
      rows: [row([{ t: "s", v: "<tag>" }, { t: "b", v: false }])],
    };
    const out = serializeSheet(table, "html");
    expect(out).toContain("</table>");
    expect(out).toContain("<th>a&amp;b</th>");
    expect(out).toContain("<th>x&quot;y</th>");
    expect(out).toContain("<td>&lt;tag&gt;</td>");
    expect(out).toContain("<td>FALSE</td>");
  });
  it("表头关 → 列字母当 thead", () => {
    const table: SheetTable = { header: null, rows: [row([{ t: "i", v: 7 }])] };
    const out = serializeSheet(table, "html");
    expect(out).toContain("<th>A</th>");
    expect(out).toContain("<td>7</td>");
  });
});
