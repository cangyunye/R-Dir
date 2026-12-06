/**
 * 表格预览(v0.55):xlsx/xlsm/xlsb/xls/ods 只读展示,仅表格内容(样式/图表不解析)。
 *
 * 数据面:sheet_info 拿表名/隐藏标记(零解析),sheet_read 按 500 行窗懒加载,
 * 滚动近底自动续载;行列数随首窗返回(后端 calamine 0.39 无轻量 dimension 接口)。
 *
 * 交互面:虚拟滚动(复用 lib/virtual-scroll 的 visibleRange,行高同源),
 * Excel 式行号/列字母 sticky 头,选区(点击锚点 / Shift 延伸 / 拖拽扩展 / Ctrl+A 全选),
 * 右键「复制为」五格式(MenuGroup 折叠组,serializer 见 lib/sheet-serialize.ts),
 * Ctrl+C 快速复制选区 CSV。弹层打开时全局快捷键分发暂停,组件内 keydown 自理
 * (TextDiffDialog 同路径);mod+shift+c 已被全局 copyPath 占用,不重复注册。
 *
 * 表头语义:「首行作表头」默认开——首行只作 sticky 表头与 JSON/YAML 的 key,
 * 不参与数据行;复制时表头恒随 CSV/TSV/MD 首行输出。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardCopy, TextSelect } from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { MenuGroup } from "@/components/MenuGroup";
import { sheetInfo, sheetRead } from "@/lib/api";
import {
  colLabel,
  headerNames,
  serializeSheet,
  sliceCells,
  type SheetCell,
  type SheetCopyFormat,
  type SheetTable,
} from "@/lib/sheet-serialize";
import { ROW_HEIGHT, visibleRange } from "@/lib/virtual-scroll";
import type { SheetData, SheetInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";

/** 首窗/续载行数(后端防御上限 2000) */
const WINDOW_ROWS = 500;
/** 展示与复制共用的列数封顶(后端硬上限 512) */
const MAX_COLS = 256;
/** 行号槽宽(px) */
const GUTTER_W = 44;
/** 列字母行高(px) */
const COLHEAD_H = 18;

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

export function SheetView({ path, className }: { path: string; className?: string }) {
  const t = useT();
  const [info, setInfo] = useState<SheetInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [activeName, setActiveName] = useState<string | null>(null);
  const [data, setData] = useState<SheetData | null>(null);
  const [headerOn, setHeaderOn] = useState(true);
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
  /** 表头行不参与数据流(只渲染在 sticky 头),虚拟滚动按数据行计 */
  const hdrOffset = headerOn && rows.length > 0 ? 1 : 0;
  const totalFlow = Math.max(0, rows.length - hdrOffset);
  const vr = visibleRange(totalFlow, scrollTop, viewportH);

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
    // 近底 2 屏内预取下一窗
    if (
      !pendingRef.current &&
      data &&
      data.cells.length < data.totalRows &&
      el.scrollTop + el.clientHeight * 2 >= data.cells.length * ROW_HEIGHT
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
    // 拖拽扩展:按住左键移入即延伸(与 mousedown 的选区共存)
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

  /** 复制用表格:有选区 → 矩形子集(表头名同步裁到选区列宽,Excel 语义);无 → 整表 */
  const buildTable = (): SheetTable => {
    if (!data || rows.length === 0) return { header: null, rows: [] };
    if (headerOn) {
      if (sel) {
        const { r0, r1, c0, c1 } = normSel(sel);
        const header = headerNames(rows[0], colCount, true).slice(c0, c1 + 1);
        return { header, rows: sliceCells(rows, Math.max(r0, 1), c0, r1, c1) };
      }
      return { header: headerNames(rows[0], colCount, true), rows: rows.slice(1) };
    }
    if (sel) {
      const { r0, r1, c0, c1 } = normSel(sel);
      return { header: null, rows: sliceCells(rows, r0, c0, r1, c1) };
    }
    return { header: null, rows };
  };

  const copyAs = (fmt: SheetCopyFormat) => {
    navigator.clipboard?.writeText(serializeSheet(buildTable(), fmt)).catch(() => {});
  };

  const selectAll = () => {
    if (rows.length === 0) return;
    const lastRow = rows.length - 1;
    const lastCol = colCount - 1;
    setSel({ anchor: { r: 0, c: 0 }, focus: { r: lastRow, c: lastCol } });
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
    }
  };

  const inSel = (g: number, c: number): boolean => {
    if (!sel) return false;
    const { r0, r1, c0, c1 } = normSel(sel);
    return g >= r0 && g <= r1 && c >= c0 && c <= c1;
  };

  if (failed) {
    return (
      <div className={cn("flex h-full items-center justify-center p-4 text-xs text-muted-foreground", className)}>
        {t("表格读取失败")}
      </div>
    );
  }

  const headCell = rows[0];

  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)} data-testid="preview-sheet">
      {/* 页签工具行 */}
      <div className="flex items-center gap-1 overflow-x-auto border-b px-2 py-1" data-testid="sheet-tabs">
        {info === null ? (
          <div className="h-5 w-24 animate-pulse rounded bg-muted/60" />
        ) : (
          info.sheets.map((s) => (
            <button
              key={s.name}
              type="button"
              onClick={() => switchSheet(s.name)}
              data-sheet={s.name}
              className={cn(
                "whitespace-nowrap rounded px-2 py-0.5 text-xs transition-colors",
                s.name === activeName
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-muted-foreground hover:bg-muted",
                s.hidden && "opacity-50",
              )}
              title={s.hidden ? t("隐藏工作表") : undefined}
            >
              {s.name}
              {s.hidden ? " ·" : ""}
            </button>
          ))
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-[10px] text-muted-foreground">
          <label className="flex items-center gap-1.5" data-testid="sheet-header-toggle">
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
          {data && (
            <span data-testid="sheet-dims">
              {data.cells.length}/{data.totalRows} 行 × {data.totalCols} 列
            </span>
          )}
        </div>
      </div>
      {data?.truncated && (
        <div className="border-b bg-muted/40 px-3 py-1 text-[10px] text-muted-foreground">
          {t("列数较多，仅展示前 {n} 列", { n: String(MAX_COLS) })}
        </div>
      )}
      {data && data.cells.length < data.totalRows && (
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
            {/* sticky 头:列字母 + 可选首行表头 */}
            <div className="sticky top-0 z-10 border-b bg-background" style={{ left: 0 }}>
              <div
                className="grid text-[10px] leading-[18px] text-muted-foreground"
                style={{ gridTemplateColumns: colsTpl, height: COLHEAD_H }}
              >
                <div />
                {Array.from({ length: colCount }, (_, c) => (
                  <div key={c} className="px-2 text-center">{colLabel(startCol + c)}</div>
                ))}
              </div>
              {headerOn && headCell && (
                <div
                  className="grid bg-muted/40 text-xs font-semibold"
                  style={{ gridTemplateColumns: colsTpl, height: ROW_HEIGHT }}
                >
                  <div className="text-right pr-1 text-[10px] font-normal text-muted-foreground">1</div>
                  {headCell.map((cell, c) => (
                    <div key={c} className="min-w-0 truncate px-2 leading-[26px]">
                      {cellText(cell)}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {/* 虚拟滚动行区 */}
            {data === null ? (
              <div className="h-3/4 w-full animate-pulse bg-muted/20" />
            ) : rows.length === 0 ? (
              <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
                {t("空工作表")}
              </div>
            ) : (
              <div className="relative" style={{ height: totalFlow * ROW_HEIGHT }}>
                <div style={{ position: "absolute", top: vr.padTop, left: 0, right: 0 }}>
                  {Array.from({ length: Math.max(0, vr.end - vr.start) }, (_, i) => {
                    const flow = vr.start + i;
                    const g = flow + hdrOffset;
                    const row = rows[g];
                    if (!row) return null;
                    return (
                      <div
                        key={g}
                        className="grid text-xs"
                        style={{ gridTemplateColumns: colsTpl, height: ROW_HEIGHT }}
                      >
                        <div className="text-right pr-1 text-[10px] leading-[26px] text-muted-foreground">
                          {startRow + g + 1}
                        </div>
                        {row.map((cell, c) => (
                          <div
                            key={c}
                            onMouseDown={(e) => onCellDown(g, c, e)}
                            onMouseEnter={(e) => onCellEnter(g, c, e)}
                            onContextMenu={() => onCellContextMenu(g, c)}
                            className={cn(
                              "min-w-0 truncate px-2 leading-[26px]",
                              cellCls(cell),
                              inSel(g, c) && "bg-primary/10 outline-1 -outline-offset-1 outline-primary/40",
                            )}
                          >
                            {cellText(cell)}
                          </div>
                        ))}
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
            <ContextMenuItem data-copy="csv" onSelect={() => copyAs("csv")}>
              CSV
            </ContextMenuItem>
            <ContextMenuItem data-copy="tsv" onSelect={() => copyAs("tsv")}>
              TSV
            </ContextMenuItem>
            <ContextMenuItem data-copy="json" onSelect={() => copyAs("json")}>
              JSON
            </ContextMenuItem>
            <ContextMenuItem data-copy="yaml" onSelect={() => copyAs("yaml")}>
              YAML
            </ContextMenuItem>
            <ContextMenuItem data-copy="md" onSelect={() => copyAs("md")}>
              {t("Markdown 表格")}
            </ContextMenuItem>
          </MenuGroup>
          <ContextMenuItem onSelect={selectAll}>
            <TextSelect className="mr-2 h-4 w-4" /> {t("全选")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}
