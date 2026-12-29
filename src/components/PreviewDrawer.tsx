/**
 * 预览栏（v0.28.0）：右侧覆盖式拉门，悬浮在内容区上方（不挤压分屏布局）。
 * - 展开面板：头部（图标+文件名+收起）+ 内容（PreviewBody 按类型分发）+ 底部操作条
 * - 收起：贴边细把手（点击或 空格 拉出）
 * - 左缘拖拽调宽（280–720，App 持久化）；开合 transform 200ms
 * 挂载点：内容行容器（relative），故 top/bottom 自动落在工具栏与状态栏之间。
 */
import { useRef } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, GalleryVertical, RectangleVertical } from "lucide-react";
import { NativeFileIcon } from "@/components/NativeFileIcon";
import { PreviewBody } from "@/components/preview/PreviewBody";
import type { ArchiveUiProps } from "@/components/preview/ArchiveInline";
import { PREVIEW_WIDTH_MAX, PREVIEW_WIDTH_MIN } from "@/lib/persist";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import type { FileEntry } from "@/lib/types";

export function PreviewDrawer({
  entry,
  enabled,
  expanded,
  width,
  canBrowse,
  onExpand,
  onCollapse,
  onWidthChange,
  onBrowse,
  onOpenExternal,
  archiveUi,
  onSwitchCenter,
  onToast,
  structuredFullscreen = false,
  onToggleStructuredFullscreen,
}: {
  /** 焦点窗格主选中（null = 占位提示） */
  entry: FileEntry | null;
  enabled: boolean;
  expanded: boolean;
  width: number;
  /** 当前目录存在可预览条目时才可进入浏览模式 */
  canBrowse: boolean;
  onExpand: () => void;
  onCollapse: () => void;
  onWidthChange: (width: number) => void;
  onBrowse: () => void;
  onOpenExternal: (path: string) => void;
  /** v0.54 压缩包查看插件（zip + 插件开启时由 App 装配；缺省 = 信息卡） */
  archiveUi?: ArchiveUiProps;
  /** v0.54.1 切换为居中大窗展示（与 PreviewCenter 的「切回侧边」互为逆操作） */
  onSwitchCenter?: () => void;
  /** v0.55 操作反馈（表格复制成功等） */
  onToast?: (text: string) => void;
  /** v0.63 JSON/YAML/TOML 全屏：拉门铺满整个应用窗口（不卸载内容，状态保留） */
  structuredFullscreen?: boolean;
  onToggleStructuredFullscreen?: () => void;
}) {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const t = useT();
  /** 收起态不再跟随选中触发新预览；保留最近一次展开时的内容（JSON 展开/搜索/滚动状态不丢），
   *  再次展开才切到当前选中。 */
  const lastEntryRef = useRef<FileEntry | null>(expanded ? entry : null);
  if (expanded && entry) lastEntryRef.current = entry;
  const shownEntry = expanded ? entry : lastEntryRef.current;

  if (!enabled) return null;

  const startResize = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { startX: e.clientX, startWidth: width };
  };
  const onResize = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    // 左缘向左拖 = 变宽
    const next = d.startWidth + (d.startX - e.clientX);
    onWidthChange(Math.min(PREVIEW_WIDTH_MAX, Math.max(PREVIEW_WIDTH_MIN, next)));
  };
  const endResize = () => {
    dragRef.current = null;
  };

  return (
    <>
      {/* 收起态：贴边把手 */}
      {!expanded && (
        <button
          data-testid="preview-handle"
          onClick={onExpand}
          title={t("展开预览栏（空格）")}
          className="absolute right-0 top-1/2 z-40 flex h-16 w-5 -translate-y-1/2 items-center justify-center rounded-l-md border border-r-0 bg-background/90 text-muted-foreground shadow-md backdrop-blur-sm transition-colors hover:bg-accent hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      )}

      {/* 拉门面板（收起时平移出视口，保留 200ms 滑动动画）。
          v0.63 结构化预览全屏：改为 fixed 铺满窗口（z-48 低于对话框），
          内容组件不卸载 → 展开状态/搜索词/滚动位置保留。 */}
      <div
        data-testid="preview-drawer"
        className={cn(
          "bottom-0 right-0 top-0 flex flex-col border-l bg-background/95 shadow-2xl backdrop-blur-sm",
          structuredFullscreen
            ? "fixed left-0 z-[48] w-full border-l-0 bg-background backdrop-blur-none"
            : "absolute z-40 transition-transform duration-200 ease-out",
          !structuredFullscreen && (expanded ? "translate-x-0" : "translate-x-full"),
        )}
        style={structuredFullscreen ? undefined : { width }}
        aria-hidden={!expanded}
      >
        {/* 左缘拖宽手柄（全屏时不可拖） */}
        {!structuredFullscreen && (
          <div
            className="absolute inset-y-0 left-0 z-10 w-1 cursor-ew-resize transition-colors hover:bg-primary/40"
            onPointerDown={startResize}
            onPointerMove={onResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            title={t("拖拽调宽")}
          />
        )}

        {/* 头部 */}
        <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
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
          {onSwitchCenter && (
            <button
              data-testid="preview-drawer-switch-center"
              onClick={onSwitchCenter}
              title={t("切换为居中展示")}
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <RectangleVertical className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={onCollapse}
            title={t("收起（空格）")}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </header>

        {/* 内容 */}
        <div className="min-h-0 flex-1 overflow-hidden">
          <PreviewBody
            entry={shownEntry}
            onOpenExternal={onOpenExternal}
            archiveUi={archiveUi}
            onToast={onToast}
            structuredFullscreen={structuredFullscreen}
            onToggleStructuredFullscreen={onToggleStructuredFullscreen}
          />
        </div>

        {/* 底部操作条 */}
        <footer className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
          <button
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!shownEntry || shownEntry.is_dir}
            onClick={() => shownEntry && onOpenExternal(shownEntry.path)}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {shownEntry?.path.startsWith("sftp://") ? t("下载并打开") : t("外部打开")}
          </button>
          <button
            data-testid="preview-browse-btn"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canBrowse}
            title={canBrowse ? t("图文浏览模式（mod+shift+e）") : t("当前目录没有可预览的图片或文档")}
            onClick={onBrowse}
          >
            <GalleryVertical className="h-3.5 w-3.5" /> {t("浏览 »")}
          </button>
        </footer>
      </div>
    </>
  );
}
