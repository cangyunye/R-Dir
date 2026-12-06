/**
 * 表格预览(v0.55,交互对齐 table_view_demo 原型):xlsx/xlsm/xlsb/xls/ods 只读展示,
 * 仅表格内容(样式/图表不解析)。
 *
 * 数据面:sheet_info 拿表名/隐藏标记(零解析),sheet_read 按 500 行窗懒加载,
 * 滚动近底自动续载(过滤态暂停续载,避免搜索时列表跳动);行列数随首窗返回。
 *
 * 交互面(demo 原型口径):
 * - sticky 头:列字母+列名一体;角格=全选;列头点击=选整列;行号点击=选整行;
 *   行号列横向滚动冻结(left sticky)
 * - 选区:点击锚点 / Shift 点击延伸 / 拖拽扩展 / 方向键移动 + Shift 扩展(带滚动跟随)
 * - 搜索过滤:已载行内子串匹配(不区分大小写),行号保留原始行号,复制=选区∩可见
 * - 密度:舒适(34px)/紧凑(26px),虚拟滚动行高随动
 * - 复制:工具栏「复制为」下拉 + 右键 MenuGroup + 快速复制(CSV),完成经 App toast 反馈
 * - 斑马纹/悬停行高亮/活动格 ring/选中单元格 bg+ring
 * 弹层打开时全局快捷键分发暂停,组件内 keydown 自理(TextDiffDialog 同路径)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ClipboardCopy,
  Copy,
  Grid2X2,
  Search,
  TextSelect,
  X,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { MenuGroup } from "@/components/MenuGroup";
import { sheetInfo, sheetRead } from "@/lib/api";
import {
  colLabel,
  headerNames,
  serializeSheet,
  type SheetCell,
  type SheetCopyFormat,
  type SheetTable,
} from "@/lib/sheet-serialize";
import type { SheetData, SheetInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";

/** 首窗/续载行数(后端防御上限 2000) */
const WINDOW_ROWS = 500;
/** 展示与复制共用的列数封顶(后端硬上限 512) */
const MAX_COLS = 256;
/** 行号槽宽(px) */
const GUTTER_W = 44;
/** 虚拟滚动缓冲行(±) */
const VR_BUFFER = 6;

/** 密度:舒适 34px / 紧凑 26px(默认舒适,与 demo 原型一致) */
type Density = "comfortable" | "compact";
const ROW_H: Record<Density, number> = { comfortable: 34, compact: 26 };

/** 复制格式(demo 口径 + 保留 YAML);label 在组件内 t() 化(Markdown/HTML 需词表) */
const COPY_FORMATS: SheetCopyFormat[] = ["csv", "tsv", "json", "yaml", "md", "html"];

/** 格式展示名(CSV/TSV/JSON/YAML 为通用缩写不译;MD/HTML 走 t) */
function formatLabel(fmt: SheetCopyFormat, t: (k: string) => string): string {
  switch (fmt) {
    case "csv": return "CSV";
    case "tsv": return "TSV";
    case "json": return "JSON";
    case "yaml": return "YAML";
    case "md": return t("Markdown 表格");
    case "html": return t("HTML 表格");
  }
}

/** 选区(网格坐标,行含表头行 0) */
interface Sel {
  anchor: { r: number; c: number };
  focus: { r: number; c: number };
}

function normSel(sel: Sel) {
  return {
    r0: Math.min(sel.anchor.r, sel.focus.r),
    r1: Math.max(sel.anchor.r, sel.focus.r),
    c0: Math.min(sel.anchor.c, sel.focus.c),
    c1: Math.max(sel.anchor.c, sel.focus.c),
  };
}

/** 单元格展示文本(空单元留白;布尔与 CSV 口径一致 TRUE/FALSE) */
function cellText(cell: SheetCell | undefined): string {
  if (!cell || cell.t === "empty") return "";
  switch (cell.t) {
    case "s": return cell.v;
    case "b": return cell.v ? "TRUE" : "FALSE";
    case "i": return String(cell.v);
    case "f": return String(cell.v);
    case "dt": return cell.v.replace("T", " ");
    default: return cell.v;
  }
}

/** 类型 → 展示色/对齐(数字右对齐 tabular-nums,日期族着色,错误红) */
function cellCls(cell: SheetCell | undefined): string {
  if (!cell) return "";
  switch (cell.t) {
    case "i": case "f": return "text-right tabular-nums";
    case "d": return "text-emerald-600 dark:text-emerald-400";
    case "dt": case "tm": return "text-teal-600 dark:text-teal-400";
    case "dur": return "text-sky-600 dark:text-sky-400";
    case "b": return "text-muted-foreground";
    case "err": return "text-red-600 dark:text-red-400 font-semibold";
    default: return "";
  }
}

/** 展示宽度估算(ch):CJK 字符按 1.8 倍宽计 */
function displayWidth(cell: SheetCell | undefined): number {
  const s = cellText(cell);
  let w = 0;
  for (const ch of s) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1.8 : 1;
  return w;
}

export function SheetView({
  path,
  className,
  onToast,
}: {
  path: string;
  className?: string;
  /** 复制成功等操作反馈(App.flashClipboardTip 下发;缺省静默) */
  onToast?: (text: string) => void;
}) {
  const t = useT();
  const [info, setInfo] = useState<SheetInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [activeName, setActiveName] = useState<string | null>(null);
  const [data, setData] = useState<SheetData | null>(null);
  const [headerOn, setHeaderOn] = useState(true);
  const [density, setDensity] = useState<Density>("comfortable");
  const [filter, setFilter] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(400);
  const [sel, setSel] = useState<Sel | null>(null);
  const [expandedMenu, setExpandedMenu] = useState<string | null>(null);
  /** 已访问工作表的行窗缓存:切页签免重载(行窗 500/表,量级可控) */
  const cacheRef = useRef<Map<string, SheetData>>(new Map());
  /** 当前激活表的实时引用:慢 promise 晚到时防串页(闭包里的 state 是旧值) */
  const activeRef = useRef<string | null>(null);
  const pendingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowH = ROW_H[density];

  const fetchWindow = useCallback(
    (sheet: string, fromRow: number) => {
      if (pendingRef.current) return;
      pendingRef.current = true;
      sheetRead(path, sheet, fromRow, fromRow + WINDOW_ROWS - 1, MAX_COLS)
        .then((d) => {
          if (!d) return;
          const prev = cacheRef.current.get(sheet);
          const merged: SheetData =
            prev && fromRow > 0 && prev.cells.length === fromRow
              ? { ...d, cells: [...prev.cells, ...d.cells] }
              : d;
          cacheRef.current.set(sheet, merged);
          // 只在仍然激活该表时落 state(切页后晚到的旧响应直接进缓存)
          setData((cur) => (activeRef.current === sheet ? merged : cur));
        })
        .catch(() => {})
        .finally(() => {
          pendingRef.current = false;
        });
    },
    [path],
  );

  const switchSheet = useCallback(
    (name: string) => {
      setSel(null);
      setFilter("");
      activeRef.current = name;
      const cached = cacheRef.current.get(name);
      if (cached) {
        setActiveName(name);
        setData(cached);
        return;
      }
      setActiveName(name);
      setData(null);
      fetchWindow(name, 0);
    },
    [fetchWindow],
  );

  // 打开文件:取工作簿摘要,默认落第一个可见表
  useEffect(() => {
    let cancelled = false;
    cacheRef.current.clear();
    setInfo(null);
    setActiveName(null);
    setData(null);
    setFailed(false);
    setSel(null);
    setFilter("");
    sheetInfo(path)
      .then((info) => {
        if (cancelled) return;
        if (!info || info.sheets.length === 0) {
          setFailed(true);
          return;
        }
        setInfo(info);
        const first = info.sheets.find((s) => !s.hidden)?.name ?? info.sheets[0].name;
        switchSheet(first);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // 视口高度测量(虚拟滚动的 viewportH)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rows = data?.cells ?? [];
  const colCount = rows[0]?.length ?? 0;
  const startRow = data?.startRow ?? 0;
  const startCol = data?.startCol ?? 0;
  /** 表头行不参与数据流(只渲染在 sticky 头+demo 式列名) */
  const hdrOffset = headerOn && rows.length > 0 ? 1 : 0;

  /** 可见数据行(原始网格行号数组):搜索仅作用于已载行,表头行不参与 */
  const visibleRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list: number[] = [];
    for (let g = hdrOffset; g < rows.length; g++) {
      if (!q) {
        list.push(g);
        continue;
      }
      const row = rows[g];
      let hit = false;
      for (const cell of row) {
        if (cellText(cell).toLowerCase().includes(q)) {
          hit = true;
          break;
        }
      }
      if (hit) list.push(g);
    }
    return list;
  }, [rows, hdrOffset, filter]);
  const totalFlow = visibleRows.length;

  // 虚拟滚动(行高随密度;本地计算,不使用固定 26px 的 visibleRange)
  const vr = useMemo(() => {
    const start = Math.max(0, Math.floor(scrollTop / rowH) - VR_BUFFER);
    const end = Math.min(totalFlow, Math.ceil((scrollTop + viewportH) / rowH) + VR_BUFFER);
    return { start, end, padTop: start * rowH, padBottom: Math.max(0, totalFlow - end) * rowH };
  }, [totalFlow, scrollTop, viewportH, rowH]);

  // 列宽自适应(取前 100 行样本,clamp 6~32ch)
  const colsTpl = useMemo(() => {
    const sample = rows.slice(0, 100);
    const widths = Array.from({ length: colCount }, (_, c) => {
      let m = 4;
      for (const row of sample) {
        const w = displayWidth(row[c]);
        if (w > m) m = w;
      }
      return Math.round(Math.min(Math.max(m + 2, 6), 32));
    });
    return `${GUTTER_W}px ${widths.map((w) => `${w}ch`).join(" ")}`;
  }, [rows, colCount]);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    // 近底 2 屏内预取下一窗(过滤态暂停续载,避免搜索时列表跳动)
    if (
      !filter.trim() &&
      !pendingRef.current &&
      data &&
      data.cells.length < data.totalRows &&
      el.scrollTop + el.clientHeight * 2 >= totalFlow * rowH
    ) {
      fetchWindow(activeRef.current!, data.cells.length);
    }
  };

  const onCellDown = (g: number, c: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setSel((s) =>
      e.shiftKey && s ? { ...s, focus: { r: g, c } } : { anchor: { r: g, c }, focus: { r: g, c } },
    );
  };
  const onCellEnter = (g: number, c: number, e: React.MouseEvent) => {
    if (e.buttons !== 1) return;
    setSel((s) => (s ? { ...s, focus: { r: g, c } } : s));
  };
  const onCellContextMenu = (g: number, c: number) => {
    // 右键落在选区外 → 该单元格成为新锚点(Excel 惯例)
    setSel((s) => {
      if (!s) return { anchor: { r: g, c }, focus: { r: g, c } };
      const { r0, r1, c0, c1 } = normSel(s);
      if (g < r0 || g > r1 || c < c0 || c > c1) {
        return { anchor: { r: g, c }, focus: { r: g, c } };
      }
      return s;
    });
  };

  const focusGrid = () => scrollRef.current?.focus({ preventScroll: true });

  const selectAll = () => {
    if (colCount === 0 || rows.length === 0) return;
    setSel({
      anchor: { r: hdrOffset, c: 0 },
      focus: { r: rows.length - 1, c: colCount - 1 },
    });
    focusGrid();
  };
  const selectRow = (g: number) => {
    if (colCount === 0) return;
    setSel({ anchor: { r: g, c: 0 }, focus: { r: g, c: colCount - 1 } });
    focusGrid();
  };
  const selectColumn = (c: number) => {
    if (rows.length === 0) return;
    const last = rows.length - 1;
    setSel({ anchor: { r: Math.min(hdrOffset, last), c }, focus: { r: last, c } });
    focusGrid();
  };

  /** 键盘移动活动格(方向键):行在可见行序列内移动,列夹取;带滚动跟随 */
  const moveActive = (dr: number, dc: number, extend: boolean) => {
    if (totalFlow === 0 || colCount === 0) return;
    const cur = sel?.focus ?? null;
    let idx = cur ? visibleRows.indexOf(cur.r) : -1;
    if (idx < 0) idx = 0;
    const nextIdx = Math.min(totalFlow - 1, Math.max(0, idx + (cur ? dr : 0)));
    const nextRow = visibleRows[cur ? nextIdx : 0];
    const nextCol = Math.min(colCount - 1, Math.max(0, (cur ? cur.c : 0) + (cur ? dc : 0)));
    const next = { r: nextRow, c: nextCol };
    if (extend) {
      setSel({ anchor: sel ? sel.anchor : next, focus: next });
    } else {
      setSel({ anchor: next, focus: next });
    }
    // 滚动跟随:目标行滚出视口时贴边对齐(顶部让出 sticky 头高度)
    const el = scrollRef.current;
    if (el) {
      const top = nextIdx * rowH;
      const hH = rowH; // sticky 头高度
      if (top < el.scrollTop + hH) {
        el.scrollTop = Math.max(0, top - hH);
      } else if (top + rowH > el.scrollTop + el.clientHeight) {
        el.scrollTop = top + rowH - el.clientHeight;
      }
    }
  };

  /** 复制用表格:选区∩可见行(搜索过滤)/全可见行;表头名同步裁到选区列宽 */
  const buildTable = (): SheetTable => {
    if (!data || rows.length === 0) return { header: null, rows: [] };
    const visible = new Set(visibleRows);
    const bounded = sel ? normSel(sel) : null;
    const c0 = bounded ? bounded.c0 : 0;
    const c1 = bounded ? bounded.c1 : Math.max(0, colCount - 1);
    const r0 = bounded ? Math.max(bounded.r0, hdrOffset) : hdrOffset;
    const r1 = bounded ? bounded.r1 : rows.length - 1;
    const bodyRows: SheetCell[][] = [];
    for (let g = r0; g <= r1; g++) {
      if (visible.has(g)) bodyRows.push(rows[g].slice(c0, c1 + 1));
    }
    const header = headerOn && rows[0] ? headerNames(rows[0], colCount, true).slice(c0, c1 + 1) : null;
    return { header, rows: bodyRows };
  };

  const copyAs = (fmt: SheetCopyFormat) => {
    const table = buildTable();
    navigator.clipboard?.writeText(serializeSheet(table, fmt)).catch(() => {});
    onToast?.(
      t("已复制 {n}×{m} 区域 · {fmt}", {
        n: String(table.rows.length),
        m: String(table.header?.length ?? table.rows[0]?.length ?? 0),
        fmt: formatLabel(fmt, t),
      }),
    );
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      selectAll();
    } else if (mod && e.key.toLowerCase() === "c") {
      e.preventDefault();
      copyAs("csv");
    } else if (e.key === "Escape") {
      setSel(null);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(-1, 0, e.shiftKey);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(1, 0, e.shiftKey);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      moveActive(0, -1, e.shiftKey);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      moveActive(0, 1, e.shiftKey);
    }
  };

  const inSel = (g: number, c: number): boolean => {
    if (!sel) return false;
    const { r0, r1, c0, c1 } = normSel(sel);
    return g >= r0 && g <= r1 && c >= c0 && c <= c1;
  };
  const active = sel?.focus ?? null;
  const selCols = sel ? normSel(sel) : null;

  if (failed) {
    return (
      <div className={cn("flex h-full items-center justify-center p-4 text-xs text-muted-foreground", className)}>
        {t("表格读取失败")}
      </div>
    );
  }

  const headCell = rows[0];

  /** 选区摘要(状态栏):A2:C4 · N 个单元格(过滤时按可见行计) */
  const selSummary = (): string => {
    if (!selCols || colCount === 0) return t("未选择 · 点击单元格开始");
    const a = `${colLabel(startCol + selCols.c0)}${startRow + selCols.r0 + 1}`;
    const z = `${colLabel(startCol + selCols.c1)}${startRow + selCols.r1 + 1}`;
    const visibleInSel = visibleRows.filter((g) => g >= selCols.r0 && g <= selCols.r1).length;
    return t("{range} · {n} 个单元格", {
      range: a === z ? a : `${a}:${z}`,
      n: String(visibleInSel * (selCols.c1 - selCols.c0 + 1)),
    });
  };

  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)} data-testid="preview-sheet">
      {/* 页签栏(demo 式下划线页签) */}
      <div className="flex items-center gap-1 overflow-x-auto border-b px-2" data-testid="sheet-tabs">
        {info === null ? (
          <div className="my-2 h-5 w-24 animate-pulse rounded bg-muted/60" />
        ) : (
          info.sheets.map((s) => (
            <button
              key={s.name}
              type="button"
              onClick={() => switchSheet(s.name)}
              data-sheet={s.name}
              className={cn(
                "relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-xs transition-colors",
                s.name === activeName
                  ? "border-primary font-semibold text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground",
                s.hidden && "opacity-50",
              )}
              title={s.hidden ? t("隐藏工作表") : undefined}
            >
              <span
                className={cn(
                  "h-1 w-1 rounded-full",
                  s.name === activeName ? "bg-current opacity-100" : "bg-current opacity-0",
                )}
              />
              {s.name}
              {s.hidden ? " ·" : ""}
            </button>
          ))
        )}
      </div>
      {/* 工具栏:搜索 + 表头开关 + 密度 + 复制 */}
      <div className="flex flex-wrap items-center gap-2 border-b px-2 py-1.5">
        <label className="flex h-7 min-w-40 flex-1 items-center gap-1.5 rounded-md border bg-background px-2 text-muted-foreground focus-within:border-primary sm:max-w-72">
          <Search className="h-3.5 w-3.5 shrink-0" />
          <input
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setSel(null);
            }}
            placeholder={t("搜索表格内容…")}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
            data-testid="sheet-search"
            aria-label={t("搜索表格内容…")}
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-muted"
              title={t("清空搜索")}
              aria-label={t("清空搜索")}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </label>
        <label className="flex shrink-0 items-center gap-1.5 text-[10px] text-muted-foreground" data-testid="sheet-header-toggle">
          <Checkbox
            id="sheet-header-on"
            checked={headerOn}
            onCheckedChange={(v) => {
              setHeaderOn(v === true);
              setSel(null);
            }}
            className="size-3.5"
          />
          {t("首行作表头")}
        </label>
        <div
          className="flex shrink-0 gap-0.5 rounded-md border bg-muted/40 p-0.5"
          role="group"
          aria-label={t("行密度")}
          data-testid="sheet-density"
        >
          {(
            [
              { v: "comfortable" as Density, label: t("舒适") },
              { v: "compact" as Density, label: t("紧凑") },
            ] as const
          ).map(({ v, label }) => (
            <button
              key={v}
              type="button"
              data-density={v}
              aria-pressed={density === v}
              onClick={() => setDensity(v)}
              className={cn(
                "rounded px-2 py-0.5 text-[10px] transition-colors",
                density === v
                  ? "bg-background font-semibold text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[10px] text-foreground transition-colors hover:bg-muted"
              data-testid="sheet-copy-as-menu"
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
              {t("复制为")}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-36">
            {COPY_FORMATS.map((fmt) => (
              <DropdownMenuItem key={fmt} data-copy={fmt} onSelect={() => copyAs(fmt)}>
                {formatLabel(fmt, t)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          type="button"
          onClick={() => copyAs("csv")}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-primary bg-primary px-2 text-[10px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          title={t("复制选区（CSV）")}
          data-testid="sheet-quick-copy"
        >
          <Copy className="h-3.5 w-3.5" />
          {t("复制")}
        </button>
      </div>
      {data?.truncated && (
        <div className="border-b bg-muted/40 px-3 py-1 text-[10px] text-muted-foreground">
          {t("列数较多，仅展示前 {n} 列", { n: String(MAX_COLS) })}
        </div>
      )}
      {data && data.cells.length < data.totalRows && !filter.trim() && (
        <div className="border-b bg-muted/40 px-3 py-1 text-[10px] text-muted-foreground">
          {t("表格较大，已载入前 {n} 行，滚动到底部自动续载", { n: String(data.cells.length) })}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={scrollRef}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onScroll={onScroll}
            className="min-h-0 flex-1 select-none overflow-auto outline-none"
            data-testid="sheet-grid"
          >
            {/* sticky 头:列字母+列名一体,行号列横向冻结;角格=全选 */}
            <div className="sticky top-0 z-10 border-b bg-background" style={{ left: 0 }}>
              <div className="grid" style={{ gridTemplateColumns: colsTpl, height: rowH }}>
                <button
                  type="button"
                  onClick={selectAll}
                  data-testid="sheet-select-all"
                  title={t("全选")}
                  aria-label={t("全选")}
                  className="sticky left-0 z-10 flex items-center justify-center bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Grid2X2 className="h-3 w-3" />
                </button>
                {Array.from({ length: colCount }, (_, c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => selectColumn(c)}
                    data-colhead={c}
                    className={cn(
                      "flex min-w-0 flex-col items-start justify-center px-2 text-left transition-colors hover:bg-muted",
                      selCols && c >= selCols.c0 && c <= selCols.c1 && "text-primary",
                    )}
                  >
                    <span className="text-[10px] leading-3 text-muted-foreground">
                      {colLabel(startCol + c)}
                    </span>
                    <span className="w-full truncate text-xs font-semibold leading-4">
                      {headerOn ? cellText(headCell?.[c]) : ""}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            {/* 虚拟滚动行区 */}
            {data === null ? (
              <div className="h-3/4 w-full animate-pulse bg-muted/20" />
            ) : totalFlow === 0 && filter.trim() ? (
              <div className="flex h-40 flex-col items-center justify-center gap-1 text-center text-xs text-muted-foreground">
                <span className="text-sm font-semibold text-foreground">{t("没有匹配的行")}</span>
                <span className="text-[10px]">{t("换个关键词或清空搜索试试")}</span>
              </div>
            ) : rows.length === 0 ? (
              <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
                {t("空工作表")}
              </div>
            ) : (
              <div className="relative" style={{ height: totalFlow * rowH }}>
                <div style={{ position: "absolute", top: vr.padTop, left: 0, right: 0 }}>
                  {Array.from({ length: Math.max(0, vr.end - vr.start) }, (_, i) => {
                    const flow = vr.start + i;
                    const g = visibleRows[flow];
                    if (g === undefined) return null;
                    const row = rows[g];
                    if (!row) return null;
                    const zebra = g % 2 === 1;
                    return (
                      <div
                        key={g}
                        className="group grid text-xs"
                        style={{ gridTemplateColumns: colsTpl, height: rowH }}
                      >
                        <button
                          type="button"
                          onClick={() => selectRow(g)}
                          style={{ lineHeight: `${rowH}px` }}
                          className={cn(
                            "sticky left-0 z-[1] pr-1 text-right text-[10px] text-muted-foreground transition-colors group-hover:bg-muted/60",
                            zebra ? "bg-muted/20" : "bg-background",
                            selCols &&
                              g >= selCols.r0 &&
                              g <= selCols.r1 &&
                              "bg-primary/10 font-semibold text-primary",
                          )}
                        >
                          {startRow + g + 1}
                        </button>
                        {row.map((cell, c) => {
                          const selected = inSel(g, c);
                          const isActive = active?.r === g && active?.c === c;
                          return (
                            <div
                              key={c}
                              onMouseDown={(e) => onCellDown(g, c, e)}
                              onMouseEnter={(e) => onCellEnter(g, c, e)}
                              onContextMenu={() => onCellContextMenu(g, c)}
                              style={{ lineHeight: `${rowH}px` }}
                              className={cn(
                                "min-w-0 truncate px-2 transition-colors group-hover:bg-muted/60",
                                zebra ? "bg-muted/20" : "bg-background",
                                cellCls(cell),
                                selected && "bg-primary/10 outline-1 -outline-offset-1 outline-primary/40",
                                isActive && "outline-2 -outline-offset-2 outline-primary",
                              )}
                            >
                              {cellText(cell)}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-40" data-testid="sheet-context-menu">
          <MenuGroup
            id="copyAs"
            label={t("复制为")}
            icon={<ClipboardCopy className="mr-2 h-4 w-4" />}
            expanded={expandedMenu === "copyAs"}
            onToggle={(id) => setExpandedMenu((m) => (m === id ? null : id))}
          >
            {COPY_FORMATS.map((fmt) => (
              <ContextMenuItem key={fmt} data-copy={fmt} onSelect={() => copyAs(fmt)}>
                {formatLabel(fmt, t)}
              </ContextMenuItem>
            ))}
          </MenuGroup>
          <ContextMenuItem onSelect={selectAll}>
            <TextSelect className="mr-2 h-4 w-4" /> {t("全选")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {/* 状态栏(demo 式):选区摘要 + 维度/只读提示 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/30 px-3 py-1 text-[10px] text-muted-foreground">
        <span className="min-w-0 truncate" data-testid="sheet-sel-status">
          {selSummary()}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {data && (
            <span data-testid="sheet-dims">
              {data.cells.length}/{data.totalRows} 行 × {data.totalCols} 列
            </span>
          )}
          <span>{t("只读预览")}</span>
          {info && (
            <span>
              <Check className="mr-0.5 inline h-2.5 w-2.5" />
              {t("{n} 个工作表", { n: String(info.sheets.length) })}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
