import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  Database,
  Download,
  ExternalLink,
  Eye,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  List,
  Monitor,
  MonitorSmartphone,
  Moon,
  Palette,
  Plus,
  Star,
  Wrench,
  Puzzle,
  RotateCcw,
  RefreshCw,
  Settings,
  Share2,
  Sun,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { dialogOpen as openDialog } from "@/lib/fileDialog";
import {
  ACTIONS,
  bindingOf,
  clearUserBinding,
  findConflicts,
  formatBinding,
  hasCustomBinding,
  isMac,
  keyEventString,
  resetUserBindings,
  setUserBinding,
} from "@/lib/keymap";
import { cn } from "@/lib/utils";
import type { ThemeMode } from "@/lib/types";
import { themeSwatch, type ThemeLoadError, type ThemePack } from "@/lib/themePacks";
import { quickInitials, quickTileColor } from "@/components/EntryContextMenu";
import type { QuickToolItem, EditorCandidate } from "@/lib/openerApi";
import type { OpenerItem, PluginInfo, PluginUpdateStatus } from "@/lib/openerApi";
import { normalizeExts } from "@/lib/openers";
import { formatSize } from "@/lib/format";
import { remoteTempInfo, type RemoteTempInfo } from "@/lib/api";
import { nativeIconsEnabled, setNativeIconsEnabled } from "./NativeFileIcon";
import {
  shellIntegrationRegister,
  shellIntegrationStatus,
  shellIntegrationUnregister,
  type ShellIntegrationStatusView,
  shellModeStatus,
  defaultManagerEnable,
  defaultManagerDisable,
  winEEnable,
  winEDisable,
  winERetry,
  restartExplorer,
  type ShellModeStatusView,
} from "@/lib/api";
import type { AnimLevel, MenuConfig, TagScheme } from "@/lib/persist";
import {
  indexGetConfig,
  indexRebuild,
  indexSetConfig,
  indexStatus,
} from "@/lib/api";
import type { IndexConfigFile, IndexStatusView } from "@/lib/types";
import { ChangelogList } from "./ChangelogList";
import {
  PREVIEW_WIDTH_MAX,
  PREVIEW_WIDTH_MIN,
  SHEET_SEARCH_BUDGET_MAX_MB,
  type PreviewDisplayMode,
  type SheetPalette,
  loadShareAllowParent,
  saveShareAllowParent,
  loadShareDefaultExpires,
  saveShareDefaultExpires,
  saveUiFontFamilyCustom,
  saveChangelogSeenVersion,
} from "@/lib/persist";
import { useT } from "@/lib/LanguageProvider";
import type { Language } from "@/lib/i18n";
import { terr } from "@/lib/i18n";

/** 设置分区标识（左栏导航 + 右栏锚点共用） */
export type SectionId = "appearance" | "preview" | "keys" | "openers" | "quickTools" | "contextMenu" | "favorites" | "share" | "remoteTemp" | "integration" | "index" | "plugins" | "about";

const SECTIONS: { id: SectionId; label: string; icon: React.ReactNode }[] = [
  { id: "appearance", label: "外观", icon: <Sun className="h-4 w-4" /> },
  { id: "preview", label: "预览", icon: <Eye className="h-4 w-4" /> },
  { id: "keys", label: "快捷键", icon: <Keyboard className="h-4 w-4" /> },
  { id: "openers", label: "打开方式", icon: <ExternalLink className="h-4 w-4" /> },
  { id: "quickTools", label: "常用工具", icon: <Wrench className="h-4 w-4" /> },
  { id: "contextMenu", label: "右键菜单", icon: <List className="h-4 w-4" /> },
  { id: "favorites", label: "收藏夹", icon: <Star className="h-4 w-4" /> },
  { id: "share", label: "分享", icon: <Share2 className="h-4 w-4" /> },
  { id: "remoteTemp", label: "远程临时", icon: <HardDrive className="h-4 w-4" /> },
  { id: "integration", label: "系统集成", icon: <MonitorSmartphone className="h-4 w-4" /> },
  { id: "index", label: "全盘索引", icon: <Database className="h-4 w-4" /> },
  { id: "plugins", label: "插件", icon: <Puzzle className="h-4 w-4" /> },
  { id: "about", label: "关于", icon: <Info className="h-4 w-4" /> },
];

/** v0.46 右键菜单可配置组（与 persist.DEFAULT_MENU_CONFIG 的 id 对应；label 走 t()） */
const CONTEXT_MENU_ITEMS: { id: string; label: string }[] = [
  { id: "vscode", label: "用 Visual Studio Code 打开" },
  { id: "runAsAdmin", label: "以管理员身份运行" },
  { id: "openWith", label: "打开方式" },
  { id: "terminal", label: "在此处打开终端" },
  { id: "git", label: "Git 打开" },
  { id: "gitOps", label: "Git（分支/日志/提交/比较…）" },
  { id: "share", label: "分享此目录…" },
  { id: "compress", label: "压缩为" },
  { id: "extract", label: "解压" },
  { id: "quickLinks", label: "快捷链接（创建快捷方式 / 发送到桌面）" },
  { id: "compare", label: "比较" },
  { id: "batchRename", label: "批量改名…" },
  { id: "tags", label: "标签" },
  { id: "quickAccess", label: "添加到快捷访问" },
];

/**
 * 设置对话框（M5 P2）
 * - 外观：颜色模式 浅色 / 深色 / 跟随系统（持久化到 localStorage，system 随系统实时切换）
 * - 快捷键：点击"录制"按组合键自定义（当前平台），Esc 取消，冲突检测，恢复默认
 */
/** 全盘索引分区（v0.50 评审拆分）：状态轮询/配置草稿/保存与预设全部自管——
 *  与主组件唯一的耦合是 open（对话框可见性，门控轮询与配置拉取）。渲染由主
 *  组件的锚点 div 包裹（左栏分区导航滚动定位仍由 sectionRefs 承担）。 */
function IndexSettingsSection({ open }: { open: boolean }) {
  const t = useT();
  // v0.45 全盘索引（自管：状态轮询 + 配置文本区；开关本体在「插件」分区）
  const [indexSt, setIndexSt] = useState<IndexStatusView | null>(null);
  const [indexRoots, setIndexRoots] = useState("");
  const [indexExcl, setIndexExcl] = useState("");
  const [indexNameExcl, setIndexNameExcl] = useState("");
  const [indexDirty, setIndexDirty] = useState(false);
  const [indexSaving, setIndexSaving] = useState(false);
  const [indexSaved, setIndexSaved] = useState(false);
  // v0.46 扫描选项：频率（秒；0=仅事件）与实时监视开关——改动即存（用已落盘的
  // roots/排除清单，不携带文本区未保存草稿）；indexSavedCfg 记录最近一次落盘值
  const [indexFreq, setIndexFreq] = useState(600);
  const [indexWatch, setIndexWatch] = useState(true);
  // v0.46 索引隐藏开关（改动即存）+ 文件类型索引模式与扩展名草稿（随「保存」落盘）
  const [indexHidden, setIndexHidden] = useState(true);
  const [indexFileMode, setIndexFileMode] = useState<IndexConfigFile["fileMode"]>("all");
  const [indexExcludeExts, setIndexExcludeExts] = useState("");
  const [indexIncludeExts, setIndexIncludeExts] = useState("");
  const [indexSavedCfg, setIndexSavedCfg] = useState<{
    roots: string[];
    exclusions: string[];
    nameExclusions: string[];
    indexHidden: boolean;
    fileMode: IndexConfigFile["fileMode"];
    excludeExts: string[];
    includeExts: string[];
  }>({ roots: [], exclusions: [], nameExclusions: [], indexHidden: true, fileMode: "all", excludeExts: [], includeExts: [] });
  /** 最近落盘值的同步 ref：改动即存的开关（隐藏/频率/监视）同帧连续拨动时，
   *  state 闭包可能读到陈旧整包而相互覆盖——统一走 ref 取/写最新值 */
  const indexSavedCfgRef = useRef(indexSavedCfg);
  const applyIndexOptions = useCallback(
    async (freq: number, watch: boolean, hidden: boolean) => {
      try {
        const c = indexSavedCfgRef.current;
        await indexSetConfig(c.roots, c.exclusions, c.nameExclusions, hidden, c.fileMode, c.excludeExts, c.includeExts, freq, watch);
        indexSavedCfgRef.current = { ...c, indexHidden: hidden };
        setIndexSavedCfg(indexSavedCfgRef.current);
        setIndexSaved(true);
        window.setTimeout(() => setIndexSaved(false), 2000);
      } catch {
        /* 保存失败静默（下次轮询状态可见配置未生效） */
      }
    },
    [],
  );
  const handleSaveIndexConfig = useCallback(async () => {
    setIndexSaving(true);
    try {
      const roots = indexRoots.split("\n").map((s) => s.trim()).filter(Boolean);
      const excl = indexExcl.split("\n").map((s) => s.trim()).filter(Boolean);
      const nameExcl = indexNameExcl.split("\n").map((s) => s.trim()).filter(Boolean);
      const excludeExts = indexExcludeExts.split("\n").map((s) => s.trim()).filter(Boolean);
      const includeExts = indexIncludeExts.split("\n").map((s) => s.trim()).filter(Boolean);
      await indexSetConfig(roots, excl, nameExcl, indexHidden, indexFileMode, excludeExts, includeExts, indexFreq, indexWatch);
      const saved = { roots, exclusions: excl, nameExclusions: nameExcl, indexHidden, fileMode: indexFileMode, excludeExts, includeExts };
      indexSavedCfgRef.current = saved;
      setIndexSavedCfg(saved);
      setIndexDirty(false);
      setIndexSaved(true);
      window.setTimeout(() => setIndexSaved(false), 2000);
    } catch {
      /* 保存失败静默（下次轮询状态可见配置未生效） */
    }
    setIndexSaving(false);
  }, [indexRoots, indexExcl, indexNameExcl, indexHidden, indexFileMode, indexExcludeExts, indexIncludeExts, indexFreq, indexWatch]);
  /** 添加索引范围目录：系统目录选择对话框，选完追加为草稿新行 */
  const handleAddIndexRoot = useCallback(async () => {
    try {
      const picked = await openDialog({
        title: t("添加索引范围目录"),
        multiple: false,
        directory: true,
      });
      if (!picked || Array.isArray(picked)) return;
      setIndexRoots((prev) => (prev.trim() ? `${prev.trimEnd()}\n${picked}` : picked));
      setIndexDirty(true);
    } catch {
      /* ignore */
    }
  }, []);
  // v0.46 文件类型预设（点击并入当前模式的扩展名草稿；label 用字面量 t() 保证可被语言包提取）
  const indexExtPresets = [
    { label: t("文档"), exts: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "md", "txt", "csv", "epub"] },
    {
      label: t("代码"),
      exts: ["ts", "tsx", "js", "jsx", "py", "rs", "go", "java", "c", "cpp", "h", "rb", "php", "swift", "kt", "cs", "sql", "sh", "json", "yaml", "yml", "toml", "html", "css"],
    },
    { label: t("图片"), exts: ["jpg", "jpeg", "png", "gif", "webp", "svg", "heic", "bmp"] },
    { label: t("音视频"), exts: ["mp4", "mov", "mkv", "avi", "mp3", "flac", "wav", "aac"] },
  ];
  /** 预设扩展名并入当前模式的草稿（已有项保留，追加缺失项） */
  const applyExtPreset = useCallback(
    (exts: string[]) => {
      const setter = indexFileMode === "exclude" ? setIndexExcludeExts : setIndexIncludeExts;
      setter((prev) => {
        const cur = prev.split("\n").map((s) => s.trim()).filter(Boolean);
        return [...new Set([...cur, ...exts])].join("\n");
      });
      setIndexDirty(true);
    },
    [indexFileMode],
  );
  // v0.45 全盘索引：打开设置期间每 2s 轮询状态（顺带在后端同步插件开关）+ 首次拉取配置
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const poll = () =>
      indexStatus()
        .then((s) => {
          if (alive) setIndexSt(s);
        })
        .catch(() => {});
    poll();
    const timer = window.setInterval(poll, 2000);
    indexGetConfig()
      .then((c) => {
        if (!alive) return;
        // 不覆盖编辑中的草稿（仅在为空时填充）；扫描选项直接反映落盘值。
        // 新字段带 ?? 兜底：旧后端/e2e mock 缺字段时读 undefined 不崩（字符串
        // 字段回落默认值），设置页保持可开
        setIndexRoots((prev) => prev || c.roots.join("\n"));
        setIndexExcl((prev) => prev || c.exclusions.join("\n"));
        setIndexNameExcl((prev) => prev || (c.nameExclusions ?? []).join("\n"));
        setIndexExcludeExts((prev) => prev || (c.excludeExts ?? []).join("\n"));
        setIndexIncludeExts((prev) => prev || (c.includeExts ?? []).join("\n"));
        setIndexHidden(c.indexHidden ?? true);
        setIndexFileMode(c.fileMode ?? "all");
        // ?? 兜底对齐邻行：旧后端/旧 mock 缺字段时 state 不落 undefined
        setIndexFreq(c.rescanIntervalSecs ?? 600);
        setIndexWatch(c.watchEnabled ?? true);
        const saved = {
          roots: c.roots,
          exclusions: c.exclusions,
          nameExclusions: c.nameExclusions ?? [],
          indexHidden: c.indexHidden ?? true,
          fileMode: c.fileMode ?? "all",
          excludeExts: c.excludeExts ?? [],
          includeExts: c.includeExts ?? [],
        };
        indexSavedCfgRef.current = saved;
        setIndexSavedCfg(saved);
      })
      .catch(() => {});
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open]);

  return (
    <>
        <div>
              <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("全盘索引")}</div>
              <p className="mb-2.5 text-[11px] text-muted-foreground">
                {t("后台索引本地磁盘文件名，搜索面板点亮「全盘」即瞬时检索。启用开关在「插件」分区（默认关闭）。")}
              </p>
              <div className="overflow-hidden rounded-md border bg-card">
                <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                  <span className="min-w-0 flex-1 truncate">
                    {indexSt == null
                      ? t("状态加载中…")
                      : indexSt.phase === "disabled"
                        ? t("未启用（在「插件」分区开启）")
                        : indexSt.phase === "building"
                          ? t("索引构建中（已索引 {n} 项）…", { n: indexSt.entries })
                          : t("已索引 {n} 项", { n: indexSt.entries })}
                    {indexSt != null && indexSt.errors > 0 && (
                      <span className="ml-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                        {t("（枚举跳过 {n} 项：无权限或已消失）", { n: indexSt.errors })}
                      </span>
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {indexSaved && (
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400">{t("已保存")}</span>
                    )}
                    <button
                      onClick={() => void handleSaveIndexConfig()}
                      disabled={indexSaving || !indexDirty}
                      className="rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {indexSaving ? t("保存中…") : t("保存索引配置")}
                    </button>
                    <button
                      onClick={() => void indexRebuild()}
                      disabled={indexSt == null || indexSt.phase === "disabled"}
                      className="rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                      title={t("丢弃快照，从磁盘重新全量构建（期间旧索引继续可查）")}
                    >
                      <RotateCcw className="mr-1 inline h-3 w-3" />
                      {t("重建索引")}
                    </button>
                  </div>
                </div>
                {indexSt != null && indexSt.lastScanMs > 0 && (
                  <div className="flex items-center justify-between gap-3 border-t px-3 py-2 text-[11px] text-muted-foreground">
                    <span>
                      {t("上次扫描：{t}（耗时 {ms} ms）", {
                        t: new Date(indexSt.lastScanMs).toLocaleString(),
                        ms: indexSt.lastDurationMs,
                      })}
                    </span>
                    <span
                      className={
                        indexSt.watch
                          ? "shrink-0 text-emerald-600 dark:text-emerald-400"
                          : indexSt.watchEnabled
                            ? "shrink-0 text-amber-600 dark:text-amber-400"
                            : "shrink-0 text-muted-foreground/70"
                      }
                    >
                      {indexSt.watch
                        ? t("实时监视：已开启（外部变更秒级自动同步）")
                        : indexSt.watchEnabled
                          ? t("实时监视：降级（周期扫描兜底，检查磁盘访问权限）")
                          : t("实时监视：已关闭")}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                  <span>{t("例行扫描频率")}</span>
                  <select
                    value={indexFreq}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setIndexFreq(v);
                      void applyIndexOptions(v, indexWatch, indexHidden);
                    }}
                    aria-label={t("例行扫描频率")}
                    title={t("目录未变化时的重扫是零成本 stat；外部变更由实时监视秒级捕获，无需调高频率")}
                    className="w-36 rounded border bg-background px-2 py-1"
                  >
                    <option value={60}>{t("每 1 分钟")}</option>
                    <option value={300}>{t("每 5 分钟")}</option>
                    <option value={600}>{t("每 10 分钟（默认）")}</option>
                    <option value={1800}>{t("每 30 分钟")}</option>
                    <option value={0}>{t("仅实时监视触发")}</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                  <span>{t("实时监视（外部新增/删除/改名秒级进索引）")}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={indexWatch}
                    aria-label={t("实时监视")}
                    onClick={() => {
                      const next = !indexWatch;
                      setIndexWatch(next);
                      void applyIndexOptions(indexFreq, next, indexHidden);
                    }}
                    className="flex cursor-pointer"
                  >
                    <SwitchVisual checked={indexWatch} />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                  <span>{t("索引隐藏文件与目录（dot 开头）")}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={indexHidden}
                    aria-label={t("索引隐藏文件与目录")}
                    onClick={() => {
                      const next = !indexHidden;
                      setIndexHidden(next);
                      void applyIndexOptions(indexFreq, indexWatch, next);
                    }}
                    className="flex cursor-pointer"
                  >
                    <SwitchVisual checked={indexHidden} />
                  </button>
                </div>
                <div className="border-t px-3 py-2.5">
                  <div className="mb-1 text-[11px] text-muted-foreground">{t("索引文件类型")}</div>
                  <div className="flex gap-1">
                    {(["all", "exclude", "include"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setIndexFileMode(m);
                          setIndexDirty(true);
                        }}
                        className={`flex-1 rounded border px-2 py-1 text-[11px] transition-colors ${
                          indexFileMode === m
                            ? "border-transparent bg-secondary text-secondary-foreground"
                            : "text-muted-foreground hover:bg-accent"
                        }`}
                      >
                        {m === "all" ? t("全部文件") : m === "exclude" ? t("排除所选类型") : t("仅索引所选类型")}
                      </button>
                    ))}
                  </div>
                  {indexFileMode !== "all" && (
                    <label className="mt-2 block">
                      <span className="mb-1 block text-[11px] text-muted-foreground">
                        {indexFileMode === "exclude"
                          ? t("排除的类型（每行一个扩展名，如 log）")
                          : t("仅索引的类型（每行一个扩展名，如 md；无扩展名文件不会被索引）")}
                      </span>
                      <textarea
                        value={indexFileMode === "exclude" ? indexExcludeExts : indexIncludeExts}
                        onChange={(e) => {
                          if (indexFileMode === "exclude") setIndexExcludeExts(e.target.value);
                          else setIndexIncludeExts(e.target.value);
                          setIndexDirty(true);
                        }}
                        rows={3}
                        spellCheck={false}
                        className="w-full resize-y rounded border bg-background px-2 py-1.5 font-mono text-[11px]"
                      />
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {indexExtPresets.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => applyExtPreset(p.exts)}
                            title={p.exts.join(" ")}
                            className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {p.label}
                          </button>
                        ))}
                        <span className="text-[10px] text-muted-foreground/70">
                          {t("扩展名不含点，多级扩展名（如 tar.gz）填最后一段 gz")}
                        </span>
                      </div>
                    </label>
                  )}
                </div>
                <div className="border-t px-3 py-2.5">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      {t("索引范围（每行一个根目录）")}
                    </span>
                    <button
                      onClick={() => void handleAddIndexRoot()}
                      className="rounded border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      title={t("选择目录加入索引范围")}
                    >
                      <Plus className="mr-0.5 inline h-3 w-3" />
                      {t("添加目录…")}
                    </button>
                  </div>
                  <textarea
                    value={indexRoots}
                    onChange={(e) => {
                      setIndexRoots(e.target.value);
                      setIndexDirty(true);
                    }}
                    rows={3}
                    spellCheck={false}
                    className="w-full resize-y rounded border bg-background px-2 py-1.5 font-mono text-[11px]"
                  />
                  <label className="mt-2 block">
                    <span className="mb-1 block text-[11px] text-muted-foreground">
                      {t("排除目录（每行一个，含其全部子内容）")}
                    </span>
                    <textarea
                      value={indexExcl}
                      onChange={(e) => {
                        setIndexExcl(e.target.value);
                        setIndexDirty(true);
                      }}
                      rows={3}
                      spellCheck={false}
                      className="w-full resize-y rounded border bg-background px-2 py-1.5 font-mono text-[11px]"
                    />
                  </label>
                  <label className="mt-2 block">
                    <span className="mb-1 block text-[11px] text-muted-foreground">
                      {t("排除目录名（每行一个名字，对任意层级下的同名目录生效，如 node_modules）")}
                    </span>
                    <textarea
                      value={indexNameExcl}
                      onChange={(e) => {
                        setIndexNameExcl(e.target.value);
                        setIndexDirty(true);
                      }}
                      rows={3}
                      spellCheck={false}
                      className="w-full resize-y rounded border bg-background px-2 py-1.5 font-mono text-[11px]"
                    />
                  </label>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {t("保存后范围/排除变化会自动触发重新构建；外部变更由实时监视秒级同步（监视不可用时退回例行扫描）。首次构建可能需要数分钟，期间可照常使用。")}
              </p>
            </div>
    </>
  );
}

export function SettingsDialog({
  open,
  active = true,
  onClose,
  themeMode,
  onThemeModeChange,
  /** 动画级别：素=瞬时（历史行为）/ 雅=苹果式丝滑动效（v0.52 开关回归设置面板） */
  animLevel,
  onAnimLevelChange,
  /** v0.52 标签方案：详情列表的标签标记样式（仅详情列表生效） */
  tagScheme,
  onTagSchemeChange,
  /** v0.39 主题包（本地安装的纯数据配色；null = 尚未加载） */
  themePacks = null,
  themeErrors = [],
  activeThemeId = null,
  onSelectThemePack,
  onInstallThemePack,
  onDeleteThemePack,
  /** v0.39 主题调色盘入口（打开抽屉并关闭设置，好让背后界面成为实时预览） */
  onOpenThemeStudio,
  /** v0.38 界面语言（zh/en，切换即时生效） */
  language,
  onLanguageChange,
  onBindingsChanged,
  previewEnabled,
  onPreviewEnabledChange,
  previewWidth,
  onPreviewWidthChange,
  previewDisplayMode,
  onPreviewDisplayModeChange,
  previewSheetSearchBudgetMb,
  onPreviewSheetSearchBudgetChange,
  sheetPalette,
  onSheetPaletteChange,
  plugins,
  onTogglePlugin,
  onImportNfsPlugin,
  onFetchNfsPlugin,
  onUninstallNfsPlugin,
  nfsPluginBusy,
  onCheckPluginUpdates,
  checkingPluginUpdates,
  pluginUpdates,
  uiFontSize,
  onUiFontChange,
  uiFontFamily,
  onUiFontFamilyChange,
  fontFamilies,
  openers,
  onAddOpener,
  onRemoveOpener,
  onSetOpenerExtensions,
  jumpTo,
  quickTools,
  editorSuggestions,
  onAddQuickTool,
  onAddSuggestedTool,
  onRemoveQuickTool,
  onMoveQuickTool,
  onSetQuickToolArgs,
  menuCfg,
  onMenuCfgChange,
  remoteTempDir,
  onRemoteTempDirChange,
  onCleanRemoteTemp,
  appName,
  appVersion,
  onOpenRepo,
  onOpenDocs,
  onCheckUpdate,
  onOpenFavorites,
  onOpenChangelog,
  onJumpConsumed,
}: {
  open: boolean;
  /** v0.72 设置伪标签：当前是否激活显示（false 时保持挂载但隐藏，切回状态不丢） */
  active?: boolean;
  onClose: () => void;
  /** 主题颜色模式：显式浅色/深色，或跟随系统 */
  themeMode: ThemeMode;
  onThemeModeChange: (m: ThemeMode) => void;
  /** 动画级别：素=瞬时（历史行为）/ 雅=苹果式丝滑动效（v0.52 开关回归设置面板） */
  animLevel: AnimLevel;
  onAnimLevelChange: (v: AnimLevel) => void;
  tagScheme: TagScheme;
  onTagSchemeChange: (v: TagScheme) => void;
  /** v0.39 已安装主题包；themeErrors = 解析失败的坏包（不阻塞列表） */
  themePacks?: ThemePack[] | null;
  themeErrors?: ThemeLoadError[];
  activeThemeId?: string | null;
  onSelectThemePack?: (id: string | null) => void;
  onInstallThemePack?: () => void;
  onDeleteThemePack?: (id: string) => void;
  onOpenThemeStudio?: () => void;
  /** v0.38 界面语言（zh 默认 / en；持久化 rfm.language）。可选：单测不传 = 默认中文 */
  language?: Language;
  onLanguageChange?: (l: Language) => void;
  onBindingsChanged: () => void;
  /** v0.28 预览栏总开关（默认关）与默认宽度 */
  previewEnabled: boolean;
  onPreviewEnabledChange: (v: boolean) => void;
  previewWidth: number;
  onPreviewWidthChange: (n: number) => void;
  /** v0.54 展示模式：side = 右侧拉门；center = 居中大窗（A4 比例，图片自适应） */
  previewDisplayMode: PreviewDisplayMode;
  onPreviewDisplayModeChange: (m: PreviewDisplayMode) => void;
  /** v0.63 表格全量搜索内存上限（MB，0 = 不限） */
  previewSheetSearchBudgetMb: number;
  onPreviewSheetSearchBudgetChange: (mb: number) => void;
  /** v0.64 表格预览调色盘适配：classic = 固定调色板（默认）/ theme = 跟随调色盘。可选：单测 / mock 可不传 = 不渲染该块 */
  sheetPalette?: SheetPalette;
  onSheetPaletteChange?: (p: SheetPalette) => void;
  /** v0.5 插件清单（设置 → 插件分区） */
  plugins: PluginInfo[] | null;
  onTogglePlugin: (id: string, enabled: boolean) => void;
  /** v0.40 NFS 伴生进程插件：本地导入 / 在线获取 / 卸载（仅 external 未安装时展示入口；测试/mock 可缺省） */
  onImportNfsPlugin?: () => void;
  onFetchNfsPlugin?: () => void;
  onUninstallNfsPlugin?: () => void;
  nfsPluginBusy?: boolean;
  /** 插件更新检查（官方 plugin-registry.json 清单 + 逐插件 Release manifest） */
  onCheckPluginUpdates?: () => void;
  checkingPluginUpdates?: boolean;
  pluginUpdates?: PluginUpdateStatus[] | null;
  /** v0.8 界面字体大小（10–18，默认 13，作用于整个界面） */
  uiFontSize: number;
  onUiFontChange: (n: number) => void;
  uiFontFamily: string;
  onUiFontFamilyChange: (id: string) => void;
  fontFamilies: { id: string; label: string }[];
  /** v0.11 打开方式（扩展名关联管理） */
  openers: OpenerItem[];
  onAddOpener: () => void;
  onRemoveOpener: (id: string) => void;
  onSetOpenerExtensions: (id: string, extensions: string[]) => void;
  /** v0.29.0 打开时跳转到的分区（常用条「＋」入口；null = 从头显示） */
  jumpTo?: SectionId | null;
  /** v0.29.0 常用工具条（右键菜单第一行横排图标） */
  quickTools: QuickToolItem[];
  editorSuggestions: EditorCandidate[];
  onAddQuickTool: () => void;
  onAddSuggestedTool: (c: EditorCandidate) => void;
  onRemoveQuickTool: (id: string) => void;
  onMoveQuickTool: (id: string, up: boolean) => void;
  /** v0.31.1 启动参数串（占位符 {path} / {dir} / $pwd / {name}；空 = 默认行为） */
  onSetQuickToolArgs?: (id: string, args: string) => void;
  /** v0.46 右键菜单显隐配置（通用窗口模式文件右键；缺省 = 全部显示除快捷链接） */
  menuCfg?: MenuConfig;
  onMenuCfgChange?: (cfg: MenuConfig) => void;
  /** v0.37 远程打开临时目录（空串 = 后端默认 <系统临时目录>/r-dir-remote） */
  remoteTempDir: string;
  onRemoteTempDirChange: (dir: string) => void;
  /** 清空远程打开临时目录（App 复用 useSftp.clearOpenTemp：含空目录提示与释放量 toast） */
  onCleanRemoteTemp: () => Promise<void>;
  /** 应用名 / 版本（getVersion = tauri.conf.json 版本，随 tag 同步） */
  appName: string;
  appVersion: string;
  onOpenRepo: () => void;
  /** 打开使用指南站点 */
  onOpenDocs: () => void;
  onCheckUpdate: () => void;
  /** 打开收藏夹面板（收藏夹分区入口按钮；先关设置再弹面板） */
  onOpenFavorites: () => void;
  /** v0.72 更新日志：在 GitHub 查看完整 CHANGELOG.md */
  onOpenChangelog: () => void;
  /** v0.72 分区跳转已消费（清空 App 侧 jump，保证再次触发） */
  onJumpConsumed?: () => void;
}) {
  /** v0.38 绑定当前语言包的 t（本阶段仅界面语言项自身走翻译，其余文案 m2 批次迁移） */
  const t = useT();
  /** 组件当前确实可见（存在且激活）：轮询/刷新/跳转/已读标记都以此为准 */
  const shown = open && active;
  /** v0.7 分享设置 */
  const [shareAllowParent, setShareAllowParent] = useState(() => loadShareAllowParent());
  const [shareExpiresHours, setShareExpiresHours] = useState<number | null>(() => loadShareDefaultExpires());
  /** 正在录制键位的 actionId（null = 未录制） */
  const [recordingId, setRecordingId] = useState<string | null>(null);
  /** v0.8 分类导航当前分区（由滚动位置反推，用于左栏高亮） */
  const [section, setSection] = useState<SectionId>("appearance");
  /** 右栏滚动容器 + 各分区锚点（左栏点击 → 滚动定位） */
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Partial<Record<SectionId, HTMLDivElement | null>>>({});
  /** v0.11 每个打开方式的「新增扩展名」输入草稿 */
  const [extInput, setExtInput] = useState<Record<string, string>>({});
  /** 冲突提示（combo → 占用者 label） */
  const [conflict, setConflict] = useState<string | null>(null);
  /** 本地操作反馈（已绑定 / 已恢复） */
  const [tip, setTip] = useState<string | null>(null);
  const tipTimer = useRef<number | null>(null);

  // v0.37 远程打开临时目录占用（打开设置 / 目录变更 / 清理后刷新；无 Tauri 环境静默为空）
  const [remoteTempUsage, setRemoteTempUsage] = useState<RemoteTempInfo | null>(null);
  const refreshRemoteTempUsage = useCallback(() => {
    try {
      remoteTempInfo()
        .then(setRemoteTempUsage)
        .catch(() => setRemoteTempUsage(null));
    } catch {
      setRemoteTempUsage(null);
    }
  }, []);
  useEffect(() => {
    if (shown) refreshRemoteTempUsage();
  }, [shown, remoteTempDir, refreshRemoteTempUsage]);

  // v0.46 系统集成：Explorer 右键注册状态（仅 Windows 有意义；开关打开期间拉取）
  const [shellStatus, setShellStatus] = useState<ShellIntegrationStatusView | null>(null);
  const [shellBusy, setShellBusy] = useState(false);
  const [shellMsg, setShellMsg] = useState<string | null>(null);
  const refreshShellStatus = useCallback(() => {
    shellIntegrationStatus()
      .then(setShellStatus)
      .catch(() => setShellStatus(null));
  }, []);
  useEffect(() => {
    if (shown) refreshShellStatus();
  }, [shown, shellBusy, refreshShellStatus]);
  const handleShellToggle = useCallback(async () => {
    if (!shellStatus?.supported || shellBusy) return;
    const registered = shellStatus.directory && shellStatus.background && shellStatus.files;
    setShellBusy(true);
    setShellMsg(null);
    try {
      if (registered) {
        await shellIntegrationUnregister();
        setShellMsg(t("已注销资源管理器右键集成"));
      } else {
        await shellIntegrationRegister(t("用 R-Dir 打开"));
        setShellMsg(t("已注册：目录 / 目录空白处 / 文件右键「用 R-Dir 打开」"));
      }
    } catch (e) {
      setShellMsg(terr(String(e)));
    } finally {
      setShellBusy(false);
    }
  }, [shellStatus, shellBusy, t]);

  // v0.60 默认文件管理器 / Win+E 接管（HKCU，免管理员）
  const [shellMode, setShellMode] = useState<ShellModeStatusView | null>(null);
  const [shellModeBusy, setShellModeBusy] = useState(false);
  const [shellModeMsg, setShellModeMsg] = useState<string | null>(null);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const refreshShellMode = useCallback(() => {
    shellModeStatus()
      .then(setShellMode)
      .catch(() =>
        // 读取失败（如 web 模式）按不支持处理，避免一直停在「正在读取…」
        setShellMode({
          supported: false,
          defaultManager: false,
          winE: false,
          autostart: false,
          staleExe: null,
          conflict: false,
          hotkeyRegistered: false,
        }),
      );
  }, []);
  useEffect(() => {
    if (shown) refreshShellMode();
  }, [shown, shellModeBusy, refreshShellMode]);

  const handleDefaultManagerToggle = useCallback(async () => {
    if (!shellMode?.supported || shellModeBusy) return;
    setShellModeBusy(true);
    setShellModeMsg(null);
    try {
      if (shellMode.defaultManager) {
        await defaultManagerDisable();
        setShellModeMsg(t("已取消默认文件管理器。"));
      } else {
        await defaultManagerEnable();
        setShellModeMsg(t("已设为默认文件管理器。"));
      }
    } catch (e) {
      setShellModeMsg(terr(String(e)));
    } finally {
      setShellModeBusy(false);
    }
  }, [shellMode, shellModeBusy, t]);

  const handleWinEToggle = useCallback(async () => {
    if (!shellMode?.supported || shellModeBusy) return;
    setShellModeBusy(true);
    setShellModeMsg(null);
    try {
      if (shellMode.winE) {
        await winEDisable();
        setShellModeMsg(t("已取消 Win+E 接管；重启资源管理器后 Win+E 还给 Explorer。"));
      } else {
        await winEEnable();
        setShellModeMsg(t("已启用；若热键未生效，请重启资源管理器后重试。"));
      }
    } catch (e) {
      setShellModeMsg(terr(String(e)));
    } finally {
      setShellModeBusy(false);
    }
  }, [shellMode, shellModeBusy, t]);

  const handleWinERetry = useCallback(async () => {
    if (shellModeBusy) return;
    setShellModeBusy(true);
    setShellModeMsg(null);
    try {
      await winERetry();
      setShellModeMsg(t("Win+E 已接管。"));
    } catch (e) {
      setShellModeMsg(terr(String(e)));
    } finally {
      setShellModeBusy(false);
    }
  }, [shellModeBusy, t]);

  const handleRestartExplorer = useCallback(async () => {
    if (shellModeBusy) return;
    setConfirmRestart(false);
    setShellModeBusy(true);
    setShellModeMsg(null);
    try {
      await restartExplorer();
      setShellModeMsg(t("资源管理器已重启。"));
    } catch (e) {
      setShellModeMsg(terr(String(e)));
    } finally {
      setShellModeBusy(false);
    }
  }, [shellModeBusy, t]);

  /** 更改远程临时目录：系统目录选择对话框（取消不动） */
  const handlePickRemoteTempDir = useCallback(async () => {
    try {
      const picked = await openDialog({
        title: t("选择远程临时目录"),
        multiple: false,
        directory: true,
      });
      if (!picked || Array.isArray(picked)) return;
      onRemoteTempDirChange(picked);
    } catch {
      /* ignore */
    }
  }, [onRemoteTempDirChange]);

  /** 立即清理：复用 App 的 clearOpenTemp（空目录 / 释放量提示），完成后刷新统计 */
  const handleCleanRemoteTemp = useCallback(async () => {
    await onCleanRemoteTemp();
    refreshRemoteTempUsage();
  }, [onCleanRemoteTemp, refreshRemoteTempUsage]);

  const flashTip = useCallback((msg: string) => {
    setTip(msg);
    if (tipTimer.current) window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => setTip(null), 2500);
  }, []);

  /** 点击左栏 → 平滑滚动到对应分区 */
  const scrollToSection = useCallback((id: SectionId) => {
    setSection(id);
    sectionRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  // v0.29.0 外部指定分区（常用条「＋」→ 设置 → 常用工具）：每次跳转消费后清空
  useEffect(() => {
    if (!shown || !jumpTo) return;
    if (SECTIONS.some((sec) => sec.id === jumpTo)) scrollToSection(jumpTo);
    onJumpConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, jumpTo]);

  /** 右栏滚动 → 反推当前分区，同步左栏高亮 */
  const handleScroll = useCallback(() => {
    const c = scrollRef.current;
    if (!c) return;
    const cTop = c.getBoundingClientRect().top;
    let current: SectionId = SECTIONS[0].id;
    for (const s of SECTIONS) {
      const el = sectionRefs.current[s.id];
      if (el && el.getBoundingClientRect().top - cTop <= 24) current = s.id;
    }
    setSection((prev) => (prev === current ? prev : current));
  }, []);

  // v0.72 设置改为标签页内的全屏视图后不再登记模态层、Esc 也不再关闭设置
  // （Esc 仍用于键位录制取消与内层确认弹层）。切换到文件标签时重置进行中的录制。

  // 打开/关闭/切走时重置录制状态
  useEffect(() => {
    if (!shown) {
      setRecordingId(null);
      setConflict(null);
    }
  }, [shown]);

  // v0.72 更新日志：看到「关于」分区即把当前版本记为已读（NEW 徽标在本次挂载内保持显示）
  useEffect(() => {
    if (shown && section === "about" && appVersion) saveChangelogSeenVersion(appVersion);
  }, [shown, section, appVersion]);

  const startRecording = useCallback((actionId: string) => {
    setRecordingId(actionId);
    setConflict(null);
  }, []);

  // 录制监听：全局捕获按键
  useEffect(() => {
    if (recordingId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingId(null);
        return;
      }
      const combo = keyEventString(e);
      if (!combo) return;
      const taken = findConflicts(combo, recordingId);
      if (taken.length > 0) {
                    setConflict(
                      t("{combo} 已被「{label}」使用，请换一个组合键", {
                        combo: formatBinding(combo),
                        label: t(taken[0].label),
                      }),
                    );
        return;
      }
      setUserBinding(recordingId, combo);
      setRecordingId(null);
      setConflict(null);
      onBindingsChanged();
                    flashTip(
                      t("已为「{label}」绑定 {combo}", {
                        label: t(ACTIONS.find((a) => a.id === recordingId)?.label ?? ""),
                        combo: formatBinding(combo),
                      }),
                    );
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingId, onBindingsChanged, flashTip]);

  const handleResetOne = useCallback(
    (actionId: string) => {
      clearUserBinding(actionId);
      onBindingsChanged();
    },
    [onBindingsChanged],
  );

  const handleResetAll = useCallback(() => {
    resetUserBindings();
    setRecordingId(null);
    setConflict(null);
    onBindingsChanged();
    flashTip(t("已恢复全部默认键位"));
  }, [onBindingsChanged, flashTip]);

  if (!open) return null;

  const groups = [...new Set(ACTIONS.map((a) => a.group))];

  return (
    <div
      className={cn(
        "settings-glass settings-page col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background",
        !active && "invisible pointer-events-none",
      )}
      aria-hidden={active ? undefined : true}
      data-settings-view=""
    >
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Settings className="h-4 w-4" /> {t("设置")}
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={t("关闭")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* 左侧分类导航 */}
          <nav className="flex w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-2.5">
            {SECTIONS.map((sec) => (
              <button
                key={sec.id}
                onClick={() => scrollToSection(sec.id)}
                className={cn(
                  "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                  section === sec.id
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {sec.icon}
                {t(sec.label)}
              </button>
            ))}
          </nav>

          {/* 右侧内容区 */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="min-h-0 flex-1 overflow-y-auto px-6 py-4"
          >
            <div className="mx-auto w-full max-w-3xl">
            <div
              ref={(el) => { sectionRefs.current.appearance = el; }}
              data-settings-section="appearance"
              className="scroll-mt-3 mb-6"
            >
                {/* 外观：主题（浅色 / 深色 / 跟随系统） */}
                <div className="mb-5">
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("主题")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span className="text-foreground">{t("颜色模式")}</span>
                      <div className="flex gap-1">
                        {(
                          [
                            { mode: "light", icon: <Sun key="s" className="h-3.5 w-3.5" />, label: "浅色" },
                            { mode: "dark", icon: <Moon key="m" className="h-3.5 w-3.5" />, label: "深色" },
                            { mode: "system", icon: <Monitor key="w" className="h-3.5 w-3.5" />, label: "跟随系统" },
                          ] as { mode: ThemeMode; icon: React.ReactNode; label: string }[]
                        ).map(({ mode, icon, label }) => (
                          <button
                            key={mode}
                            aria-pressed={themeMode === mode && !activeThemeId}
                            disabled={!!activeThemeId}
                            title={activeThemeId ? t("主题包已自带配色") : undefined}
                            onClick={() => onThemeModeChange(mode)}
                            className={cn(
                              "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                              themeMode === mode && !activeThemeId
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground hover:bg-accent",
                              activeThemeId && "cursor-not-allowed opacity-50",
                            )}
                          >
                            {icon} {t(label)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 动画级别（v0.52 回归）：素=瞬时（历史行为）/ 雅=苹果式丝滑动效；
                    雅不受系统「减弱动态效果」影响（v0.49.1 拍板，RDP/关窗口动画的
                    机器不被静默压制）——关闭动效的唯一途径 = 素 */}
                <div className="mb-5">
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span className="text-foreground">{t("动画效果")}</span>
                      <div className="flex gap-1">
                        {(
                          [
                            { v: "plain" as AnimLevel, label: "朴素" },
                            { v: "elegant" as AnimLevel, label: "优雅" },
                          ]
                        ).map(({ v, label }) => (
                          <button
                            key={v}
                            data-testid={`anim-level-${v}`}
                            aria-pressed={animLevel === v}
                            onClick={() => onAnimLevelChange(v)}
                            className={cn(
                              "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                              animLevel === v
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground hover:bg-accent",
                            )}
                          >
                            {t(label)}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="border-t px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
                      {t("雅：菜单展开、拖拽反馈与动效平滑跟手；素：全部瞬时（原始行为）")}
                    </div>
                  </div>
                </div>

                {/* v0.55 文件图标方案：系统原生（docx/xlsx 等显示 Word/Excel 等关联应用图标，
                    exe/msi 显示每文件真实图标；无关联类型回退内置）或内置自绘 */}
                <NativeIconsRow />


                {/* v0.52 标签方案：详情列表的标签标记样式（圆点=现状/竖条/药丸，
                    样式对标 tag-stripe-preview.html）；仅作用于详情列表，
                    大图标与标签视图页恒为圆点 */}
                <div className="mb-5">
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span className="text-foreground">{t("标签方案")}</span>
                      <div className="flex gap-1">
                        {(
                          [
                            { v: "dots" as TagScheme, label: "彩色圆点" },
                            { v: "bars" as TagScheme, label: "细竖条" },
                            { v: "pills" as TagScheme, label: "药丸标签" },
                          ]
                        ).map(({ v, label }) => (
                          <button
                            key={v}
                            data-testid={`tag-scheme-${v}`}
                            aria-pressed={tagScheme === v}
                            onClick={() => onTagSchemeChange(v)}
                            className={cn(
                              "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                              tagScheme === v
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground hover:bg-accent",
                            )}
                          >
                            {t(label)}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="border-t px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
                      {t("在详情与树形列表中显示；大图标与标签视图保持圆点")}
                    </div>
                  </div>
                </div>

                {/* v0.39 主题包：安装本地 .rdtheme.json；选中包 = 覆盖颜色模式 */}
                {onSelectThemePack && (
                  <div className="mb-5">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="sec-t text-[11px] font-medium text-muted-foreground">{t("主题包")}</span>
                      <span className="flex items-center gap-1">
                        {onOpenThemeStudio && (
                          <button
                            data-testid="open-theme-studio"
                            onClick={onOpenThemeStudio}
                            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            <Palette className="h-3.5 w-3.5" /> {t("调色盘")}
                          </button>
                        )}
                        {onInstallThemePack && (
                          <button
                            onClick={onInstallThemePack}
                            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            <Plus className="h-3.5 w-3.5" /> {t("安装…")}
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="rounded-md border bg-card p-2">
                      <div className="flex flex-wrap gap-2">
                        <div
                          className={cn(
                            "flex w-[136px] items-center gap-2 rounded-md border px-2 py-1.5 text-xs",
                            !activeThemeId ? "border-primary bg-primary/10" : "border-transparent",
                          )}
                        >
                          <button
                            aria-pressed={!activeThemeId}
                            onClick={() => onSelectThemePack(null)}
                            className="theme-card flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span
                              aria-hidden
                              className="h-8 w-8 shrink-0 rounded-full border border-black/10"
                              style={{
                                background:
                                  "linear-gradient(135deg, oklch(0.98 0 0) 50%, oklch(0.22 0.015 260) 50%)",
                              }}
                            />
                            <span className="min-w-0">
                              <span className="block truncate text-foreground">{t("默认")}</span>
                              <span className="block text-[10px] text-muted-foreground">
                                {t("跟随颜色模式")}
                              </span>
                            </span>
                          </button>
                        </div>
                        {(themePacks ?? []).map((pack) => {
                          const swatch = themeSwatch(pack);
                          const active = activeThemeId === pack.id;
                          return (
                            <div
                              key={pack.id}
                              className={cn(
                                "flex w-[136px] items-center gap-1 rounded-md border px-2 py-1.5 text-xs",
                                active ? "border-primary bg-primary/10" : "border-transparent hover:bg-accent",
                              )}
                            >
                              <button
                                aria-pressed={active}
                                onClick={() => onSelectThemePack(pack.id)}
                                className="theme-card flex min-w-0 flex-1 items-center gap-2 text-left"
                                title={`${pack.name}${pack.author ? ` · ${pack.author}` : ""}`}
                              >
                                <span
                                  aria-hidden
                                  className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-black/10"
                                  style={{
                                    background: `linear-gradient(135deg, ${swatch.bg} 0 48%, ${swatch.primary} 48% 100%)`,
                                  }}
                                >
                                  <span
                                    className="absolute bottom-0.5 left-0.5 h-2.5 w-2.5 rounded-full border border-black/10"
                                    style={{ background: swatch.sidebar }}
                                  />
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate text-foreground">{pack.name}</span>
                                  <span className="block text-[10px] text-muted-foreground">
                                    {pack.base === "dark" ? t("深色底") : t("浅色底")}
                                  </span>
                                </span>
                              </button>
                              {onDeleteThemePack && (
                                <button
                                  onClick={() => onDeleteThemePack(pack.id)}
                                  title={t("删除主题包")}
                                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {(themeErrors?.length ?? 0) > 0 && (
                        <div
                          className="mt-2 text-[11px] text-destructive"
                          title={themeErrors
                            .map((e) => `${e.file}：${e.message}`)
                            .join("\n")}
                        >
                          {t("{n} 个主题包无法读取", { n: themeErrors?.length ?? 0 })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* v0.64 表格预览调色盘适配：经典 = 自带固定调色板（默认）；跟随调色盘 = 由主题 token 派生 */}
                {sheetPalette && onSheetPaletteChange && (
                  <div className="mb-5">
                    <div className="overflow-hidden rounded-md border bg-card">
                      <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                        <span className="text-foreground">{t("表格预览配色")}</span>
                        <div className="flex gap-1">
                          {([
                            { v: "classic" as SheetPalette, label: "经典" },
                            { v: "theme" as SheetPalette, label: "跟随调色盘" },
                          ]).map(({ v, label }) => (
                            <button
                              key={v}
                              data-testid={`sheet-palette-${v}`}
                              aria-pressed={sheetPalette === v}
                              onClick={() => onSheetPaletteChange(v)}
                              className={cn(
                                "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                                sheetPalette === v
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-muted text-muted-foreground hover:bg-accent",
                              )}
                            >
                              {t(label)}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="border-t px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
                        {t("经典：表格预览自带浅 / 深固定调色板。跟随调色盘：强调色、选区与表面由当前主题（含主题包）派生，未选主题包时跟随内置配色。")}
                      </div>
                    </div>
                  </div>
                )}

                {/* v0.38 界面语言（切换即时生效；语言名用各语言自名，不参与翻译） */}
                <div className="mb-5">
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span className="flex items-center gap-1.5 text-foreground">
                        <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                        {t("界面语言")}
                      </span>
                      <select
                        value={language ?? "zh"}
                        onChange={(e) => onLanguageChange?.(e.target.value as Language)}
                        className="rounded border bg-background px-2 py-1 text-xs"
                        aria-label={t("界面语言")}
                      >
                        <option value="zh">中文简体</option>
                        <option value="zh-Hant">中文繁體</option>
                        <option value="en">English</option>
                        <option value="de">Deutsch</option>
                        <option value="ja">日本語</option>
                        <option value="pt">Português</option>
                        <option value="es">Español</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* 外观：界面字体（v0.8，整体缩放等效，13px = 100%） */}
                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("界面字体")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span className="flex items-center gap-1.5 text-foreground">
                        <Type className="h-3.5 w-3.5 text-muted-foreground" />
                        {t("字体大小")}
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={10}
                          max={18}
                          step={1}
                          value={uiFontSize}
                          onChange={(e) => onUiFontChange(Number(e.target.value))}
                          className="w-32"
                          title={t("10–18px（默认 13）")}
                        />
                        <span className="w-9 rounded bg-muted px-1 py-0.5 text-center font-mono text-[11px] tabular-nums">
                          {uiFontSize}px
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                      <span className="flex items-center gap-1.5 text-foreground">
                        <Type className="h-3.5 w-3.5 text-muted-foreground" />
                        {t("字体族")}
                      </span>
                      <div className="flex items-center gap-2">
                        <select
                          value={uiFontFamily}
                          onChange={(e) => onUiFontFamilyChange(e.target.value)}
                          className="rounded border bg-background px-2 py-1 text-xs"
                        >
                          {fontFamilies.map((f) => (
                            <option key={f.id} value={f.id}>{f.label}</option>
                          ))}
                        </select>
                        {uiFontFamily === "custom" && (
                          <input
                            type="text"
                            placeholder={t("输入字体名，如 Consolas")}
                            className="w-40 rounded border bg-background px-2 py-1 text-xs"
                            onBlur={(e) => {
                              if (e.target.value.trim()) {
                                saveUiFontFamilyCustom(e.target.value.trim());
                                // 触发重渲染
                                onUiFontFamilyChange("custom");
                              }
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {t("整体缩放，作用于整个界面；默认 13px，与窗口内 Ctrl+滚轮缩放相互叠加（如 80% 字体 × 130% 窗口 = 104%）。")}
                  </p>
                </div>
            </div>

            {/* v0.28 预览：右侧拉门总开关 + 键位 + 默认宽度（v0.41 默认开；地址栏另有预览按钮） */}
            <div
              ref={(el) => { sectionRefs.current.preview = el; }}
              data-settings-section="preview"
              className="scroll-mt-3 mb-6"
            >
                <div className="mb-5">
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("预览栏")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    <label
                      role="switch"
                      aria-checked={previewEnabled}
                      data-testid="preview-toggle"
                      className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs"
                      onClick={() => onPreviewEnabledChange(!previewEnabled)}
                    >
                      <span>{t("启用预览栏")}</span>
                      <SwitchVisual checked={previewEnabled} />
                    </label>
                    <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                      <span>{t("展示位置")}</span>
                      <div className="flex gap-1">
                        {([
                          { v: "side" as PreviewDisplayMode, label: "侧边栏" },
                          { v: "center" as PreviewDisplayMode, label: "居中大窗" },
                        ]).map(({ v, label }) => (
                          <button
                            key={v}
                            data-testid={`preview-mode-${v}`}
                            aria-pressed={previewDisplayMode === v}
                            onClick={() => onPreviewDisplayModeChange(v)}
                            className={cn(
                              "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                              previewDisplayMode === v
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground hover:bg-accent",
                            )}
                          >
                            {t(label)}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div
                      className={cn(
                        "flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs",
                        previewDisplayMode === "center" && "pointer-events-none opacity-50",
                      )}
                      title={previewDisplayMode === "center" ? t("仅侧边栏模式使用宽度设置") : undefined}
                    >
                      <span>{t("预览栏默认宽度")}</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={PREVIEW_WIDTH_MIN}
                          max={PREVIEW_WIDTH_MAX}
                          step={8}
                          value={previewWidth}
                          onChange={(e) => onPreviewWidthChange(Number(e.target.value))}
                          className="w-32"
                          title={`${PREVIEW_WIDTH_MIN}–${PREVIEW_WIDTH_MAX}px`}
                        />
                        <span className="w-12 rounded bg-muted px-1 py-0.5 text-center font-mono text-[11px] tabular-nums">
                          {previewWidth}px
                        </span>
                      </div>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {t("开启后按「展示位置」呈现：侧边栏 = 右侧滑出悬浮拉门（不挤压布局）；居中大窗 = 内容区中央大窗（A4 竖版比例、不超出上下屏幕，图片按比例自适应宽高）。均全应用共用、跟随焦点窗格的选中项，点文件不会直接预览；图片/文本/PDF/Office 可预览，其余类型显示信息卡。")}
                  </p>
                </div>

                {/* v0.63 表格全量搜索内存上限 */}
                <div className="mt-5">
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("表格搜索")}</div>
                  <div className="flex items-center justify-between gap-3 rounded-md border bg-card px-3 py-2.5 text-xs">
                    <span className="min-w-0">
                      {t("全量搜索内存上限")}
                      <span className="ml-1 text-[10px] text-muted-foreground">{t("0 = 不限制")}</span>
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={SHEET_SEARCH_BUDGET_MAX_MB}
                        step={10}
                        value={previewSheetSearchBudgetMb}
                        data-testid="sheet-search-budget"
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (!Number.isFinite(n)) return;
                          onPreviewSheetSearchBudgetChange(
                            Math.min(SHEET_SEARCH_BUDGET_MAX_MB, Math.max(0, Math.round(n))),
                          );
                        }}
                        className="w-20 rounded bg-muted px-1.5 py-0.5 text-center font-mono text-[11px] tabular-nums outline-none focus:ring-1 focus:ring-ring"
                      />
                      <span className="text-[11px] text-muted-foreground">MB</span>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {t("表格预览搜索「当前 / 全表」时，后端会先估算整表解析占用；超过上限不解析，提示改用 Excel 等软件打开，也可在提示里选择「仍然搜索」。设为 0 表示不限制。")}
                  </p>
                </div>

                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("预览键位")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    {["togglePreview", "toggleBrowse"].map((id, i, arr) => {
                      const a = ACTIONS.find((x) => x.id === id);
                      if (!a) return null;
                      const custom = hasCustomBinding(a.id);
                      const recording = recordingId === a.id;
                      return (
                        <div
                          key={a.id}
                          className={
                            "flex items-center justify-between gap-3 px-3 py-1.5 text-xs " +
                            (i < arr.length - 1 ? "border-b" : "")
                          }
                        >
                          <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                            {custom && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" title={t("已自定义")} />}
                            <span className="truncate">{t(a.label)}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <kbd
                              className={cn(
                                "rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground",
                                recording && "animate-pulse border-primary/60",
                              )}
                            >
                              {formatBinding(bindingOf(a))}
                            </kbd>
                            {recording ? (
                              <span className="px-1 text-[11px] text-primary">{t("按下组合键…")}</span>
                            ) : (
                              <>
                                <button
                                  onClick={() => startRecording(a.id)}
                                  className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                  title={t("录制新键位")}
                                >
                                  {t("录制")}
                                </button>
                                {custom && (
                                  <button
                                    onClick={() => handleResetOne(a.id)}
                                    className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                    title={t("恢复此动作默认键位")}
                                  >
                                    ×
                                  </button>
                                )}
                              </>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-1 pl-1 text-[11px] text-muted-foreground">
                    {t("图文浏览模式：在图片/文档为主的目录进入沉浸浏览（中央大图 + 底部缩略图条）。")}
                  </p>
                </div>
            </div>

            <div
              ref={(el) => { sectionRefs.current.keys = el; }}
              data-settings-section="keys"
              className="scroll-mt-3 mb-6"
            >
                <div className="mb-2 flex items-center justify-between">
                  <div className="sec-t text-[11px] font-medium text-muted-foreground">{t("快捷键")}</div>
                  <button
                    onClick={handleResetAll}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    title={t("恢复全部默认键位")}
                  >
                    <RotateCcw className="h-3 w-3" /> {t("恢复默认")}
                  </button>
                </div>

                {conflict && (
                  <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    ⚠ {conflict}
                  </div>
                )}

                {recordingId !== null && (
                  <div className="mb-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-xs text-foreground">
                    🎹 {t("正在为「{label}」录制新键位 —— 请按下组合键（Esc 取消）", {
                      label: t(ACTIONS.find((a) => a.id === recordingId)?.label ?? ""),
                    })}
                  </div>
                )}

                {tip && (
                  <div className="mb-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-xs text-foreground">
                    ✓ {tip}
                  </div>
                )}

                <p className="mb-3 text-xs text-muted-foreground">
                  {t("点击每行右侧的“录制”可自定义当前平台键位（{platform}）；带 ● 的为已自定义项，再点“×”恢复默认。", {
                    platform: isMac ? "macOS" : "Windows",
                  })}
                </p>

                {groups.map((g) => (
                  <div key={g} className="mb-4">
                    <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t(g)}</div>
                    <div className="overflow-hidden rounded-md border bg-card">
                      {ACTIONS.filter((a) => a.group === g).map((a, i, arr) => {
                        const custom = hasCustomBinding(a.id);
                        const recording = recordingId === a.id;
                        return (
                          <div
                            key={a.id}
                            className={
                              "flex items-center justify-between gap-3 px-3 py-1.5 text-xs " +
                              (i < arr.length - 1 ? "border-b" : "")
                            }
                          >
                            <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                              {custom && (
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                                  title={t("已自定义")}
                                />
                              )}
                              <span className="truncate">{t(a.label)}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <kbd
                                className={cn(
                                  "rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground",
                                  recording && "animate-pulse border-primary/60",
                                )}
                              >
                                {formatBinding(bindingOf(a))}
                              </kbd>
                              {recording ? (
                                <span className="px-1 text-[11px] text-primary">{t("按下组合键…")}</span>
                              ) : (
                                <>
                                  <button
                                    onClick={() => startRecording(a.id)}
                                    className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                    title={t("录制新键位")}
                                  >
                                    {t("录制")}
                                  </button>
                                  {custom && (
                                    <button
                                      onClick={() => handleResetOne(a.id)}
                                      className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                      title={t("恢复此动作默认键位")}
                                    >
                                      ×
                                    </button>
                                  )}
                                </>
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>

            <div
              ref={(el) => { sectionRefs.current.openers = el; }}
              data-settings-section="openers"
              className="scroll-mt-3 mb-6"
            >
                <div className="mb-2 flex items-center justify-between">
                  <div className="sec-t text-[11px] font-medium text-muted-foreground">{t("打开方式")}</div>
                  <button
                    onClick={onAddOpener}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    title={t("选择应用程序添加")}
                  >
                    <Plus className="h-3 w-3" /> {t("添加")}
                  </button>
                </div>
                <p className="mb-3 text-[11px] text-muted-foreground">
                  {t("每个打开方式只对已关联的扩展名生效（* 表示所有类型）。右键文件 → 打开方式 → 选择其他应用… 会自动关联该文件的扩展名。")}
                </p>

                {openers.length === 0 ? (
                  <div className="rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
                    {t("还没有自定义打开方式。右键文件 → 打开方式 → 选择其他应用… 添加。")}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {openers.map((o) => (
                      <div key={o.id} className="rounded-md border bg-card px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-xs font-medium">{o.name}</span>
                            {!o.detected && (
                              <span className="shrink-0 rounded-sm bg-destructive/10 px-1 py-0.5 text-[10px] text-destructive">
                                {t("未找到")}
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => onRemoveOpener(o.id)}
                            className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                            title={t("删除此打开方式")}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-muted-foreground" title={o.exec ?? ""}>
                          {o.exec}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {o.extensions.length === 0 ? (
                            <span className="text-[10px] text-muted-foreground">
                              {t("未关联任何类型（不会出现在右键）")}
                            </span>
                          ) : (
                            o.extensions.map((ext) => (
                              <span
                                key={ext}
                                className="flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10px]"
                              >
                                {ext}
                                <button
                                  onClick={() =>
                                    onSetOpenerExtensions(
                                      o.id,
                                      o.extensions.filter((x) => x !== ext),
                                    )
                                  }
                                  className="text-muted-foreground transition-colors hover:text-destructive"
                                  title={t("移除该扩展名")}
                                >
                                  ×
                                </button>
                              </span>
                            ))
                          )}
                        </div>
                        <form
                          className="mt-1.5 flex items-center gap-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const parts = (extInput[o.id] ?? "")
                              .split(/[\s,，、;；]+/)
                              .filter(Boolean);
                            if (parts.length === 0) return;
                            onSetOpenerExtensions(
                              o.id,
                              normalizeExts([...o.extensions, ...parts]),
                            );
                            setExtInput((s) => ({ ...s, [o.id]: "" }));
                          }}
                        >
                          <input
                            value={extInput[o.id] ?? ""}
                            onChange={(e) =>
                              setExtInput((s) => ({ ...s, [o.id]: e.target.value }))
                            }
                            placeholder={t("如 json, yaml（逗号/空格分隔，回车添加）")}
                            className="w-72 rounded border bg-background px-2 py-1 text-[11px]"
                          />
                          <button
                            type="submit"
                            className="shrink-0 rounded border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {t("添加")}
                          </button>
                        </form>
                      </div>
                    ))}
                  </div>
                )}
            </div>

            <div
              ref={(el) => { sectionRefs.current.quickTools = el; }}
              data-settings-section="quickTools"
              className="scroll-mt-3 mb-6"
            >
                <div className="mb-2 flex items-center justify-between">
                  <div className="sec-t text-[11px] font-medium text-muted-foreground">{t("常用工具")}</div>
                  <button
                    onClick={onAddQuickTool}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    title={t("选择应用程序添加")}
                  >
                    <Plus className="h-3 w-3" /> {t("添加")}
                  </button>
                </div>
                <p className="mb-3 text-[11px] text-muted-foreground">
                  {t("右键菜单第一行按此顺序横排显示（最多 10 个）：点图标直接用该工具打开当前目录（作为工作区）或文件。与「打开方式」的按扩展名关联互不影响。")}
                </p>
                <p className="mb-3 text-[11px] text-muted-foreground">
                  {t("每个工具可填")}<b>{t("启动参数")}</b>{t("，支持占位符")}
                  <code className="mx-0.5 rounded bg-muted px-1">$pwd</code>/
                  <code className="mx-0.5 rounded bg-muted px-1">{"{dir}"}</code>{t("（当前目录）、")}
                  <code className="mx-0.5 rounded bg-muted px-1">{"{path}"}</code>{t("（当前目录或所选文件完整路径）、")}
                  <code className="mx-0.5 rounded bg-muted px-1">{"{name}"}</code>{t("（文件名）。")}
                  {t("留空 = 默认：终端类（Git Bash / cmd / PowerShell / bash…）直接在当前目录开窗，其余工具以路径为参数打开；")}
                  {t("非终端工具的参数里没写占位符时，路径自动补在末尾。")}
                </p>

                {quickTools.length === 0 ? (
                  <div className="rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
                    {t("还没有常用工具。点右上角「添加」选择应用，或从下方检测列表一键加入。")}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {quickTools.map((qt, i) => (
                      <div key={qt.id} className="flex items-center gap-2 rounded-md border bg-card px-2 py-1.5">
                        <span
                          className={cn(
                            "flex h-6 w-6 shrink-0 items-center justify-center rounded text-[9px] font-bold text-white",
                            !qt.detected && "opacity-40",
                          )}
                          style={{ background: quickTileColor(qt.name) }}
                        >
                          {quickInitials(qt.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium">{qt.name}</span>
                            {!qt.detected && (
                              <span className="shrink-0 rounded-sm bg-destructive/10 px-1 py-0.5 text-[10px] text-destructive">
                                {t("未找到")}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[10px] text-muted-foreground" title={qt.exec}>
                            {qt.exec}
                          </div>
                          <QuickToolArgsInput
                            toolId={qt.id}
                            value={qt.args ?? ""}
                            onCommit={(v) => onSetQuickToolArgs?.(qt.id, v)}
                          />
                        </div>
                        <button
                          onClick={() => onMoveQuickTool(qt.id, true)}
                          disabled={i === 0}
                          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-30"
                          title={t("上移")}
                        >
                          ↑
                        </button>
                        <button
                          onClick={() => onMoveQuickTool(qt.id, false)}
                          disabled={i === quickTools.length - 1}
                          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-30"
                          title={t("下移")}
                        >
                          ↓
                        </button>
                        <button
                          onClick={() => onRemoveQuickTool(qt.id)}
                          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                          title={t("移除此常用工具")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {editorSuggestions.filter((c) => !quickTools.some((q) => q.id === c.id)).length > 0 && (
                  <div className="mt-3">
                    <div className="mb-1.5 text-[10px] text-muted-foreground">
                      {t("检测到本机已安装（点击一键加入）：")}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {editorSuggestions
                        .filter((c) => !quickTools.some((q) => q.id === c.id))
                        .map((c) => (
                          <button
                            key={c.id}
                            onClick={() => onAddSuggestedTool(c)}
                            title={c.exec}
                            className="flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <span
                              className="flex h-4 w-4 items-center justify-center rounded text-[8px] font-bold text-white"
                              style={{ background: quickTileColor(c.name) }}
                            >
                              {quickInitials(c.name)}
                            </span>
                            {c.name}
                            <Plus className="h-3 w-3" />
                          </button>
                        ))}
                    </div>
                  </div>
                )}
            </div>

            {/* v0.46 右键菜单显隐（通用窗口模式文件右键；「快捷链接」默认关闭） */}
            <div
              ref={(el) => { sectionRefs.current.contextMenu = el; }}
              data-settings-section="contextMenu"
              className="scroll-mt-3 mb-6"
            >
                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("右键菜单显示项")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    {CONTEXT_MENU_ITEMS.map((item, i) => {
                      const on = menuCfg?.[item.id] ?? true;
                      return (
                        <label
                          key={item.id}
                          role="switch"
                          aria-checked={on}
                          aria-label={t(item.label)}
                          className={cn(
                            "flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs",
                            i > 0 && "border-t",
                          )}
                          onClick={() => onMenuCfgChange?.({ ...menuCfg, [item.id]: !on })}
                        >
                          <span>{t(item.label)}</span>
                          <SwitchVisual checked={on} />
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {t("关闭不常用的菜单组，让文件右键菜单更清爽；「快捷链接」（创建快捷方式 / 发送到桌面）默认关闭，打开后仅对本地路径生效。")}
                  </p>
                </div>
            </div>

            <div
              ref={(el) => { sectionRefs.current.favorites = el; }}
              data-settings-section="favorites"
              className="scroll-mt-3 mb-6"
            >
                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("收藏夹")}</div>
                  <p className="mb-2.5 text-[11px] text-muted-foreground">
                    {t("收藏 = 单个标签页的命名布局快照：全部窗格路径、分屏结构、视图/缩放状态。打开收藏会在新标签页还原（本地路径直接加载，SFTP 窗格自动重连）。与「保存并退出」的整体会话互不影响。")}
                  </p>
                  <div className="space-y-2">
                    <p className="text-[11px] text-muted-foreground">
                      {t("入口：右键标签页「收藏此标签页」、空白处右键「收藏夹…」、快捷键")}
                      <kbd className="mx-1 rounded border bg-muted px-1 py-0.5 font-mono text-[10px]">
                        {formatBinding(bindingOf(ACTIONS.find((a) => a.id === "openFavorites")!))}
                      </kbd>
                      {t("（可在「快捷键」分区改键）、或下方按钮。")}
                    </p>
                    <button
                      onClick={() => {
                        onClose();
                        onOpenFavorites();
                      }}
                      className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Star className="h-3.5 w-3.5" />
                      {t("打开收藏夹面板…")}
                    </button>
                  </div>
                </div>
            </div>

            <div
              ref={(el) => { sectionRefs.current.share = el; }}
              data-settings-section="share"
              className="scroll-mt-3 mb-6"
            >
                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("分享")}</div>
                  <p className="mb-2.5 text-[11px] text-muted-foreground">
                    {t("分享为链接时的默认行为：是否允许接收方上溯父目录（默认关闭，严格锁定分享根内）、默认有效期。")}
                  </p>
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span>{t("允许接收方上溯到父目录（仅浏览）")}</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={shareAllowParent}
                        aria-label={t("允许接收方上溯到父目录")}
                        className="flex cursor-pointer"
                        onClick={() => {
                          setShareAllowParent(!shareAllowParent);
                          saveShareAllowParent(!shareAllowParent);
                        }}
                      >
                        <SwitchVisual checked={shareAllowParent} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                      <span>{t("默认有效期（小时）")}</span>
                      <input
                        type="number"
                        min={1}
                        placeholder={t("永久")}
                        value={shareExpiresHours ?? ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          const n = Number(v);
                          if (v === "" || !Number.isFinite(n) || n <= 0) {
                            setShareExpiresHours(null);
                            saveShareDefaultExpires(null);
                          } else {
                            setShareExpiresHours(n);
                            saveShareDefaultExpires(n);
                          }
                        }}
                        className="w-24 rounded border bg-background px-2 py-1 text-right"
                      />
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {t("留空 = 永久（直到关闭客户端或主动停止分享）。")}
                  </p>
                </div>
            </div>

            {/* v0.37 远程临时：远程文件「打开 / 打开方式」下载暂存目录（可配置 / 统计 / 清理） */}
            <div
              ref={(el) => { sectionRefs.current.remoteTemp = el; }}
              data-settings-section="remoteTemp"
              className="scroll-mt-3 mb-6"
            >
                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("远程临时目录")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
                        title={remoteTempUsage?.path ?? ""}
                      >
                        {remoteTempUsage?.path ?? "…"}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => void handlePickRemoteTempDir()}
                          className="rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          title={t("选择其他目录作为远程临时目录")}
                        >
                          {t("更改目录…")}
                        </button>
                        {remoteTempDir && (
                          <button
                            onClick={() => onRemoteTempDirChange("")}
                            className="flex items-center gap-1 rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            title={t("改回默认（系统临时目录下 r-dir-remote）")}
                          >
                            <RotateCcw className="h-3 w-3" /> {t("恢复默认")}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-xs">
                      <span className="text-muted-foreground">
                        {remoteTempUsage
                          ? t("当前占用：{n} 个文件 · 共 {size}", {
                              n: remoteTempUsage.files,
                              size: formatSize(remoteTempUsage.bytes),
                            })
                          : t("当前占用：统计中…")}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={refreshRemoteTempUsage}
                          className="rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          title={t("重新统计占用")}
                        >
                          {t("刷新")}
                        </button>
                        <button
                          onClick={() => void handleCleanRemoteTemp()}
                          className="flex items-center gap-1 rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground hover:text-destructive"
                          title={t("删除临时目录中的全部文件")}
                        >
                          <Trash2 className="h-3 w-3" /> {t("立即清理")}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {t("远程文件（SFTP / HTTP 等）通过「打开」或「打开方式」交给外部应用前，会先下载到此目录；清理只删除本地副本，不影响远程原件。更改目录不迁移旧文件，旧目录可在更改前先清理。")}
                  </p>
                  {/* v0.44.0 SFTP 按服务器分类 + 中转 + 退出清理 */}
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {t("SFTP 文件按服务器分目录存放（sftp/主机名），也用于 SFTP 之间互传的中转，程序退出时自动清理。")}
                  </p>
                </div>
            </div>

            {/* v0.46 系统集成：资源管理器右键「用 R-Dir 打开」（Windows）；macOS 走打包期声明 */}
            <div
              ref={(el) => { sectionRefs.current.integration = el; }}
              data-settings-section="integration"
              className="scroll-mt-3 mb-6"
            >
                <div>
                  <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("系统集成")}</div>
                  <div className="overflow-hidden rounded-md border bg-card">
                    {shellStatus?.supported ? (
                      <>
                        <label
                          role="switch"
                          aria-checked={shellStatus.directory && shellStatus.background && shellStatus.files}
                          className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs"
                          onClick={() => void handleShellToggle()}
                        >
                          <span>
                            {t("资源管理器右键「用 R-Dir 打开」")}
                            {shellBusy && <span className="ml-1 text-[10px] text-muted-foreground">{t("处理中…")}</span>}
                          </span>
                          <SwitchVisual
                            checked={shellStatus.directory && shellStatus.background && shellStatus.files}
                          />
                        </label>
                        <div className="border-t px-3 py-2.5 text-[11px] text-muted-foreground">
                          {[
                            ["directory", t("目录")],
                            ["background", t("目录空白处")],
                            ["files", t("任意文件")],
                          ]
                            .map(([key, label]) =>
                              shellStatus[key as "directory" | "background" | "files"]
                                ? `✓ ${label}`
                                : `○ ${label}`,
                            )
                            .join(" · ")}
                        </div>
                      </>
                    ) : (
                      <div className="px-3 py-2.5 text-xs text-muted-foreground">
                        {t("当前平台无需运行时注册。")}
                      </div>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {shellStatus?.supported
                      ? t("注册后：右键目录 / 目录空白处「用 R-Dir 打开」直达该目录；右键文件在已运行的 R-Dir 里新建标签并定位。写入当前用户注册表（HKCU），无需管理员；已打开的窗口重新生效无需重启。")
                      : t("macOS：文件右键「打开方式 → R-Dir」、目录 / 文件拖到 Dock 图标，即可在 R-Dir 中打开（已运行则新建标签）。Windows 安装版安装时自动注册，此处可随时开关。")}
                  </p>
                  {shellMsg && <p className="mt-1 text-[11px] text-foreground">{shellMsg}</p>}

                  {/* v0.60 默认文件管理器 / Win+E（HKCU，免管理员） */}
                  <div className="mt-4">
                    <div className="sec-t mb-1.5 text-[11px] font-medium text-muted-foreground">{t("默认文件管理器")}</div>
                    <div className="overflow-hidden rounded-md border bg-card">
                      {shellMode === null ? (
                        <div className="px-3 py-2.5 text-xs text-muted-foreground">{t("正在读取…")}</div>
                      ) : shellMode.supported ? (
                        <>
                          <label
                            role="switch"
                            aria-checked={shellMode.defaultManager}
                            className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs"
                            onClick={() => void handleDefaultManagerToggle()}
                          >
                            <span>
                              {t("设为打开文件夹的默认程序")}
                              {shellModeBusy && (
                                <span className="ml-1 text-[10px] text-muted-foreground">{t("处理中…")}</span>
                              )}
                            </span>
                            <SwitchVisual checked={shellMode.defaultManager} />
                          </label>
                          <div className="border-t px-3 py-2 text-[11px] text-muted-foreground">
                            {shellMode.conflict && !shellMode.defaultManager
                              ? t("当前 open 动词由其他程序接管，未自动覆盖。")
                              : shellMode.staleExe
                                ? t("注册表仍指向旧路径：{path}（重新启用即可修复）", { path: shellMode.staleExe })
                                : shellMode.defaultManager
                                  ? t("已接管「运行」框、其他应用等入口的文件夹打开。")
                                  : t("未启用。启用后从「运行」框、其他应用打开目录会进入 R-Dir。")}
                          </div>

                          <label
                            role="switch"
                            aria-checked={shellMode.winE}
                            className="flex cursor-pointer items-center justify-between gap-3 border-t px-3 py-2.5 text-xs"
                            onClick={() => void handleWinEToggle()}
                          >
                            <span>{t("接管 Win+E（需常驻托盘）")}</span>
                            <SwitchVisual checked={shellMode.winE} />
                          </label>
                          <div className="border-t px-3 py-2 text-[11px] text-muted-foreground">
                            {shellMode.winE
                              ? shellMode.hotkeyRegistered
                                ? t("Win+E 已接管；关闭窗口将隐藏到托盘，保证热键始终可用。")
                                : t("注册表已写入，但热键尚未注册：请重启资源管理器后重试。")
                              : t("启用后写登录自启（--background），关闭窗口隐藏到托盘，保证 Win+E 始终可用。")}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
                            {confirmRestart ? (
                              <>
                                <span className="text-[11px] text-muted-foreground">
                                  {t("会关闭所有已打开的资源管理器窗口，确定？")}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleRestartExplorer()}
                                  className="rounded border px-2 py-1 text-[11px] text-foreground transition-colors hover:bg-accent"
                                >
                                  {t("确定重启")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestart(false)}
                                  className="rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                >
                                  {t("取消")}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRestart(true)}
                                className="flex items-center gap-1 rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              >
                                <RefreshCw className="h-3 w-3" /> {t("重启资源管理器")}
                              </button>
                            )}
                            {shellMode.winE && !shellMode.hotkeyRegistered && (
                              <button
                                type="button"
                                onClick={() => void handleWinERetry()}
                                className="rounded border px-2 py-1 text-[11px] text-foreground transition-colors hover:bg-accent"
                              >
                                {t("重试注册热键")}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={refreshShellMode}
                              className="ml-auto rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              {t("刷新")}
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="px-3 py-2.5 text-xs text-muted-foreground">{t("仅 Windows 支持。")}</div>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      {t("只写当前用户注册表（HKCU），无需管理员。Win+E 接管默认开启（登录后最小化到托盘），默认文件管理器默认关闭；后者接管的是 ShellExecute 入口（运行框、其他应用、右键打开），资源管理器内部双击导航与任务栏图标仍由 Explorer 处理。便携版移动目录后首次启动会自动修复路径；删除程序前请先关闭这两项。")}
                    </p>
                    {shellModeMsg && <p className="mt-1 text-[11px] text-foreground">{shellModeMsg}</p>}
                  </div>
                </div>
            </div>

            {/* v0.45 全盘索引（v0.50 评审拆分为自管子组件）：锚点仍由主组件承担 */}
            <div
              ref={(el) => { sectionRefs.current.index = el; }}
              data-settings-section="index"
              className="scroll-mt-3 mb-6"
            >
              <IndexSettingsSection open={shown} />
            </div>

            <div
              ref={(el) => { sectionRefs.current.plugins = el; }}
              data-settings-section="plugins"
              className="scroll-mt-3 mb-6"
            >
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="sec-t text-[11px] font-medium text-muted-foreground">{t("插件")}</div>
                    <button
                      type="button"
                      disabled={checkingPluginUpdates}
                      onClick={() => onCheckPluginUpdates?.()}
                      className="flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw className={cn("h-3 w-3", checkingPluginUpdates && "animate-spin")} />
                      {checkingPluginUpdates ? t("检查中…") : t("检查更新")}
                    </button>
                  </div>
                  <p className="mb-2.5 text-[11px] text-muted-foreground">
                    {t("内置插件按统一契约登记（协议前缀 + 操作集 + 启用开关）。禁用后对应入口隐藏、路由拒绝；未来外置插件（如 http-autoindex）沿用同一注册表接入。")}
                  </p>
                  <div className="space-y-2">
                    {plugins === null ? (
                      <div className="rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
                        {t("正在加载插件清单…")}
                      </div>
                    ) : (
                      plugins.map((p) => (
                        <div key={p.id} className="rounded-md border bg-card px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-xs font-medium">{t(p.name)}</span>
                              <span className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                v{p.version}
                              </span>
                              <span className="shrink-0 rounded-sm bg-primary/10 px-1 py-0.5 text-[10px] text-primary">
                                {p.source === "builtin" ? t("内置") : t("外置")}
                              </span>
                              {p.source === "external" && !p.installed && (
                                <span className="shrink-0 rounded-sm bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                                  {t("未安装")}
                                </span>
                              )}
                              {(() => {
                                // 插件更新检查结果徽标（设置 → 插件 →「检查更新」后出现）
                                const upd = pluginUpdates?.find((u) => u.id === p.id);
                                if (!upd) return null;
                                if (upd.hasUpdate && upd.hostOk)
                                  return (
                                    <span className="shrink-0 rounded-sm bg-primary/10 px-1 py-0.5 text-[10px] text-primary">
                                      {t("可更新 v{cur} → v{latest}", { cur: upd.current ?? "?", latest: upd.latest ?? "?" })}
                                    </span>
                                  );
                                if (!upd.installed && upd.latest && upd.hostOk)
                                  return (
                                    <span className="shrink-0 rounded-sm bg-primary/10 px-1 py-0.5 text-[10px] text-primary">
                                      {t("可安装 v{latest}", { latest: upd.latest })}
                                    </span>
                                  );
                                if (upd.latest && !upd.hostOk)
                                  return (
                                    <span className="shrink-0 rounded-sm bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                                      {t("需升级应用到 v{latest}", { latest: upd.latest })}
                                    </span>
                                  );
                                return null;
                              })()}
                              {p.configurable && (
                                <span className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                  {t("可配置")}
                                </span>
                              )}
                            </div>
                            {p.source === "external" && !p.installed ? (
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={nfsPluginBusy}
                                  onClick={() => onFetchNfsPlugin?.()}
                                  className="flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Download className="h-3 w-3" />
                                  {nfsPluginBusy ? t("获取中…") : t("在线获取")}
                                </button>
                                <button
                                  type="button"
                                  disabled={nfsPluginBusy}
                                  onClick={() => onImportNfsPlugin?.()}
                                  className="flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Plus className="h-3 w-3" /> {t("导入 .rdplugin")}
                                </button>
                              </div>
                            ) : (
                              <div className="flex shrink-0 items-center gap-2">
                                {p.source === "external" &&
                                  (() => {
                                    // 一键更新：复用该通道的在线安装链（nfs = install_online，latest 覆盖装）
                                    const upd = pluginUpdates?.find((u) => u.id === p.id);
                                    if (!(upd?.hasUpdate && upd.hostOk)) return null;
                                    return upd.kind === "nfs" ? (
                                      <button
                                        type="button"
                                        disabled={nfsPluginBusy}
                                        onClick={() => onFetchNfsPlugin?.()}
                                        className="cursor-pointer text-[11px] text-primary transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        {nfsPluginBusy ? t("更新中…") : t("更新")}
                                      </button>
                                    ) : null;
                                  })()}
                                {p.source === "external" && (
                                  <button
                                    type="button"
                                    disabled={nfsPluginBusy}
                                    onClick={() => onUninstallNfsPlugin?.()}
                                    className="cursor-pointer text-[11px] text-muted-foreground transition-colors hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {t("卸载")}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={p.enabled}
                                  onClick={() => onTogglePlugin(p.id, !p.enabled)}
                                  className="flex shrink-0 cursor-pointer"
                                >
                                  <SwitchVisual checked={p.enabled} />
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="mt-1 text-[11px] text-muted-foreground">{t(p.description)}</div>
                          {(() => {
                            // 更新检查的非致命说明（离线/限流/平台无构建）——后端拼装中文详情，直接展示
                            const upd = pluginUpdates?.find((u) => u.id === p.id);
                            return upd?.note ? (
                              <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">{upd.note}</div>
                            ) : null;
                          })()}
                          {p.id === "nfs" && p.source === "external" && (
                            <div className="mt-1 text-[11px] text-muted-foreground/80">
                              {p.installed
                                ? t("插件以独立进程运行，安装或更新后无需重启应用。")
                                : t("安装包来自官方 GitHub Release，经 sha256 与协议版本校验后落盘。")}
                            </div>
                          )}
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {p.protocols.map((proto) => (
                              <span
                                key={proto}
                                className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                              >
                                {proto}
                              </span>
                            ))}
                            {p.operations.map((op) => (
                              <span
                                key={op}
                                className="rounded-sm bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                              >
                                {op}
                              </span>
                            ))}
                            {p.protocols.length === 0 && p.operations.length === 0 && (
                              <span className="text-[10px] text-muted-foreground">{t("无协议 / 无操作声明")}</span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
            </div>

            <div
              ref={(el) => { sectionRefs.current.about = el; }}
              data-settings-section="about"
              className="scroll-mt-3"
            >
              <div className="space-y-3">
                <div className="flex items-center gap-3 rounded-md border px-3 py-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Info className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground">{appName}</div>
                    <div className="text-xs text-muted-foreground">
                      {t("版本 v{ver} · Tauri 2 + React", { ver: appVersion || "—" })}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={onCheckUpdate}
                    className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent"
                  >
                    <Download className="h-3.5 w-3.5" /> {t("检查更新")}
                  </button>
                  <button
                    onClick={onOpenDocs}
                    className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent"
                  >
                    <BookOpen className="h-3.5 w-3.5" /> {t("使用指南")}
                  </button>
                  <button
                    onClick={onOpenRepo}
                    className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent"
                  >
                    <Globe className="h-3.5 w-3.5" /> {t("GitHub 仓库")}
                  </button>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {t("版本号取自应用元数据（tauri.conf.json），随发布 tag 同步。")}
                </p>
                <div className="border-t pt-4">
                  <div className="mb-2 text-[11px] font-medium text-muted-foreground">
                    {t("更新日志")}
                  </div>
                  <ChangelogList
                    currentVersion={appVersion}
                    onOpenChangelog={onOpenChangelog}
                  />
                </div>
              </div>
            </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t px-4 py-2 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <Check className="h-3 w-3" /> {t("更改会自动保存")}
          </span>
          <span>
            {appName} v{appVersion || "—"} · {isMac ? "macOS" : "Windows"}
          </span>
        </div>
    </div>
  );
}

/** 开关视觉：填充轨道 + 滑块（交互语义由外层 label / button 承担）。
 *  滑块用白色（而非 --background）：深色主题下关闭态轨道与背景同层，深色滑块会看不清。 */
function SwitchVisual({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "flex h-4.5 w-8 shrink-0 items-center rounded-full border px-0.5 transition-colors",
        checked ? "border-transparent bg-primary" : "border-border bg-muted",
      )}
    >
      <span
        className={cn(
          "h-3.5 w-3.5 rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-3" : "translate-x-0",
        )}
      />
    </span>
  );
}

/** v0.55 文件图标方案行:系统原生 / 内置自绘(分段按钮,样式对齐「动画效果」行) */
function NativeIconsRow() {
  const t = useT();
  const [native, setNative] = useState(nativeIconsEnabled());
  return (
    <div className="mb-5">
      <div className="overflow-hidden rounded-md border bg-card">
        <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
          <span className="text-foreground">{t("文件图标")}</span>
          <div className="flex gap-1">
            {(
              [
                { v: true, label: "系统原生" },
                { v: false, label: "内置" },
              ] as const
            ).map(({ v, label }) => (
              <button
                key={String(v)}
                data-testid={`native-icons-${v ? "native" : "builtin"}`}
                aria-pressed={native === v}
                onClick={() => {
                  setNativeIconsEnabled(v);
                  setNative(v);
                }}
                className={cn(
                  "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                  native === v
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-accent",
                )}
              >
                {t(label)}
              </button>
            ))}
          </div>
        </div>
        <div className="border-t px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
          {t("系统原生:docx/xlsx 等显示关联应用图标(Word/Excel 等),exe 显示每文件真实图标;无关联的类型回退内置图标")}
        </div>
      </div>
    </div>
  );
}

/** 常用工具的启动参数输入（v0.31.1）：本地编辑，失焦 / Enter 提交。
 *  受控值随外部清单刷新同步，避免提交后被旧值覆盖。（Esc 由对话框统一处理 = 关闭设置） */
function QuickToolArgsInput({
  toolId,
  value,
  onCommit,
}: {
  toolId: string;
  value: string;
  onCommit: (args: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const t = useT();
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = draft.trim();
    if (v !== value) onCommit(v);
  };
  return (
    <div className="mt-1 flex items-center gap-1.5">
      <span className="shrink-0 text-[10px] text-muted-foreground">{t("启动参数")}</span>
      <input
        data-testid={`quick-tool-args-${toolId}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
            (e.target as HTMLInputElement).blur();
          }
          e.stopPropagation();
        }}
        placeholder={t("留空 = 默认；例：--cd=$pwd 或 --new-window {path}")}
        spellCheck={false}
        className="h-6 min-w-0 flex-1 rounded border bg-background px-1.5 font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-primary"
      />
    </div>
  );
}
