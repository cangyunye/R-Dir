/**
 * 预览居中大窗（v0.54）：展示模式 = center 时的预览窗体（与右侧拉门 PreviewDrawer 二选一）。
 * - 悬浮窗无遮罩：包裹层 pointer-events-none，背后文件列表照常可点，窗口内容实时跟随选中
 * - 默认 A4 竖版比例（宽:高 = 1:1.414，像一页 Word 文档），高 ≤ 内容区 88% 不超出上下屏幕；
 *   图片（含 text-probe 探测出的原图）按自然宽高比自适应变宽/变高；表格（Excel/ODS）
 *   用 16:9 宽屏（表格需要横向数据展示，不套 A4 纸页宽度），最小宽 320 兜底
 * - 头部（图标+文件名+切回侧边+收起）+ PreviewBody + 底部操作条（与拉门一致）
 * 挂载点：内容行容器（relative），absolute inset-0 百分比 + 实测 px 天然随根 zoom 缩放，
 * 无需 fixed+vw 那套 var(--rdir-zoom) 折算。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExternalLink, GalleryVertical, PanelRight, X } from "lucide-react";
import { NativeFileIcon } from "@/components/NativeFileIcon";
import { PreviewBody } from "@/components/preview/PreviewBody";
import {
  PREVIEW_CENTER_A4_ASPECT,
  PREVIEW_CENTER_SHEET_ASPECT,
  PREVIEW_CENTER_XML_ASPECT,
  PREVIEW_CENTER_JSON_ASPECT,
  PREVIEW_CENTER_CONFIG_ASPECT,
  computeCenterWindowSize,
  previewKindOf,
} from "@/lib/preview";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import type { FileEntry } from "@/lib/types";

export function PreviewCenter({
  entry,
  enabled,
  expanded,
  canBrowse,
  onCollapse,
  onBrowse,
  onOpenExternal,
  onSwitchSide,
  archiveUi,
  onToast,
  structuredFullscreen = false,
  onToggleStructuredFullscreen,
}: {
  /** 焦点窗格主选中（null = 占位提示） */
  entry: FileEntry | null;
  enabled: boolean;
  /** 窗口可见性（false = 隐藏；重开走 空格 / 标题栏预览按钮，无贴边把手） */
  expanded: boolean;
  /** 当前目录存在可预览条目时才可进入浏览模式 */
  canBrowse: boolean;
  onCollapse: () => void;
  onBrowse: () => void;
  onOpenExternal: (path: string) => void;
  /** 切回侧边拉门展示 */
  onSwitchSide: () => void;
  /** v0.54 压缩包查看插件（zip/tar 系内嵌浏览器；缺省 = 信息卡） */
  archiveUi?: import("@/components/preview/ArchiveInline").ArchiveUiProps;
  /** v0.55 操作反馈（表格复制成功等） */
  onToast?: (text: string) => void;
  /** v0.63 JSON/YAML/TOML 全屏：大窗铺满整个应用窗口（不卸载内容，状态保留） */
  structuredFullscreen?: boolean;
  onToggleStructuredFullscreen?: () => void;
}) {
  const t = useT();
  const wrapRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  /** 内容区实测尺寸（容器 = 挂载的内容行） */
  const [box, setBox] = useState({ w: 0, h: 0 });
  /** 头+底 chrome 高度（首帧量测前用估算值，避免尺寸跳变过大） */
  const [chromeH, setChromeH] = useState(84);
  /** 收起态不再跟随选中触发新预览；保留最近一次展开时的内容，再次展开才切到当前选中。 */
  const lastEntryRef = useRef<FileEntry | null>(expanded ? entry : null);
  if (expanded && entry) lastEntryRef.current = entry;
  const shownEntry = expanded ? entry : lastEntryRef.current;
  /** 表格（Excel/ODS）用 16:9 宽屏；XML/JSON/YAML/TOML 用 4:3；文本/文档仍 A4 */
  const previewKind = shownEntry !== null ? previewKindOf(shownEntry) : null;
  const isSheet = previewKind === "sheet";
  const isConfig = previewKind === "yaml" || previewKind === "toml";
  const defaultAspect = isSheet
    ? PREVIEW_CENTER_SHEET_ASPECT
    : previewKind === "xml"
      ? PREVIEW_CENTER_XML_ASPECT
      : previewKind === "json"
        ? PREVIEW_CENTER_JSON_ASPECT
        : isConfig
          ? PREVIEW_CENTER_CONFIG_ASPECT
          : PREVIEW_CENTER_A4_ASPECT;
  /** 内容宽高比：默认按类型（表格 16:9 / 文本 A4）；图片 onLoad 上报自然宽高比，换文件回落 */
  const [aspect, setAspect] = useState(defaultAspect);

  // 容器尺寸跟随（窗口缩放 / 分栏拖动 / 根 zoom 变化都会触发）。
  // deps 带 enabled：组件 enabled=false 时整体 return null，wrap 不在 DOM，
  // 只跑一次的量测会在开启翻转后永远拿不到容器（面板渲染被 box.w>0 卡死）。
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled]);

  // 面板首次挂载的同一提交里补测：chrome refs 此刻才落到 DOM，且面板插入后
  // 容器布局才最终稳定（首帧量测可能偏差几 px，导致 88% 上限核算超差）。
  const panelMounted = box.w > 0;
  useLayoutEffect(() => {
    if (!panelMounted) return;
    const el = wrapRef.current;
    if (el) {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    }
    const chrome = (headerRef.current?.offsetHeight ?? 0) + (footerRef.current?.offsetHeight ?? 0);
    if (chrome > 0) setChromeH((c) => (c === chrome ? c : chrome));
  }, [enabled, panelMounted]);

  // 换文件回落类型默认比例（表格 16:9 / 文本 A4）；图片分支经 PreviewBody/TextProbe
  // 上报自然宽高比覆盖。isSheet 时忽略迟到的图片上报，避免把表格窗口改回竖向比例。
  const entryPath = shownEntry?.path;
  useEffect(() => {
    setAspect(defaultAspect);
  }, [entryPath, defaultAspect]);
  const handleNaturalSize = useCallback(
    (s: { w: number; h: number } | null) => {
      if (isSheet) return;
      setAspect(s && s.w > 0 && s.h > 0 ? s.w / s.h : PREVIEW_CENTER_A4_ASPECT);
    },
    [isSheet],
  );

  if (!enabled) return null;

  const size = structuredFullscreen
    ? { w: box.w, h: box.h }
    : computeCenterWindowSize(box.w, box.h, aspect, chromeH);

  return (
    <div
      ref={wrapRef}
      data-testid="preview-center-wrap"
      className={cn(
        "pointer-events-none inset-0 flex items-center justify-center",
        structuredFullscreen ? "fixed z-[48]" : "absolute z-40",
      )}
    >
      {box.w > 0 && (
        <div
          data-testid="preview-center"
          className={cn(
            "pointer-events-auto flex flex-col overflow-hidden rounded-lg border bg-background/95 shadow-2xl backdrop-blur-sm transition-opacity duration-200 ease-out motion-reduce:transition-none",
            structuredFullscreen && "rounded-none border-0 bg-background backdrop-blur-none",
            expanded ? "opacity-100" : "pointer-events-none opacity-0",
          )}
          style={{ width: size.w, height: size.h }}
          aria-hidden={!expanded}
        >
          {/* 头部 */}
          <header ref={headerRef} className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
            {shownEntry ? (
              <>
                <NativeFileIcon entry={shownEntry} size={16} />
                <span className="min-w-0 flex-1 truncate text-xs font-medium" title={shownEntry.path}>
                  {shownEntry.name}
                </span>
              </>
            ) : (
              <span className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">{t("预览")}</span>
            )}
            <button
              data-testid="preview-center-switch-side"
              onClick={onSwitchSide}
              title={t("切换为侧边展示")}
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
            <button
              data-testid="preview-center-close"
              onClick={onCollapse}
              title={t("收起（空格）")}
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </header>

          {/* 内容 */}
          <div className="min-h-0 flex-1 overflow-hidden">
            <PreviewBody
              entry={shownEntry}
              onOpenExternal={onOpenExternal}
              onImageNaturalSize={handleNaturalSize}
              archiveUi={archiveUi}
              onToast={onToast}
              structuredFullscreen={structuredFullscreen}
              onToggleStructuredFullscreen={onToggleStructuredFullscreen}
            />
          </div>

          {/* 底部操作条（与拉门一致） */}
          <footer ref={footerRef} className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
            <button
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!shownEntry || shownEntry.is_dir}
              onClick={() => shownEntry && onOpenExternal(shownEntry.path)}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {shownEntry?.path.startsWith("sftp://") ? t("下载并打开") : t("外部打开")}
            </button>
            <button
              data-testid="preview-center-browse-btn"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canBrowse}
              title={canBrowse ? t("图文浏览模式（mod+shift+e）") : t("当前目录没有可预览的图片或文档")}
              onClick={onBrowse}
            >
              <GalleryVertical className="h-3.5 w-3.5" /> {t("浏览 »")}
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
