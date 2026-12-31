/**
 * 图文浏览模式（v0.28.0）：目录内图片/文档的沉浸式浏览。
 * - 铺满整个应用窗口（fixed inset-0，盖住标签页/工具栏/侧栏/状态栏；对话框 z-50+ 仍在之上），暗色背景
 * - 中央：PreviewBody 复用（图片大图 / 文本卡 / 文档首页缩略图卡）
 * - v0.54.1 顶栏工具条（ImageGlass 式排布）：左转/右转90°、水平/垂直翻转、
 *   适配窗口/填满窗口/适配高度/适配宽度、相册面板开关、全屏（桌面 tauri / web API）
 * - 底部缩略图条：图片 = ThumbImage 懒加载卡；文档/文本 = 图标+文件名小卡；
 *   收录清单由调用方给（App 经 useSniffPreviewList），当前项高亮并滚动居中；
 *   横向滚动条隐藏（滚轮/拖拽横移）
 * - 键盘（capture 捕获，先于 App 全局分发）：←/→/↑/↓ 切换、Home/End、G 相册面板、
 *   Enter 外部打开、ESC 退出；导航即选中（onNavigate → 窗格 selection），三方同步
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Expand,
  ExternalLink,
  FlipHorizontal,
  FlipVertical,
  GalleryHorizontal,
  MoveHorizontal,
  MoveVertical,
  RotateCcw,
  RotateCw,
  Scan,
  X,
} from "lucide-react";
import { NativeFileIcon } from "@/components/NativeFileIcon";
import { ThumbImage } from "@/components/ThumbImage";
import { PreviewBody } from "@/components/preview/PreviewBody";
import { prefetchImage } from "@/components/preview/ImageView";
import { browseKindOf, isImageEntry, previewKindOf, IDENTITY_TRANSFORM, ZOOM_STEP, clampZoom, type BrowseKind, type ImageTransform, type PreviewFitMode } from "@/lib/preview";
import { isSniffedImage } from "@/lib/probe";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { WHEEL_NAV_INITIAL, stepWheelNav, type WheelNavState } from "@/lib/wheel-nav";
import type { FileEntry } from "@/lib/types";
import { useModalLayer } from "@/hooks/useModalLayer";
import { isTopModalLayer } from "@/lib/modal-stack";

const FIT_MODES: { mode: PreviewFitMode; title: string; icon: typeof Scan }[] = [
  { mode: "contain", title: "适配窗口", icon: Scan },
  { mode: "cover", title: "填满窗口", icon: Expand },
  { mode: "fitH", title: "适配高度", icon: MoveVertical },
  { mode: "fitW", title: "适配宽度", icon: MoveHorizontal },
];

export function BrowseMode({
  list,
  primaryPath,
  onNavigate,
  onClose,
  onOpenExternal,
  onToast,
}: {
  /** 收录清单（App 经 useSniffPreviewList：可预览类型 + 未知类型嗅探命中的图片，v0.42） */
  list: FileEntry[];
  /** 焦点窗格主选中（selection[0] ?? null） */
  primaryPath: string | null;
  /** 导航即选中：把 path 设为窗格选中 */
  onNavigate: (path: string) => void;
  onClose: () => void;
  onOpenExternal: (path: string) => void;
  /** v0.55 操作反馈（表格复制成功等） */
  onToast?: (text: string) => void;
}) {
  const index = Math.max(
    0,
    list.findIndex((e) => e.path === primaryPath),
  );
  const current: FileEntry | null = list[index] ?? null;
  /** v0.55 顶栏工具条按类型渲染：图片(含嗅探命中)出全套图像工具，
   *  视频/音频预留空槽（未来播放控制），文本/文档/表格/其他不出图像按钮 */
  const browseKind: BrowseKind = current
    ? previewKindOf(current) === "image" || isSniffedImage(current)
      ? "image"
      : browseKindOf(current)
    : "other";
  const isImage = browseKind === "image";
  const stripRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const pagerRef = useRef<WheelNavState>(WHEEL_NAV_INITIAL);
  const t = useT();

  // ---- v0.54.1 显示变换 / 适配模式 / 相册面板 / 全屏 / 缩放 ----
  const [transform, setTransform] = useState<ImageTransform>(IDENTITY_TRANSFORM);
  const [fitMode, setFitMode] = useState<PreviewFitMode>("contain");
  const [zoomScale, setZoomScale] = useState(1);
  const [stripVisible, setStripVisible] = useState(true);

  const stepBy = useCallback(
    (d: number) => {
      if (list.length === 0) return;
      const next = Math.min(list.length - 1, Math.max(0, index + d));
      if (next !== index) onNavigate(list[next].path);
    },
    [list, index, onNavigate],
  );

  // 切换图片：显示变换与缩放重置（适配模式保留，符合「浏览一批图用同一参照」的直觉）；
  // 滚轮分页器只清累计量、保留锁定态，避免滚轮翻页后的惯性事件因 index 重置而连翻
  useEffect(() => {
    setTransform(IDENTITY_TRANSFORM);
    setZoomScale(1);
    pagerRef.current = { ...pagerRef.current, acc: 0 };
  }, [index]);

  // v0.67 预取前后相邻图片原图：方向键连续翻图更顺（LRU 上限仍由 ImageView 256MB 把关）
  useEffect(() => {
    if (!isImage) return;
    for (const i of [index - 1, index + 1]) {
      const e = list[i];
      if (e && isImageEntry(e)) prefetchImage(e.path, e.modified);
    }
  }, [index, isImage, list]);

  const rotate = (dir: 1 | -1) => {
    setTransform((tf) => ({ ...tf, rotate: (((tf.rotate + dir * 90) % 360 + 360) % 360) as 0 | 90 | 180 | 270 }));
  };
  const flip = (axis: "H" | "V") => {
    setTransform((tf) => (axis === "H" ? { ...tf, flipH: !tf.flipH } : { ...tf, flipV: !tf.flipV }));
  };
  const nudgeZoom = (factor: number) => {
    setZoomScale((z) => clampZoom(z * factor));
  };

  // 当前项滚动居中
  useEffect(() => {
    tileRefs.current[index]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [index]);

  // v0.34.1 弹层栈登记：更高层弹层（删除确认等）打开时按键让位
  useModalLayer("browse", 40, true);

  // 键盘导航（capture，避免落回全局快捷键分发，如 ESC=取消选择）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isTopModalLayer("browse")) return;
      const step = stepBy;
      switch (e.key) {
        // v0.54.1 Ctrl+←/→ = 左转/右转 90°（显示态变换）；普通方向键 = 切换
        case "ArrowRight":
          if (e.ctrlKey) {
            e.preventDefault();
            e.stopPropagation();
            if (isImage) rotate(1);
            break;
          }
          e.preventDefault();
          e.stopPropagation();
          step(1);
          break;
        case "ArrowDown":
          e.preventDefault();
          e.stopPropagation();
          step(1);
          break;
        case "ArrowLeft":
          if (e.ctrlKey) {
            e.preventDefault();
            e.stopPropagation();
            if (isImage) rotate(-1);
            break;
          }
          e.preventDefault();
          e.stopPropagation();
          step(-1);
          break;
        case "ArrowUp":
          e.preventDefault();
          e.stopPropagation();
          step(-1);
          break;
        case "Home":
          e.preventDefault();
          e.stopPropagation();
          if (list.length > 0) onNavigate(list[0].path);
          break;
        case "End":
          e.preventDefault();
          e.stopPropagation();
          if (list.length > 0) onNavigate(list[list.length - 1].path);
          break;
        case "Enter":
          e.preventDefault();
          e.stopPropagation();
          if (current) onOpenExternal(current.path);
          break;
        // v0.54.1 专属键位：适配/缩放/翻转/相册面板（仅浏览模式，全局无冲突）
        case "1":
          if (!isImage) break; // 非图片类型不适用适配模式（不吞键）
          e.preventDefault();
          e.stopPropagation();
          setFitMode("actual");
          break;
        case "2":
          if (!isImage) break; // 非图片类型不适用适配模式（不吞键）
          e.preventDefault();
          e.stopPropagation();
          setFitMode("fitW");
          break;
        case "3":
          if (!isImage) break; // 非图片类型不适用适配模式（不吞键）
          e.preventDefault();
          e.stopPropagation();
          setFitMode("fitH");
          break;
        case "5":
          if (!isImage) break; // 非图片类型不适用适配模式（不吞键）
          e.preventDefault();
          e.stopPropagation();
          setFitMode("contain");
          break;
        case "6":
          if (!isImage) break; // 非图片类型不适用适配模式（不吞键）
          e.preventDefault();
          e.stopPropagation();
          setFitMode("cover");
          break;
        case "h":
        case "H":
          if (!isImage) break;
          e.preventDefault();
          e.stopPropagation();
          flip("H");
          break;
        case "v":
        case "V":
          if (!isImage) break;
          e.preventDefault();
          e.stopPropagation();
          flip("V");
          break;
        case "-":
          if (!isImage) break;
          e.preventDefault();
          e.stopPropagation();
          nudgeZoom(1 / ZOOM_STEP);
          break;
        case "+":
        case "=":
          if (!isImage) break;
          e.preventDefault();
          e.stopPropagation();
          nudgeZoom(ZOOM_STEP);
          break;
        case "g":
        case "G":
          e.preventDefault();
          e.stopPropagation();
          setStripVisible((v) => !v);
          break;
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          onClose();
          break;
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [list, index, current, isImage, onNavigate, onOpenExternal, onClose, stepBy]);

  // v0.73.1 中央展示区滚轮翻页：普通滚轮 = 上一项/下一项（所有条目类型），
  // Ctrl+滚轮让位给 ImageView 缩放（非图片时仅阻止默认缩放）。
  // React 合成 wheel 是 passive，capture + passive:false 先于 ImageView 的滚轮监听
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      if (!isTopModalLayer("browse")) return;
      if (e.ctrlKey) {
        // 不 stopPropagation：图片查看器需要收到 Ctrl+滚轮以执行缩放
        e.preventDefault();
        return;
      }
      if (e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const r = stepWheelNav(pagerRef.current, {
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ts: performance.now(),
      });
      pagerRef.current = r.state;
      if (r.dir !== 0) stepBy(r.dir);
    };
    stage.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => stage.removeEventListener("wheel", onWheel, { capture: true });
  }, [stepBy]);

  // 缩略图条纵向滚轮 → 横向滚动（React 合成 wheel 是 passive，需原生监听）
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, [list.length, stripVisible]);

  const toolBtn =
    "flex items-center justify-center rounded-md border border-white/20 p-1.5 text-zinc-200 transition-colors hover:bg-white/10";
  const toolBtnActive = "border-primary bg-primary/25 text-zinc-100";

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black/90 text-zinc-100" data-testid="browse-mode">
      {/* 顶栏：三栏网格（左=文件名可截断 / 中=工具条恒居中 / 右=计数+操作）——
          v0.54.1 工具条不再随文件名长短漂移 */}
      <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {current && <NativeFileIcon entry={current} size={16} />}
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium"
            title={current?.path}
          >
            {current?.name ?? t("当前目录没有可预览的图片或文档")}
          </span>
        </div>

        {/* 工具条（v0.55 按类型）：图片 = 旋转/翻转 | 适配四模式 | 相册面板；
            视频/音频 = 预留空槽（未来播放控制）；文本/文档/表格/其他 = 无按钮。
            全屏钮移除：Tauri capability 放行后仍无效的机型差异未定，待后续再议 */}
        <div className="flex items-center gap-1" data-testid="browse-toolbar" data-kind={browseKind}>
          {isImage && (
            <>
              <button className={toolBtn} title={t("左转90°")} onClick={() => rotate(-1)}>
                <RotateCcw className="h-4 w-4" />
              </button>
              <button className={toolBtn} title={t("右转90°")} onClick={() => rotate(1)}>
                <RotateCw className="h-4 w-4" />
              </button>
              <button className={toolBtn} title={t("水平翻转")} onClick={() => flip("H")}>
                <FlipHorizontal className="h-4 w-4" />
              </button>
              <button className={toolBtn} title={t("垂直翻转")} onClick={() => flip("V")}>
                <FlipVertical className="h-4 w-4" />
              </button>
              <span className="mx-0.5 h-4 w-px bg-white/15" />
              {FIT_MODES.map(({ mode, title, icon: Icon }) => (
                <button
                  key={mode}
                  className={cn(toolBtn, fitMode === mode && toolBtnActive)}
                  title={t(title)}
                  onClick={() => setFitMode(mode)}
                >
                  <Icon className="h-4 w-4" />
                </button>
              ))}
              <span className="mx-0.5 h-4 w-px bg-white/15" />
              <button
                className={cn(toolBtn, stripVisible && toolBtnActive)}
                title={t("相册面板")}
                onClick={() => setStripVisible((v) => !v)}
              >
                <GalleryHorizontal className="h-4 w-4" />
              </button>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2">
          <span className="shrink-0 font-mono text-xs text-zinc-400" data-testid="browse-counter">
            {list.length > 0 ? `${index + 1} / ${list.length}` : "0 / 0"}
          </span>
          <button
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-white/20 px-2 py-1 text-xs transition-colors hover:bg-white/10 disabled:opacity-40"
            disabled={!current}
            onClick={() => current && onOpenExternal(current.path)}
          >
            <ExternalLink className="h-3.5 w-3.5" /> {t("外部打开")}
          </button>
          <button
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-white/20 px-2 py-1 text-xs transition-colors hover:bg-white/10"
            onClick={onClose}
            title={t("退出（Esc）")}
          >
            <X className="h-3.5 w-3.5" /> {t("退出")}
          </button>
        </div>
      </header>

      {/* 中央内容（文本/表格包主题卡保证任何主题下可读；表格卡不限 A4 宽度，横向铺开数据） */}
      <div ref={stageRef} data-testid="browse-stage" className="min-h-0 flex-1 overflow-hidden">
        {current &&
        (previewKindOf(current) === "text" ||
          previewKindOf(current) === "xml" ||
          previewKindOf(current) === "json" ||
          previewKindOf(current) === "yaml" ||
          previewKindOf(current) === "toml") ? (
          <div
            className={cn(
              "mx-auto h-full w-full p-4",
              previewKindOf(current) === "xml" ||
              previewKindOf(current) === "json" ||
              previewKindOf(current) === "yaml" ||
              previewKindOf(current) === "toml"
                ? "max-w-5xl"
                : "max-w-4xl",
            )}
          >
            <div className="h-full overflow-hidden rounded-lg bg-background shadow-xl">
              <PreviewBody entry={current} onOpenExternal={onOpenExternal} onToast={onToast} />
            </div>
          </div>
        ) : current && previewKindOf(current) === "sheet" ? (
          <div className="mx-auto h-full w-full p-3 sm:p-4">
            <div className="h-full overflow-hidden rounded-lg bg-background shadow-xl">
              <PreviewBody entry={current} onOpenExternal={onOpenExternal} onToast={onToast} />
            </div>
          </div>
        ) : (
          <PreviewBody
            entry={current}
            onOpenExternal={onOpenExternal}
            onToast={onToast}
            imageTransform={transform}
            imageFitMode={fitMode}
            imageZoomScale={zoomScale}
            onImageZoomScaleChange={setZoomScale}
            imageWheelMode="ctrl-zoom"
          />
        )}
      </div>

      {/* 底部横向缩略图条：滚轮/拖拽横移（v0.54.1 隐藏滚动条 + 相册面板可关） */}
      {stripVisible && (
        <footer className="shrink-0 border-t border-white/10 px-3 py-2">
          <div
            ref={stripRef}
            className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {list.map((e, i) => {
              const active = i === index;
              const kind = previewKindOf(e);
              // v0.42 嗅探命中的未知类型图片与原生图片同款缩略图 tile
              const img = kind === "image" || isSniffedImage(e);
              return (
                <button
                  key={e.path}
                  ref={(el) => {
                    tileRefs.current[i] = el;
                  }}
                  onClick={() => onNavigate(e.path)}
                  className={cn(
                    "relative shrink-0 overflow-hidden rounded-md border transition-all",
                    img ? "h-16 w-20" : "h-16 w-24 px-1.5",
                    active
                      ? "border-primary ring-2 ring-primary ring-offset-1 ring-offset-black/90"
                      : "border-white/15 opacity-70 hover:opacity-100",
                  )}
                  title={e.name}
                >
                  {img ? (
                    <ThumbImage
                      path={e.path}
                      mtime={e.modified}
                      size={144}
                      className="h-full w-full"
                      fallback={<NativeFileIcon entry={e} size={22} />}
                    />
                  ) : (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-background/95 text-foreground">
                      <NativeFileIcon entry={e} size={20} />
                      <span className="line-clamp-2 w-full break-all text-center text-[9px] leading-tight">
                        {e.name}
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="pt-1 text-center text-[10px] text-zinc-500">
            {t("← → 切换 · 滚轮翻页 · Ctrl+滚轮缩放 · Home/End 首尾 · G 相册面板 · Enter 外部打开 · Esc 退出（缩略图条滚轮/拖拽横移）")}
          </div>
        </footer>
      )}
    </div>
  );
}
