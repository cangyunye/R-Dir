/**
 * 表格预览(v0.55,交互与配色对齐 docs/design/table_view_demo.html 原型):xlsx/xlsm/xlsb/xls/ods 只读展示,
 * v0.56 起 csv/tsv/tab 分隔文本复用同一视图（后端自动 UTF-8/GBK 解码与分隔符嗅探）；
 * 仅表格内容(样式/图表不解析)。
 *
 * 配色:全部走 index.css `.sheet-view` 的 --sv-* CSS 变量,组件不持有颜色——
 * 经典档(默认)为自带浅/深两套固定调色板(与调色盘解耦);v0.64 起可切「跟随调色盘」
 * (根级 html[data-sheet-palette="theme"],设置 → 外观),由主题 token 派生。
 * 浅色默认,html.dark 自动切深色;浏览模式(黑壳)内同样跟随应用深浅主题,不强制深色。
 *
 * 数据面:sheet_info 拿表名/隐藏标记(xlsx 零解析;分隔文本顺带探测实际编码),
 * sheet_read 按 500 行窗懒加载,滚动近底自动续载(过滤态暂停续载,避免搜索时列表跳动);
 * 预览上限 5000 行（10 个窗），到顶停止续载并提示外部打开，避免大表全量进内存。
 *
 * 交互面(demo 原型口径):
 * - sticky 头:列字母+列名一体;角格=全选;列头点击=选整列;行号点击=选整行;
 *   行号列横向滚动冻结(left sticky)
 * - 选区:点击锚点 / Shift 点击延伸 / 拖拽扩展 / 方向键移动 + Shift 扩展(带滚动跟随)
 * - 搜索过滤:已载行内子串匹配(不区分大小写),行号保留原始行号,复制=选区∩可见
 * - 密度:舒适(34px)/紧凑(26px),虚拟滚动行高随动
 * - 复制:工具栏「复制为」下拉 + 右键 MenuGroup + 快速复制(CSV),完成经 App toast 反馈
 * - 斑马纹/悬停行高亮/活动格 ring/选中单元格 bg+ring/网格分隔线
 * 弹层打开时全局快捷键分发暂停,组件内 keydown 自理(TextDiffDialog 同路径)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ClipboardCopy,
  Copy,
  ExternalLink,
  Grid2X2,
  Moon,
  MoveHorizontal,
  RotateCcw,
  Search,
  Sun,
  TextSelect,
  UnfoldHorizontal,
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
import { sheetInfo, sheetRead, sheetSearch } from "@/lib/api";
import {
  colLabel,
  headerNames,
  serializeSheet,
  type SheetCell,
  type SheetCopyFormat,
  type SheetTable,
} from "@/lib/sheet-serialize";
import { loadPreviewPrefs } from "@/lib/persist";
import type {
  SheetData,
  SheetInfo,
  SheetSearchHit,
  SheetSearchResult,
  SheetSearchScope,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";

/** 首窗/续载行数(后端防御上限 2000) */
const WINDOW_ROWS = 500;
/** 预览行数上限：10 个 500 行窗（约 5000 行）。达到后停止续载，避免大表全量进内存；
 *  只是预览定位，完整内容走「外部打开」。 */
const PREVIEW_ROW_WINDOWS = 10;
const PREVIEW_ROW_CAP = WINDOW_ROWS * PREVIEW_ROW_WINDOWS;
/** 宽表保护：即便行数没到 5000，预览最多约 20 万个单元格（256 列时约 1000 行），
 *  避免宽表在 5000 行上限下把前端内存吃满。 */
const PREVIEW_CELL_CAP = 200_000;
/** 展示与复制共用的列数封顶(后端硬上限 512) */
const MAX_COLS = 256;
/** 手动列宽范围(px):太窄抓不住手柄,太宽会把内容推出屏幕 */
const COL_W_MIN = 40;
const COL_W_MAX = 1200;
/** 按内容自适应上限(ch):超长文本列不一次摊满屏幕,留给手动拖动 */
const COL_FIT_MAX_CH = 60;
/** 列数不超过该值才提供「全部列自适应」:宽表只按选区摊开,避免一次展开几十列 */
const FIT_ALL_MAX_COLS = 20;

/** 「全部列自适应」入口条件(列数 ≤ 20 且非空);宽表只保留「所选列自适应」 */
export function fitAllVisibleFor(colCount: number): boolean {
  return colCount > 0 && colCount <= FIT_ALL_MAX_COLS;
}
/** 行号槽宽(px) */
const GUTTER_W = 44;
/** sticky 表头高度(px,列字母+列名两行,demo 口径) */
const HEADER_H = 40;
/** 虚拟滚动缓冲行(±) */
const VR_BUFFER = 6;
/** 拖选自动滚动:网格边缘感应区宽度(px) */
const AUTOSCROLL_EDGE = 28;
/** 拖选自动滚动:单帧最大步长(px) */
const AUTOSCROLL_MAX_STEP = 22;
/** v0.63 全量搜索命中收集上限(与后端口径一致) */
const SEARCH_MAX_HITS = 500;
/** v0.63 搜索防抖(ms):避免大表每敲一键就重解析 */
const SEARCH_DEBOUNCE_MS = 400;
/** v0.63 跳转命中时的上文行数(命中行前留一点上下文) */
const JUMP_CONTEXT_ROWS = 20;

/** 密度:舒适 34px / 紧凑 26px(默认舒适,与 demo 原型一致) */
type Density = "comfortable" | "compact";

/** 配色覆盖:auto 跟随应用深浅色(默认);light/dark 为会话级手动覆盖,
 *  应用主题一旦变更即回归 auto(避免"点过一次就再不跟随"的陷阱) */
type SheetScheme = "auto" | "light" | "dark";
const ROW_H: Record<Density, number> = { comfortable: 34, compact: 26 };

/** 复制格式(demo 口径 + 保留 YAML);label 在组件内 t() 化(Markdown/HTML 需词表) */
const COPY_FORMATS: SheetCopyFormat[] = ["csv", "tsv", "json", "yaml", "md", "html"];

/** 格式展示名(CSV/TSV/JSON/YAML/Markdown/HTML 均为通用缩写/专名,无需词表) */
function formatLabel(fmt: SheetCopyFormat): string {
  switch (fmt) {
    case "csv": return "CSV";
    case "tsv": return "TSV";
    case "json": return "JSON";
    case "yaml": return "YAML";
    case "md": return "Markdown";
    case "html": return "HTML";
  }
}

/** 选区(网格坐标,行含表头行 0) */
interface Sel {
  anchor: { r: number; c: number };
  focus: { r: number; c: number };
}

/** 实际预览行上限：窄表 5000 行；宽表按约 20 万单元格折算到 500 行窗。 */
export function previewRowCapFor(cols: number): number {
  if (cols <= 0) return PREVIEW_ROW_CAP;
  const rowsByCells = Math.max(WINDOW_ROWS, Math.floor(PREVIEW_CELL_CAP / cols));
  const windows = Math.max(1, Math.ceil(rowsByCells / WINDOW_ROWS));
  return Math.min(PREVIEW_ROW_CAP, windows * WINDOW_ROWS);
}

function normSel(sel: Sel) {
  return {
    r0: Math.min(sel.anchor.r, sel.focus.r),
    r1: Math.max(sel.anchor.r, sel.focus.r),
    c0: Math.min(sel.anchor.c, sel.focus.c),
    c1: Math.max(sel.anchor.c, sel.focus.c),
  };
}

/** 左键拖拽态:window 监听接管指针,进入边缘感应区时 rAF 自动滚动并扩展选区 */
interface DragState {
  x: number;
  y: number;
  raf: number | null;
  move: (e: MouseEvent) => void;
  up: () => void;
}

/** 单元格展示文本(空单元留白;布尔与 CSV 口径一致 TRUE/FALSE;日期时间 T→空格) */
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

/** 分隔文本的数字外观（纯展示右对齐，不改单元格内容/复制口径）。
 *  只认规范整数/小数：排除前导零（00123）、正号、千分位、百分号与指数。 */
function isNumericText(s: string): boolean {
  return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(s);
}

/** 类型 → 展示对齐/着色(数字右对齐 tabular-nums,日期族/错误按类型着色)。
 *  类型色走 --sv-* 变量:随表格实际生效的浅深翻转(含 data-mode 强制),不跟 html.dark。 */
function cellCls(cell: SheetCell | undefined, plainNumeric = false): string {
  if (!cell) return "";
  switch (cell.t) {
    case "i": case "f": return "text-right tabular-nums";
    case "s": return plainNumeric && isNumericText(cell.v) ? "text-right tabular-nums" : "";
    case "d": return "text-[var(--sv-date)]";
    case "dt": case "tm": return "text-[var(--sv-datetime)]";
    case "dur": return "text-[var(--sv-duration)]";
    case "b": return "opacity-80";
    case "err": return "text-[var(--sv-error)] font-semibold";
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

/** 斑马纹底色(奇偶行,基于原始网格行号,过滤/滚动下条纹稳定) */
function stripeOf(g: number, selected: boolean): string {
  if (selected) return "bg-[var(--sv-sel-bg)]";
  return g % 2 === 1 ? "bg-[var(--sv-surface-2)]" : "bg-[var(--sv-surface)]";
}

/**
 * 拖选自动滚动速度:指针落在可用区边缘感应区内或越界时,按越界距离给出
 * 每帧滚动步长(px)。进入边缘 1px 也给最小步长,保证「贴边必定动」。
 * 导出供单测直接验证四向/角落/阈值内行为。
 */
export function autoScrollVelocity(
  pointer: { x: number; y: number },
  rect: { left: number; top: number; right: number; bottom: number },
  edge = AUTOSCROLL_EDGE,
  maxStep = AUTOSCROLL_MAX_STEP,
): { dx: number; dy: number } {
  const step = (distance: number) => Math.min(maxStep, Math.max(3, Math.round(distance / 2)));
  let dx = 0;
  let dy = 0;
  if (pointer.x < rect.left + edge) dx = -step(rect.left + edge - pointer.x);
  else if (pointer.x > rect.right - edge) dx = step(pointer.x - (rect.right - edge));
  if (pointer.y < rect.top + edge) dy = -step(rect.top + edge - pointer.y);
  else if (pointer.y > rect.bottom - edge) dy = step(pointer.y - (rect.bottom - edge));
  return { dx, dy };
}

export function SheetView({
  path,
  className,
  onToast,
  onOpenExternal,
}: {
  path: string;
  className?: string;
  /** 复制成功等操作反馈(App.flashClipboardTip 下发;缺省静默) */
  onToast?: (text: string) => void;
  /** 达到预览行数上限时的「外部打开」（缺省只显示提示） */
  onOpenExternal?: (path: string) => void;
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
  /** 手动列宽覆盖(列索引 → CSS 轨道值,如 "320px" / "38ch");仅本次会话,换文件/切表清空 */
  const [colWidths, setColWidths] = useState<Record<number, string>>({});
  const [expandedMenu, setExpandedMenu] = useState<string | null>(null);
  /** 应用深色态响应式(菜单 portal 在 body 下,需要主动带 data-mode) */
  const [htmlDark, setHtmlDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  );
  /** 用户手动配色覆盖(auto 跟随应用浅深色;light/dark 显式) */
  const [scheme, setScheme] = useState<SheetScheme>("auto");
  /** 已访问工作表的行窗缓存:切页签免重载(行窗 500/表,量级可控) */
  const cacheRef = useRef<Map<string, SheetData>>(new Map());
  /** 当前激活表的实时引用:慢 promise 晚到时防串页(闭包里的 state 是旧值) */
  const activeRef = useRef<string | null>(null);
  const pendingRef = useRef(false);
  /** 行窗请求序号:跳转/切表后旧响应作废(不能依赖 pending 布尔) */
  const windowReqRef = useRef(0);
  /** 待定位的搜索命中(窗口数据到达后选中对应单元格) */
  const pendingJumpRef = useRef<{ sheet: string; row: number; col: number } | null>(null);
  /** v0.63 全量搜索:范围(会话级,默认当前表) / 结果 / 进行中 / 面板开合 */
  const [searchScope, setSearchScope] = useState<SheetSearchScope>("current");
  const [searchResult, setSearchResult] = useState<SheetSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [resultsOpen, setResultsOpen] = useState(false);
  /** 预算超限后用户点「仍然搜索」→ 本文件后续查询不再限预算(换文件复位) */
  const budgetBypassRef = useRef(false);
  /** 本文件已完成的查询结果缓存(scope+sheet+query → 结果;预算超限结果不缓存) */
  const searchCacheRef = useRef<Map<string, SheetSearchResult>>(new Map());
  const searchReqRef = useRef(0);
  /** 回车在命中列表里循环跳转 */
  const hitCursorRef = useRef(0);
  /** 手动重跑搜索(「仍然搜索」) */
  const [searchTick, setSearchTick] = useState(0);
  /** 结果窗口里当前选中的命中行（单击选中、双击跳转，Excel 查找全部口径） */
  const [activeHit, setActiveHit] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 拖拽选区状态(结束/卸载时统一清理 window 监听与 rAF) */
  const dragRef = useRef<DragState | null>(null);
  /** 列宽拖拽态:手柄上 pointer capture;clientX 为 zoom 后视觉坐标,按 ratio 折回布局 px */
  /** 列头拖选态:按下后横向拖过其他列头扩展选区 */
  const colSelectRef = useRef(false);
  const colResizeRef = useRef<{
    col: number;
    startX: number;
    startW: number;
    ratio: number;
    /** 起点时的完整轨道快照(不含行号槽),避免逐帧读 state */
    tracks: string[];
    width: number | null;
  } | null>(null);
  const rowH = ROW_H[density];

  const fetchWindow = useCallback(
    (sheet: string, fromRow: number, force = false) => {
      // 串行续载;跳转(force)允许插队,旧请求经序号作废
      if (pendingRef.current && !force) return;
      pendingRef.current = true;
      const seq = ++windowReqRef.current;
      sheetRead(path, sheet, fromRow, fromRow + WINDOW_ROWS - 1, MAX_COLS)
        .then((d) => {
          if (!d || seq !== windowReqRef.current) return;
          const prev = cacheRef.current.get(sheet);
          const jumping = pendingJumpRef.current?.sheet === sheet;
          // v0.63：续载判据按绝对行号（startRow + 已载行数），修复数据从非 0 行起始时重叠；
          // 跳转时强制替换窗口，保证命中行落在窗口内且从顶部可见。
          const merged: SheetData =
            !jumping && prev && fromRow > 0 && prev.startRow + prev.cells.length === fromRow
              ? { ...d, startRow: prev.startRow, cells: [...prev.cells, ...d.cells] }
              : d;
          cacheRef.current.set(sheet, merged);
          // 只在仍然激活该表时落 state(切页后晚到的旧响应直接进缓存)
          if (activeRef.current !== sheet) return;
          setData(merged);
          const jump = pendingJumpRef.current;
          if (jump && jump.sheet === sheet) {
            pendingJumpRef.current = null;
            const r = jump.row - merged.startRow;
            const c = jump.col - merged.startCol;
            setScrollTop(0);
            if (scrollRef.current) scrollRef.current.scrollTop = 0;
            if (r >= 0 && r < merged.cells.length && c >= 0 && c < (merged.cells[r]?.length ?? 0)) {
              setSel({ anchor: { r, c }, focus: { r, c } });
            }
          }
        })
        .catch(() => {
          if (seq === windowReqRef.current && pendingJumpRef.current?.sheet === sheet) {
            pendingJumpRef.current = null;
          }
        })
        .finally(() => {
          if (seq === windowReqRef.current) pendingRef.current = false;
        });
    },
    [path],
  );

  const switchSheet = useCallback(
    (name: string, opts?: { keepSearch?: boolean }) => {
      setSel(null);
      setColWidths({});
      // 手动切表取消未完成的命中跳转（避免页签切换后仍按旧命中定位）
      if (!opts?.keepSearch) pendingJumpRef.current = null;
      if (!opts?.keepSearch) setFilter("");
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

  /** v0.63 跳转到搜索命中：切到命中表 → 以命中行为基准加载窗口 → 选中单元格。
   *  保留查询与结果面板；scope=current 时效果随 activeName 自动重搜当前表。 */
  const jumpToHit = useCallback(
    (hit: SheetSearchHit, index?: number) => {
      // 结果窗口保持打开（Excel 查找全部：双击一条后还能继续双击下一条）
      if (typeof index === "number") setActiveHit(index);
      setSel(null);
      pendingJumpRef.current = { sheet: hit.sheet, row: hit.row, col: hit.col };
      if (activeRef.current !== hit.sheet) {
        activeRef.current = hit.sheet;
        setActiveName(hit.sheet);
        setColWidths({});
        const cached = cacheRef.current.get(hit.sheet);
        setData(cached ?? null);
      }
      const fromRow = Math.max(0, hit.row - JUMP_CONTEXT_ROWS);
      fetchWindow(hit.sheet, fromRow, true);
    },
    [fetchWindow],
  );

  // 打开文件:取工作簿摘要,默认落第一个可见表
  useEffect(() => {
    let cancelled = false;
    cacheRef.current.clear();
    searchCacheRef.current.clear();
    pendingJumpRef.current = null;
    budgetBypassRef.current = false;
    setInfo(null);
    setActiveName(null);
    setData(null);
    setFailed(false);
    setSel(null);
    setColWidths({});
    setFilter("");
    setSearchResult(null);
    setSearching(false);
    setSearchError(false);
    setActiveHit(null);
    setResultsOpen(false);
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

  // 应用深浅色切换监听(菜单门户配色跟随;v0.55.1 同时把手动配色覆盖重置为 auto,
  // 修复「xlsx 预览不随应用浅深主题同步」——覆盖只在本轮主题内有效)
  useEffect(() => {
    const ob = new MutationObserver(() => {
      setHtmlDark(document.documentElement.classList.contains("dark"));
      setScheme("auto");
    });
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => ob.disconnect();
  }, []);

  // 视口高度测量(虚拟滚动的 viewportH)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // v0.63 全量搜索：查询 / 范围 / 当前表变化后防抖 400ms 调后端整表扫描。
  // 结果面板展示跨表命中；网格内原有「已载行过滤」仍即时生效，两者并存。
  useEffect(() => {
    const q = filter.trim();
    searchReqRef.current += 1;
    if (!q || !activeName || !info) {
      setSearching(false);
      setSearchError(false);
      setSearchResult(null);
      setActiveHit(null);
      setResultsOpen(false);
      return;
    }
    const cacheKey = `${searchScope}\u0000${searchScope === "current" ? activeName : ""}\u0000${q.toLowerCase()}`;
    const cached = searchCacheRef.current.get(cacheKey);
    if (cached) {
      setSearching(false);
      setSearchError(false);
      setSearchResult(cached);
      setResultsOpen(true);
      return;
    }
    setSearching(true);
    setSearchError(false);
    setSearchResult(null);
    setActiveHit(null);
    setResultsOpen(true);
    const req = searchReqRef.current;
    const budgetMb = loadPreviewPrefs().sheetSearchBudgetMb;
    const timer = window.setTimeout(() => {
      const budgetBytes = budgetBypassRef.current || budgetMb <= 0 ? 0 : budgetMb * 1024 * 1024;
      sheetSearch(
        path,
        searchScope === "current" ? activeName : null,
        searchScope,
        q,
        SEARCH_MAX_HITS,
        budgetBytes,
      )
        .then((r) => {
          if (req !== searchReqRef.current) return;
          if (!r) {
            setSearchResult(null);
            return;
          }
          // 预算超限结果不缓存：解除限制/换查询后可重新发起
          if (!r.budgetExceeded) searchCacheRef.current.set(cacheKey, r);
          setSearchResult(r);
        })
        .catch(() => {
          if (req === searchReqRef.current) {
            setSearchResult(null);
            setSearchError(true);
          }
        })
        .finally(() => {
          if (req === searchReqRef.current) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [filter, searchScope, activeName, path, info, searchTick]);

  const rows = data?.cells ?? [];
  const colCount = rows[0]?.length ?? 0;
  /** 实际预览行上限：窄表 5000 行；宽表按单元格总量折算到 500 行窗（256 列 ≈ 1000 行） */
  const previewRowCap = useMemo(() => previewRowCapFor(colCount), [colCount]);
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

  // 虚拟滚动(行高随密度;本地计算)
  const vr = useMemo(() => {
    const start = Math.max(0, Math.floor(scrollTop / rowH) - VR_BUFFER);
    const end = Math.min(totalFlow, Math.ceil((scrollTop + viewportH) / rowH) + VR_BUFFER);
    return { start, end, padTop: start * rowH, padBottom: Math.max(0, totalFlow - end) * rowH };
  }, [totalFlow, scrollTop, viewportH, rowH]);

  // 列内容宽度样本(ch,未截断;取前 100 行):自动列宽与「按内容自适应」共用
  const contentWidths = useMemo(() => {
    const sample = rows.slice(0, 100);
    return Array.from({ length: colCount }, (_, c) => {
      let m = 4;
      for (const row of sample) {
        const w = displayWidth(row[c]);
        if (w > m) m = w;
      }
      return m;
    });
  }, [rows, colCount]);

  /** 默认自动列宽轨道(clamp 6~32ch);未手动调整的列沿用 */
  const autoTrack = (c: number) =>
    `${Math.round(Math.min(Math.max((contentWidths[c] ?? 4) + 2, 6), 32))}ch`;
  /** 实际轨道:手动覆盖优先,其余走自动估算 */
  const trackAt = (c: number) => colWidths[c] ?? autoTrack(c);

  // 整表列宽模板:px 与 ch 混排(被拖动/自适应的列用固定 px 或放宽的 ch)
  const colsTpl = useMemo(
    () => `${GUTTER_W}px ${Array.from({ length: colCount }, (_, c) => trackAt(c)).join(" ")}`,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentWidths, colWidths, colCount],
  );

  /** 按内容自适应宽度(ch):不受自动 32ch 上限约束,但封顶 COL_FIT_MAX_CH */
  const fitCh = (c: number) =>
    Math.round(Math.min(Math.max((contentWidths[c] ?? 4) + 3, 6), COL_FIT_MAX_CH));

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    // 近底 2 屏内预取下一窗(过滤态暂停续载,避免搜索时列表跳动)
    if (
      !filter.trim() &&
      !pendingRef.current &&
      data &&
      data.cells.length < Math.min(data.totalRows, previewRowCap) &&
      el.scrollTop + el.clientHeight * 2 >= totalFlow * rowH
    ) {
      // v0.63：续载起点按绝对行号（跳转后窗口不一定从 0 行开始）
      fetchWindow(activeRef.current!, data.startRow + data.cells.length);
    }
  };

  /** 命中点下的单元格(数据属性由渲染层挂上;jsdom 无 elementFromPoint 时安全跳过) */
  const cellAt = (x: number, y: number): { r: number; c: number } | null => {
    if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") return null;
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const cell = el?.closest?.("[data-sheet-cell]") as HTMLElement | null;
    if (!cell) return null;
    const r = Number(cell.dataset.r);
    const c = Number(cell.dataset.c);
    return Number.isFinite(r) && Number.isFinite(c) ? { r, c } : null;
  };

  /** 把选区焦点扩到指针处:越界坐标先夹回网格可视区(顶部让出 sticky 头、右下让出滚动条) */
  const extendSelectionTo = (x: number, y: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = Math.min(Math.max(x, rect.left + 1), rect.left + el.clientWidth - 2);
    const py = Math.min(Math.max(y, rect.top + HEADER_H + 1), rect.top + el.clientHeight - 2);
    const target = cellAt(px, py);
    if (!target) return;
    setSel((s) => {
      if (!s || (s.focus.r === target.r && s.focus.c === target.c)) return s;
      return { ...s, focus: target };
    });
  };

  const endDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    if (d.raf !== null) cancelAnimationFrame(d.raf);
    window.removeEventListener("mousemove", d.move);
    window.removeEventListener("mouseup", d.up);
    window.removeEventListener("blur", d.up);
    dragRef.current = null;
  };

  /** 边缘自动滚动帧:滚动后重新命中边缘下的单元格;指针回到安全区即停 */
  const autoScrollTick = () => {
    const d = dragRef.current;
    const el = scrollRef.current;
    if (!d || !el) return;
    const rect = el.getBoundingClientRect();
    const { dx, dy } = autoScrollVelocity(
      { x: d.x, y: d.y },
      {
        left: rect.left,
        top: rect.top + HEADER_H,
        right: rect.left + el.clientWidth,
        bottom: rect.top + el.clientHeight,
      },
    );
    if (!dx && !dy) {
      d.raf = null;
      return;
    }
    if (dx) el.scrollLeft += dx;
    if (dy) el.scrollTop += dy;
    // 滚动触发的续载/虚拟行渲染在下一帧才落 DOM,因此每帧都重新命中
    extendSelectionTo(d.x, d.y);
    d.raf = requestAnimationFrame(autoScrollTick);
  };

  const maybeStartAutoScroll = () => {
    const d = dragRef.current;
    if (!d || d.raf !== null) return;
    d.raf = requestAnimationFrame(autoScrollTick);
  };

  /** 左键按下:锚点/扩展由 onCellDown 落定,这里接住整个拖拽周期 */
  const beginDrag = (x: number, y: number) => {
    endDrag();
    const d: DragState = {
      x,
      y,
      raf: null,
      move: (e) => {
        const cur = dragRef.current;
        if (!cur) return;
        cur.x = e.clientX;
        cur.y = e.clientY;
        extendSelectionTo(cur.x, cur.y);
        maybeStartAutoScroll();
      },
      up: () => endDrag(),
    };
    dragRef.current = d;
    window.addEventListener("mousemove", d.move);
    window.addEventListener("mouseup", d.up);
    window.addEventListener("blur", d.up);
  };

  // 卸载时清掉拖拽监听(指针未松开就切走预览)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => endDrag(), []);

  const onCellDown = (g: number, c: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setSel((s) =>
      e.shiftKey && s ? { ...s, focus: { r: g, c } } : { anchor: { r: g, c }, focus: { r: g, c } },
    );
    beginDrag(e.clientX, e.clientY);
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
  /** 选整列;extend=Shift 点击时保留锚点、只移动焦点列 */
  const selectColumn = (c: number, extend = false) => {
    if (rows.length === 0) return;
    const last = rows.length - 1;
    setSel((s) =>
      extend && s
        ? { ...s, focus: { r: last, c } }
        : { anchor: { r: Math.min(hdrOffset, last), c }, focus: { r: last, c } },
    );
    focusGrid();
  };

  /** 列头拖选:按下即选整列,横向拖过其他列头扩展选区(「所选列自适应」按这段列摊开) */
  const onColHeadDown = (c: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // 右侧拖宽手柄自行处理(避免改宽顺带改选区)
    if ((e.target as HTMLElement).dataset.sheetColResize !== undefined) return;
    e.preventDefault();
    selectColumn(c, e.shiftKey);
    colSelectRef.current = true;
  };
  const onColHeadEnter = (c: number, e: React.MouseEvent) => {
    if (!colSelectRef.current || e.buttons !== 1) return;
    const last = Math.max(0, rows.length - 1);
    setSel((s) => (s ? { ...s, focus: { r: last, c } } : s));
  };
  // 松开鼠标结束列头拖选(光标移出表头也不会卡住)
  useEffect(() => {
    const up = () => {
      colSelectRef.current = false;
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  /** 双击列边界:该列按内容自适应(放宽到 COL_FIT_MAX_CH,不受自动 32ch 上限) */
  const fitColumn = (c: number) => {
    setColWidths((prev) => ({ ...prev, [c]: `${fitCh(c)}ch` }));
  };

  /** 右键「所选列自适应」:只摊开用户选中的列,不做整表展开 */
  const fitSelectedColumns = () => {
    if (!sel) return;
    const { c0, c1 } = normSel(sel);
    setColWidths((prev) => {
      const next = { ...prev };
      for (let c = c0; c <= c1; c++) next[c] = `${fitCh(c)}ch`;
      return next;
    });
  };

  /** 右键「全部列自适应」:仅列数 ≤ FIT_ALL_MAX_COLS 时提供,宽表避免一次摊开 */
  const fitAllColumns = () => {
    if (colCount === 0 || colCount > FIT_ALL_MAX_COLS) return;
    const next: Record<number, string> = {};
    for (let c = 0; c < colCount; c++) next[c] = `${fitCh(c)}ch`;
    setColWidths(next);
  };

  const resetAllColumns = () => setColWidths({});

  /** 列宽拖拽:pointer capture 接管,逐帧直写容器 CSS 变量(--sv-cols),
   *  避免 256 列宽表每帧重渲染整屏单元格;松手才落 state。 */
  const startColResize = (c: number, e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const headEl = e.currentTarget.parentElement;
    // 与 FileList 名称列同口径:offsetWidth 是布局宽,rect 是 zoom 后视觉宽
    const startW = headEl?.offsetWidth ?? 0;
    if (startW <= 0) return;
    const rect = headEl?.getBoundingClientRect();
    const ratio = rect && rect.width > 0 ? rect.width / startW : 1;
    colResizeRef.current = {
      col: c,
      startX: e.clientX,
      startW,
      ratio: ratio > 0 ? ratio : 1,
      tracks: Array.from({ length: colCount }, (_, i) => trackAt(i)),
      width: null,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const moveColResize = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = colResizeRef.current;
    if (!d) return;
    // 视觉位移 → 布局位移;2px 以内视为单击(避免点一下边界就冻结自动宽)
    const dx = (e.clientX - d.startX) / d.ratio;
    if (d.width === null && Math.abs(dx) < 2) return;
    d.width = Math.round(Math.min(COL_W_MAX, Math.max(COL_W_MIN, d.startW + dx)));
    const tracks = d.tracks.slice();
    tracks[d.col] = `${d.width}px`;
    scrollRef.current?.style.setProperty("--sv-cols", `${GUTTER_W}px ${tracks.join(" ")}`);
  };
  const endColResize = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = colResizeRef.current;
    colResizeRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!d || d.width === null) return;
    setColWidths((prev) => ({ ...prev, [d.col]: `${d.width}px` }));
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
      if (top < el.scrollTop + HEADER_H) {
        el.scrollTop = Math.max(0, top - HEADER_H);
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
        fmt: formatLabel(fmt),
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
      endDrag();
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
  /** 分隔文本（csv/tsv/tab）的数字外观右对齐：字符串值保持原样，只影响展示 */
  const plainNumeric = info?.encoding !== undefined;
  /** 当前实际配色(菜单门户需要显式复刻 .sheet-view 变量与 data-mode) */
  const darkPalette = scheme === "light" ? false : scheme === "dark" ? true : htmlDark;
  /** data-mode:auto 交给 html.dark CSS 变量;显式覆盖时直给 */
  const modeAttr = scheme === "auto" ? undefined : scheme;
  const toggleScheme = () => {
    setScheme(darkPalette ? "light" : "dark");
  };
  const menuCls = cn(
    "sheet-view min-w-36 border-[var(--sv-line-strong)] bg-[var(--sv-surface)] text-[var(--sv-text)]",
  );

  if (failed) {
    return (
      <div
        className={cn("sheet-view flex h-full items-center justify-center p-4 text-xs", className)}
        data-mode={modeAttr}
      >
        <span className="text-[var(--sv-muted)]">{t("表格读取失败")}</span>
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
    <div
      className={cn("sheet-view relative flex h-full min-h-0 flex-col", className)}
      data-mode={modeAttr}
      data-testid="preview-sheet"
    >
      {/* 页签栏(demo 式下划线页签) */}
      <div
        className="flex items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-[var(--sv-line)] bg-[var(--sv-surface)] px-2"
        data-testid="sheet-tabs"
      >
        {info === null ? (
          <div className="my-2 h-5 w-24 animate-pulse rounded bg-[var(--sv-surface-2)]" />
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
                  ? "border-[var(--sv-accent)] font-semibold text-[var(--sv-accent)]"
                  : "border-transparent text-[var(--sv-muted)] hover:text-[var(--sv-text)]",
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
      {/* 工具栏:搜索 + 范围 + 表头开关 + 密度 + 复制 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sv-line)] bg-[var(--sv-surface)] px-2 py-1.5">
        <div className="relative flex min-w-40 flex-1 items-center gap-1 sm:max-w-[22rem]">
          <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-[var(--sv-line-strong)] bg-[var(--sv-surface)] px-2 text-[var(--sv-faint)] focus-within:border-[var(--sv-accent)]">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <input
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setSel(null);
                hitCursorRef.current = 0;
              }}
              onFocus={() => {
                if (searchResult) setResultsOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchResult && searchResult.hits.length > 0) {
                  e.preventDefault();
                  const hits = searchResult.hits;
                  const i = hitCursorRef.current % hits.length;
                  hitCursorRef.current = (i + 1) % hits.length;
                  jumpToHit(hits[i], i);
                }
              }}
              placeholder={t("搜索表格内容…")}
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--sv-text)] outline-none placeholder:text-[var(--sv-faint)]"
              data-testid="sheet-search"
              aria-label={t("搜索表格内容…")}
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-[var(--sv-hover)]"
                title={t("清空搜索")}
                aria-label={t("清空搜索")}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </label>
          {/* v0.63 搜索范围：当前工作表 / 全部工作表（两者都由后端扫描整表全部行） */}
          <div className="relative shrink-0">
            <select
              value={searchScope}
              onChange={(e) => {
                setSearchScope(e.target.value as SheetSearchScope);
                hitCursorRef.current = 0;
              }}
              data-testid="sheet-search-scope"
              aria-label={t("搜索范围")}
              title={t("搜索范围")}
              className="h-7 appearance-none rounded-md border border-[var(--sv-line-strong)] bg-[var(--sv-surface)] pl-1.5 pr-5 text-[11px] text-[var(--sv-text)] outline-none focus:border-[var(--sv-accent)]"
            >
              <option value="current">{t("当前")}</option>
              <option value="all">{t("全表")}</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-1 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--sv-muted)]" />
          </div>

        </div>
        <label
          className="flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--sv-muted)]"
          data-testid="sheet-header-toggle"
        >
          <Checkbox
            id="sheet-header-on"
            checked={headerOn}
            onCheckedChange={(v) => {
              setHeaderOn(v === true);
              setSel(null);
            }}
            className="size-3.5 border-[var(--sv-line-strong)] data-[state=checked]:border-[var(--sv-accent)] data-[state=checked]:bg-[var(--sv-accent)] data-[state=checked]:text-[var(--sv-accent-ink)]"
          />
          {t("首行作表头")}
        </label>
        <div
          className="flex shrink-0 gap-0.5 rounded-md border border-[var(--sv-line-strong)] bg-[var(--sv-surface-2)] p-0.5"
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
                  ? "bg-[var(--sv-surface)] font-semibold text-[var(--sv-text)] shadow-sm"
                  : "text-[var(--sv-muted)] hover:text-[var(--sv-text)]",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--sv-line-strong)] px-2 text-[10px] text-[var(--sv-text)] transition-colors hover:bg-[var(--sv-hover)]"
              data-testid="sheet-copy-as-menu"
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
              {t("复制为")}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={menuCls} data-mode={darkPalette ? "dark" : undefined}>
            {COPY_FORMATS.map((fmt) => (
              <DropdownMenuItem key={fmt} data-copy={fmt} onSelect={() => copyAs(fmt)}>
                {formatLabel(fmt)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          type="button"
          onClick={() => copyAs("csv")}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--sv-accent)] bg-[var(--sv-accent)] px-2 text-[10px] font-medium text-[var(--sv-accent-ink)] transition-colors hover:border-[var(--sv-accent-strong)] hover:bg-[var(--sv-accent-strong)]"
          title={t("复制选区（CSV）")}
          data-testid="sheet-quick-copy"
        >
          <Copy className="h-3.5 w-3.5" />
          {t("复制")}
        </button>
        <button
          type="button"
          onClick={toggleScheme}
          className="flex h-7 shrink-0 items-center justify-center rounded-md border border-[var(--sv-line-strong)] px-2 text-[var(--sv-text)] transition-colors hover:bg-[var(--sv-hover)]"
          title={darkPalette ? t("切换到浅色主题") : t("切换到深色主题")}
          aria-label={darkPalette ? t("切换到浅色主题") : t("切换到深色主题")}
          data-testid="sheet-theme-toggle"
        >
          {darkPalette ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* v0.63 全工作簿搜索结果窗口（Excel「查找全部」口径）：单击选中、双击跳转，
          跳转后窗口保持打开（可连续双击多条）；X / 清空查询 / 换文件时关闭。 */}
      {resultsOpen && filter.trim() && (
        <div
          data-testid="sheet-search-results"
          className="absolute right-3 top-24 z-30 flex max-h-[62%] w-[min(480px,calc(100%-1.5rem))] flex-col overflow-hidden rounded-lg border border-[var(--sv-line-strong)] bg-[var(--sv-surface)] shadow-xl"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setResultsOpen(false);
            }
          }}
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-[var(--sv-line)] px-2.5 py-1.5 text-[11px] text-[var(--sv-text)]">
            <span className="min-w-0 flex-1 truncate font-medium">
              {searching
                ? t("搜索中…")
                : searchError
                  ? t("搜索失败")
                  : searchResult?.budgetExceeded
                    ? t("搜索未执行")
                    : searchResult
                      ? searchScope === "all"
                        ? t("全工作簿 {n} 处匹配", { n: searchResult.totalHits.toLocaleString() })
                        : t("当前工作表 {n} 处匹配", { n: searchResult.totalHits.toLocaleString() })
                      : t("搜索中…")}
            </span>
            <span className="shrink-0 rounded bg-[var(--sv-surface-2)] px-1 py-0.5 text-[10px] text-[var(--sv-muted)]">
              {searchScope === "current" ? t("当前") : t("全表")}
            </span>
            <button
              type="button"
              data-testid="sheet-search-close"
              onClick={() => setResultsOpen(false)}
              title={t("关闭")}
              aria-label={t("关闭")}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--sv-muted)] transition-colors hover:bg-[var(--sv-hover)] hover:text-[var(--sv-text)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>

          {searchResult?.budgetExceeded ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2 text-[11px] leading-5 text-[var(--sv-text)]">
              <p>
                {t("全量搜索预计占用约 {mb} MB（上限 {limit} MB），建议用 Excel 等软件打开。", {
                  mb: String(Math.max(1, Math.ceil(searchResult.estimatedBytes / 1024 / 1024))),
                  limit: String(Math.max(0, loadPreviewPrefs().sheetSearchBudgetMb)),
                })}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="sheet-search-force"
                  onClick={() => {
                    budgetBypassRef.current = true;
                    searchCacheRef.current.clear();
                    setSearchTick((n) => n + 1);
                  }}
                  className="rounded border border-[var(--sv-line-strong)] px-2 py-1 text-[11px] text-[var(--sv-accent)] transition-colors hover:bg-[var(--sv-hover)]"
                >
                  {t("仍然搜索")}
                </button>
                {onOpenExternal && (
                  <button
                    type="button"
                    data-testid="sheet-search-open-external"
                    onClick={() => onOpenExternal(path)}
                    className="flex items-center gap-1 rounded border border-[var(--sv-line-strong)] px-2 py-1 text-[11px] text-[var(--sv-text)] transition-colors hover:bg-[var(--sv-hover)]"
                  >
                    <ExternalLink className="h-3 w-3" /> {t("用 Excel 打开")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {searchResult?.columnTruncated && (
                <div className="shrink-0 border-b border-[var(--sv-line)] bg-[var(--sv-surface-2)] px-2.5 py-1 text-[10px] text-[var(--sv-muted)]">
                  {t("仅搜索前 {n} 列", { n: String(MAX_COLS) })}
                </div>
              )}
              {searchResult && searchResult.hits.length > 0 && (
                <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1.6fr)] gap-2 border-b border-[var(--sv-line)] bg-[var(--sv-surface-2)] px-2.5 py-1 text-[10px] text-[var(--sv-muted)]">
                  <span>{t("工作表")}</span>
                  <span>{t("单元格")}</span>
                  <span>{t("内容")}</span>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {searching && !searchResult ? (
                  <div className="px-2 py-3 text-center text-[11px] text-[var(--sv-muted)]">
                    {t("搜索中…")}
                  </div>
                ) : searchError ? (
                  <div className="px-2 py-3 text-center text-[11px] text-[var(--sv-muted)]">
                    {t("搜索失败，请换个搜索词重试")}
                  </div>
                ) : searchResult && searchResult.hits.length > 0 ? (
                  searchResult.hits.map((hit, index) => (
                    <button
                      key={`${hit.sheet}:${hit.row}:${hit.col}:${index}`}
                      type="button"
                      data-testid="sheet-search-hit"
                      data-active={activeHit === index || undefined}
                      title={t("双击跳转到该单元格")}
                      onClick={() => setActiveHit(index)}
                      onDoubleClick={() => jumpToHit(hit, index)}
                      className={cn(
                        "grid w-full grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1.6fr)] items-center gap-2 px-2.5 py-1 text-left text-[11px] transition-colors",
                        activeHit === index
                          ? "bg-[var(--sv-hover)] text-[var(--sv-text)]"
                          : "text-[var(--sv-text)] hover:bg-[var(--sv-hover)]",
                      )}
                    >
                      <span className="truncate">
                        {hit.sheet}
                        {hit.hidden ? " ·" : ""}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--sv-accent)]">
                        {colLabel(hit.col)}
                        {hit.row + 1}
                      </span>
                      <span className="truncate">{hit.value}</span>
                    </button>
                  ))
                ) : (
                  <div className="px-2 py-3 text-center text-[11px] text-[var(--sv-muted)]">
                    {t("没有匹配的行")}
                  </div>
                )}
              </div>
              {searchResult && searchResult.truncated && (
                <div className="shrink-0 border-t border-[var(--sv-line)] px-2.5 py-1 text-[10px] text-[var(--sv-muted)]">
                  {t("仅显示前 {shown} 条（共 {total} 处）", {
                    shown: String(searchResult.hits.length),
                    total: searchResult.totalHits.toLocaleString(),
                  })}
                </div>
              )}
              {searchResult && searchResult.hits.length > 0 && (
                <div className="shrink-0 border-t border-[var(--sv-line)] px-2.5 py-1 text-[10px] text-[var(--sv-muted)]">
                  {t("单击选中，双击跳转到对应工作表 / 单元格")}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {data?.truncated && (
        <div className="border-b border-[var(--sv-line)] bg-[var(--sv-surface-2)] px-3 py-1 text-[10px] text-[var(--sv-muted)]">
          {t("列数较多，仅展示前 {n} 列", { n: String(MAX_COLS) })}
        </div>
      )}
      {data &&
        data.cells.length < data.totalRows &&
        data.cells.length < previewRowCap &&
        !filter.trim() && (
          <div
            className="border-b border-[var(--sv-line)] bg-[var(--sv-surface-2)] px-3 py-1 text-[10px] text-[var(--sv-muted)]"
            data-testid="sheet-autoload-banner"
          >
            {t("表格较大，已载入前 {n} 行，滚动到底部自动续载", { n: String(data.cells.length) })}
          </div>
        )}
      {data && data.totalRows > previewRowCap && data.cells.length >= previewRowCap && (
        <div
          className="flex items-center gap-2 border-b border-[var(--sv-line)] bg-[var(--sv-surface-2)] px-3 py-1 text-[10px] text-[var(--sv-muted)]"
          data-testid="sheet-cap-banner"
        >
          <span className="min-w-0 flex-1 truncate">
            {t("仅预览前 {n} 行（共 {total} 行），完整内容请用外部应用打开", {
              n: String(previewRowCap),
              total: String(data.totalRows),
            })}
          </span>
          {onOpenExternal && (
            <button
              type="button"
              onClick={() => onOpenExternal(path)}
              className="flex shrink-0 items-center gap-1 rounded border border-[var(--sv-line-strong)] px-1.5 py-0.5 text-[10px] text-[var(--sv-accent)] transition-colors hover:bg-[var(--sv-hover)]"
              data-testid="sheet-cap-open-external"
            >
              <ExternalLink className="h-3 w-3" /> {t("外部打开")}
            </button>
          )}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={scrollRef}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onScroll={onScroll}
            style={{ "--sv-cols": colsTpl } as React.CSSProperties}
            className="min-h-0 flex-1 select-none overflow-auto bg-[var(--sv-surface)] outline-none [scrollbar-gutter:stable]"
            data-testid="sheet-grid"
          >
            {/* sticky 头:列字母+列名一体,行号列横向冻结;角格=全选。
                宽度随列内容展开（w-max）且不窄于视口，随内容横向滚动——不能给外层
                容器加 left:0，否则整排列头会被横向钉住、与滚动后的数据列错位。 */}
            <div className="sticky top-0 z-10 w-max min-w-full border-b border-[var(--sv-line-strong)] bg-[var(--sv-surface)]">
              {/* 必须与数据行同为 text-xs：colsTpl 用 ch 单位，按各自 font-size 解析；
                  表头继承根节点 16px 而值行 text-xs=12px 会让列宽逐列错位。 */}
              <div className="grid text-xs" style={{ gridTemplateColumns: "var(--sv-cols)", height: HEADER_H }}>
                <button
                  type="button"
                  onClick={selectAll}
                  data-testid="sheet-select-all"
                  title={t("全选")}
                  aria-label={t("全选")}
                  className="sticky left-0 z-10 flex items-center justify-center border-r border-[var(--sv-line-strong)] bg-[var(--sv-surface)] text-[var(--sv-faint)] transition-colors hover:bg-[var(--sv-hover)] hover:text-[var(--sv-accent)]"
                >
                  <Grid2X2 className="h-3 w-3" />
                </button>
                {Array.from({ length: colCount }, (_, c) => (
                  <button
                    key={c}
                    type="button"
                    onMouseDown={(e) => onColHeadDown(c, e)}
                    onMouseEnter={(e) => onColHeadEnter(c, e)}
                    onClick={(e) => {
                      // 鼠标点击已由 mousedown 处理(便于拖选多列);detail=0 是键盘 Enter/Space
                      if (e.detail === 0) selectColumn(c);
                    }}
                    data-colhead={c}
                    className={cn(
                      "group/col relative flex min-w-0 flex-col items-start justify-center border-r border-[var(--sv-line)] px-2 text-left transition-colors last:border-r-0 hover:bg-[var(--sv-hover)]",
                      selCols && c >= selCols.c0 && c <= selCols.c1
                        ? "text-[var(--sv-accent)]"
                        : "text-[var(--sv-text)]",
                    )}
                  >
                    <span className="text-[10px] leading-3 text-[var(--sv-faint)]">
                      {colLabel(startCol + c)}
                    </span>
                    <span className="w-full truncate text-xs font-semibold leading-4">
                      {headerOn ? cellText(headCell?.[c]) : ""}
                    </span>
                    {/* 列宽拖拽手柄:右缘热区,hover 列头显形;拖动改宽度,双击按内容自适应 */}
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t("拖动调整列宽（双击按内容自适应）")}
                      title={t("拖动调整列宽（双击按内容自适应）")}
                      data-sheet-col-resize={c}
                      className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize touch-none select-none opacity-0 transition-opacity after:absolute after:inset-y-1.5 after:right-0 after:w-px after:bg-[var(--sv-line-strong)] group-hover/col:opacity-100 hover:opacity-100 hover:after:w-0.5 hover:after:bg-[var(--sv-accent)]"
                      onPointerDown={(e) => startColResize(c, e)}
                      onMouseDown={(e) => e.stopPropagation()}
                      onPointerMove={moveColResize}
                      onPointerUp={endColResize}
                      onPointerCancel={endColResize}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        fitColumn(c);
                      }}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </button>
                ))}
              </div>
            </div>
            {/* 虚拟滚动行区 */}
            {data === null ? (
              <div className="h-3/4 w-full animate-pulse bg-[var(--sv-surface-2)]" />
            ) : totalFlow === 0 && filter.trim() ? (
              <div className="flex h-40 flex-col items-center justify-center gap-1 text-center text-xs text-[var(--sv-muted)]">
                <span className="text-sm font-semibold text-[var(--sv-text)]">{t("没有匹配的行")}</span>
                <span className="text-[10px]">{t("换个关键词或清空搜索试试")}</span>
              </div>
            ) : rows.length === 0 ? (
              <div className="flex h-40 items-center justify-center text-xs text-[var(--sv-muted)]">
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
                    return (
                      <div
                        key={g}
                        className="group grid border-b border-[var(--sv-line)] text-xs"
                        style={{ gridTemplateColumns: "var(--sv-cols)", height: rowH }}
                      >
                        <button
                          type="button"
                          onClick={() => selectRow(g)}
                          data-sheet-cell
                          data-r={g}
                          data-c={0}
                          style={{ lineHeight: `${rowH}px` }}
                          className={cn(
                            "sticky left-0 z-[1] border-r border-[var(--sv-line-strong)] text-center font-mono text-[11.5px] text-[var(--sv-faint)] transition-colors group-hover:bg-[var(--sv-hover)]",
                            stripeOf(g, false),
                            selCols &&
                              g >= selCols.r0 &&
                              g <= selCols.r1 &&
                              "bg-[var(--sv-sel-bg)] font-bold text-[var(--sv-accent)]",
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
                              data-sheet-cell
                              data-r={g}
                              data-c={c}
                              onMouseDown={(e) => onCellDown(g, c, e)}
                              onMouseEnter={(e) => onCellEnter(g, c, e)}
                              onContextMenu={() => onCellContextMenu(g, c)}
                              style={{ lineHeight: `${rowH}px` }}
                              className={cn(
                                "min-w-0 truncate border-r border-[var(--sv-line)] px-2 transition-colors last:border-r-0 group-hover:bg-[var(--sv-hover)]",
                                stripeOf(g, selected),
                                cellCls(cell, plainNumeric),
                                selected && "outline-1 -outline-offset-1 outline-[var(--sv-sel-ring)]",
                                isActive && "outline-2 -outline-offset-2 outline-[var(--sv-sel-ring)]",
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
        <ContextMenuContent className={cn(menuCls, "min-w-40")} data-mode={darkPalette ? "dark" : undefined} data-testid="sheet-context-menu">
          <MenuGroup
            id="copyAs"
            label={t("复制为")}
            icon={<ClipboardCopy className="mr-2 h-4 w-4" />}
            expanded={expandedMenu === "copyAs"}
            onToggle={(id) => setExpandedMenu((m) => (m === id ? null : id))}
          >
            {COPY_FORMATS.map((fmt) => (
              <ContextMenuItem key={fmt} data-copy={fmt} onSelect={() => copyAs(fmt)}>
                {formatLabel(fmt)}
              </ContextMenuItem>
            ))}
          </MenuGroup>
          <ContextMenuItem onSelect={selectAll}>
            <TextSelect className="mr-2 h-4 w-4" /> {t("全选")}
          </ContextMenuItem>
          {/* 列宽:按选区摊开(主入口);列数 ≤ 20 才提供整表自适应,避免宽表一次展开几十列 */}
          <ContextMenuItem
            disabled={!sel}
            onSelect={fitSelectedColumns}
            data-testid="sheet-fit-selected"
          >
            <MoveHorizontal className="mr-2 h-4 w-4" /> {t("所选列自适应")}
          </ContextMenuItem>
          {fitAllVisibleFor(colCount) && (
            <ContextMenuItem onSelect={fitAllColumns} data-testid="sheet-fit-all">
              <UnfoldHorizontal className="mr-2 h-4 w-4" /> {t("全部列自适应")}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            disabled={Object.keys(colWidths).length === 0}
            onSelect={resetAllColumns}
            data-testid="sheet-reset-cols"
          >
            <RotateCcw className="mr-2 h-4 w-4" /> {t("重置全部列宽")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {/* 状态栏(demo 式):选区摘要 + 维度/只读提示 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--sv-line-strong)] bg-[var(--sv-surface-2)] px-3 py-1 text-[10px] text-[var(--sv-muted)]">
        <span className="min-w-0 truncate" data-testid="sheet-sel-status">
          {selSummary()}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {data && (
            <span data-testid="sheet-dims">
              {t("{loaded}/{total} 行 × {cols} 列", {
                loaded: String(data.cells.length),
                total: String(data.totalRows),
                cols: String(data.totalCols),
              })}
            </span>
          )}
          <span>{t("只读预览")}</span>
          {info &&
            (info.encoding ? (
              <span data-testid="sheet-encoding">
                {info.format.toUpperCase()} · {info.encoding}
              </span>
            ) : (
              <span>
                <Check className="mr-0.5 inline h-2.5 w-2.5" />
                {t("{n} 个工作表", { n: String(info.sheets.length) })}
              </span>
            ))}
        </span>
      </div>
    </div>
  );
}
