/**
 * 预览原图查看器（v0.28.0）：preview_data 原字节 data URL。
 * - 滚轮缩放（以光标为中心，基准 1–10 倍，1 = 当前适配模式）；v0.73.1 支持 ctrl-zoom
 *   模式（浏览模式普通滚轮归相册翻页，仅 Ctrl+滚轮缩放）
 * - 拖拽平移；双击切换 适配 ⇄ 100%
 * - v0.54.1 浏览模式工具条计划：外部可下发显示变换（旋转/镜像）与适配模式
 *   （contain/cover/fitH/fitW），图片按布局计算显式渲染（不再依赖 max 约束隐式适配）；
 *   底部紧凑工具条可隐藏（浏览模式的缩放/变换控制收敛到顶栏工具条）
 * - 内存 LRU 缓存（key = 路径|mtime），选中切换往返不重复加载
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { previewData } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import {
  IDENTITY_TRANSFORM,
  ZOOM_STEP,
  clampZoom,
  computeImageLayout,
  transformSwapsDimensions,
  type ImageTransform,
  type PreviewFitMode,
} from "@/lib/preview";

/** v0.34.1 内存缓存上限改按总字节数：base64 比原字节膨胀 33%，后端单图上限 30MB，
 *  此前按张数（24 张）缓存连翻大图最坏可驻留 ~1GB；256MB 上限 + 单图超限不缓存。 */
const MAX_CACHE_BYTES = 256 * 1024 * 1024;
const cache = new Map<string, string>();
let cacheBytes = 0;

function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, url: string) {
  const bytes = url.length; // data URL 为 ASCII，length ≈ 字节数
  if (bytes > MAX_CACHE_BYTES) {
    // 超大单图不缓存，只展示
    cacheBytes -= cache.get(key)?.length ?? 0;
    cache.delete(key);
    return;
  }
  cacheBytes -= cache.get(key)?.length ?? 0;
  cache.delete(key);
  cache.set(key, url);
  cacheBytes += bytes;
  while (cacheBytes > MAX_CACHE_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cacheBytes -= cache.get(oldest)?.length ?? 0;
    cache.delete(oldest);
  }
}

/** v0.73.1 滚轮分工：默认 zoom = 普通滚轮也缩放；ctrl-zoom = 浏览模式下仅 Ctrl+滚轮缩放 */
export type ImageWheelMode = "zoom" | "ctrl-zoom";

/** v0.67 相邻图片预取：浏览/查看器切图前先把前后一张原图拉进同一份 LRU 缓存。
 *  v0.67 perf：同 key 在途请求共享；即使调用方已取消/切走，响应仍回填缓存，
 *  快速 A→B→A 不再重新读整张图。 */
const pendingImages = new Map<string, Promise<string | null>>();
function fetchImage(path: string, key: string): Promise<string | null> {
  const existing = pendingImages.get(key);
  if (existing) return existing;
  const task = previewData(path)
    .then((d) => {
      if (d) cacheSet(key, d);
      return d;
    })
    .finally(() => pendingImages.delete(key));
  pendingImages.set(key, task);
  return task;
}
export function prefetchImage(path: string, mtime: number | null) {
  const key = `${path}|${mtime ?? 0}`;
  if (cacheGet(key) !== undefined || pendingImages.has(key)) return;
  void fetchImage(path, key).catch(() => {});
}

export function ImageView({
  path,
  mtime,
  fallback,
  className,
  onNaturalSize,
  /** v0.54.1 显示变换（旋转/镜像），BrowseMode 工具条下发；缺省 = 无变换 */
  transform = IDENTITY_TRANSFORM,
  /** v0.54.1 适配模式（contain = 旧「适配」语义）；缺省 contain */
  fitMode = "contain",
  /** 底部紧凑工具条（侧边栏/居中大窗显示；浏览模式控制收敛到顶栏，传 false 隐藏） */
  showToolbar = true,
  /** 受控缩放倍率（≥1，相对当前适配模式基准；缺省 = 组件内部自管，浏览模式键盘 −/+ 经此下发） */
  zoomScale,
  onZoomScaleChange,
  /** v0.73.1 滚轮模式：浏览模式传 ctrl-zoom（普通滚轮归 BrowseMode 翻页）；缺省 zoom 保持原行为 */
  wheelMode = "zoom",
}: {
  path: string;
  mtime: number | null;
  /** 原图不可预览（格式不支持/读取失败）时的回退渲染 */
  fallback: React.ReactNode;
  className?: string;
  /** v0.54 居中大窗图片自适应：img 加载成功回报自然尺寸；切换/失败回报 null（未传 = 不上报） */
  onNaturalSize?: (size: { w: number; h: number } | null) => void;
  transform?: ImageTransform;
  fitMode?: PreviewFitMode;
  showToolbar?: boolean;
  zoomScale?: number;
  onZoomScaleChange?: (z: number) => void;
  wheelMode?: ImageWheelMode;
}) {
  const t = useT();
  const key = `${path}|${mtime ?? 0}`;
  const [url, setUrl] = useState<string | null>(() => cacheGet(key) ?? null);
  const [failed, setFailed] = useState(false);
  /** 用户缩放倍率（相对当前适配模式的基准，≥1）；受控/非受控双模 */
  const [zoomState, setZoomState] = useState(1);
  const zoom = zoomScale ?? zoomState;
  const setZoom = (z: number) => {
    const c = clampZoom(z);
    if (onZoomScaleChange) onZoomScaleChange(c);
    else setZoomState(c);
  };
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  const [natSize, setNatSize] = useState({ w: 0, h: 0 });
  // 回调进 ref：效果依赖不随调用方匿名函数变化而重触发
  const onNaturalSizeRef = useRef(onNaturalSize);
  onNaturalSizeRef.current = onNaturalSize;

  // 路径/_mtime 变化：重置视图与加载态
  useEffect(() => {
    const cached = cacheGet(`${path}|${mtime ?? 0}`);
    setUrl(cached ?? null);
    setFailed(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const img = imgRef.current;
    // 切到相同 data URL（同内容图片/相同桩）时浏览器不会重发 load：沿用已加载自然尺寸，
    // 否则 natSize 被清零后布局/百分比工具栏消失
    const keepLoaded =
      cached !== undefined &&
      !!img &&
      img.complete &&
      img.naturalWidth > 0 &&
      img.naturalHeight > 0 &&
      img.src === cached;
    if (keepLoaded) {
      const size = { w: img.naturalWidth, h: img.naturalHeight };
      setNatSize(size);
      onNaturalSizeRef.current?.(size);
    } else {
      setNatSize({ w: 0, h: 0 });
      onNaturalSizeRef.current?.(null);
    }
  }, [path, mtime]);

  useEffect(() => {
    if (url || failed) return;
    let cancelled = false;
    fetchImage(path, key)
      .then((d) => {
        if (cancelled) return;
        if (d) {
          setUrl(d);
        } else {
          setFailed(true);
          onNaturalSizeRef.current?.(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          onNaturalSizeRef.current?.(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [url, failed, path, key]);

  // 容器尺寸入状态（布局计算依赖；zoom 相对基准所以容器变化需重排）
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => setBoxSize({ w: box.clientWidth, h: box.clientHeight }));
    ro.observe(box);
    setBoxSize({ w: box.clientWidth, h: box.clientHeight });
    return () => ro.disconnect();
  }, []);

  // img onLoad：自然尺寸记录/上报（适配布局与居中大窗图片自适应用）
  const handleImgLoad = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      const img = e.currentTarget;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setNatSize({ w: img.naturalWidth, h: img.naturalHeight });
        onNaturalSizeRef.current?.({ w: img.naturalWidth, h: img.naturalHeight });
      }
    },
    [],
  );

  const applyZoom = useCallback(
    (nextZoom: number, cx?: number, cy?: number) => {
      const nz = clampZoom(nextZoom);
      const box = boxRef.current;
      if (nz === zoom) return;
      const rotated = transform.rotate !== 0;
      if (
        cx === undefined ||
        cy === undefined ||
        !box ||
        rotated ||
        transform.flipH ||
        transform.flipV
      ) {
        // 变换态锚点换算复杂：退化为中心缩放
        setZoom(nz);
        return;
      }
      // 以光标为锚：保持光标下的图像点不动（相对容器中心推导）
      const r = box.getBoundingClientRect();
      const dx = cx - (r.left + r.width / 2);
      const dy = cy - (r.top + r.height / 2);
      const k = nz / zoom;
      setPan({ x: dx - (dx - pan.x) * k, y: dy - (dy - pan.y) * k });
      setZoom(nz);
    },
    [zoom, pan, transform],
  );

  // React 根节点 wheel 是 passive，preventDefault 需原生监听
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !url) return;
    const onWheel = (e: WheelEvent) => {
      // v0.73.1 浏览模式：普通滚轮让给 BrowseMode 翻页，只有 Ctrl+滚轮缩放
      if (wheelMode === "ctrl-zoom" && !e.ctrlKey) return;
      e.preventDefault();
      applyZoom(zoom * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), e.clientX, e.clientY);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [url, zoom, applyZoom, wheelMode]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { px: e.clientX, py: e.clientY, x: pan.x, y: pan.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    setPan({ x: d.x + (e.clientX - d.px), y: d.y + (e.clientY - d.py) });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  // 布局：显式显示尺寸（适配模式 × 变换 × 用户缩放）
  const layout = computeImageLayout(
    boxSize.w,
    boxSize.h,
    natSize.w,
    natSize.h,
    fitMode,
    transform,
    zoom,
  );
  const effW = transformSwapsDimensions(transform) ? natSize.h : natSize.w;
  // 显示比自然尺寸的百分比（zoom=1 时即当前模式的适配比）
  const actualPct = effW > 0 ? Math.round((layout.w / effW) * 100) : 0;
  const fitView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  const actualSize = () => {
    // 实际大小：显示尺寸 = 交换后的自然尺寸 → 反解用户倍率
    const swap = transformSwapsDimensions(transform);
    const baseW = swap ? natSize.h : natSize.w;
    setZoom(clampZoom(baseW > 0 ? natSize.w / baseW : 1));
    setPan({ x: 0, y: 0 });
  };

  const sx = transform.flipH ? -1 : 1;
  const sy = transform.flipV ? -1 : 1;

  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      <div
        ref={boxRef}
        data-testid="preview-image"
        className="relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={fitView}
        style={{ cursor: dragRef.current ? "grabbing" : "grab" }}
        title={
          wheelMode === "ctrl-zoom"
            ? t("Ctrl+滚轮缩放 · 拖拽平移 · 双击适配")
            : t("滚轮缩放 · 拖拽平移 · 双击适配")
        }
      >
        {url ? (
          <img
            ref={imgRef}
            src={url}
            alt=""
            draggable={false}
            onLoad={handleImgLoad}
            // 自然尺寸未知（首帧）先用约束适配显示（同时触发 onLoad），已知后切显式布局
            className={
              natSize.w > 0
                ? // max-w-none / max-h-none 必须显式解除：Tailwind Preflight 对 img
                  // 设了 max-width:100%，会覆盖不了内联 width 却把放大后的宽度压回
                  // 容器宽，而内联 height 仍是 layout.h → 图片被纵向拉伸。
                  // shrink-0 同理防止 flex 容器把宽度压缩而高度不变。
                  "shrink-0 select-none max-h-none max-w-none"
                : "max-h-full max-w-full object-contain select-none"
            }
            style={
              natSize.w > 0
                ? {
                    width: layout.w,
                    height: layout.h,
                    transform: `translate(${pan.x}px, ${pan.y}px) rotate(${transform.rotate}deg) scale(${sx}, ${sy})`,
                  }
                : undefined
            }
          />
        ) : failed ? (
          fallback
        ) : (
          <div className="h-full w-full animate-pulse bg-muted/40" />
        )}
      </div>
      {showToolbar && url && natSize.w > 0 && (
        // v0.54.1 定稿：无背景纯文字行「− 适配 + 百分比%」——适配点按回适配，
        // 尾数为相对原图的当前缩放比；不加任何底色/边框，浮在暗底上不抢画面
        <div
          data-testid="iv-toolbar"
          className="flex w-fit items-center gap-2 px-2 py-0.5 text-[11px] text-zinc-400"
        >
          <button
            data-testid="iv-zoom-out"
            className="px-0.5 hover:text-zinc-100"
            onClick={() => applyZoom(zoom / ZOOM_STEP)}
            title={t("缩小")}
          >
            −
          </button>
          <button
            data-testid="iv-fit"
            onClick={fitView}
            title={t("适配窗口")}
            className="px-0.5 hover:text-zinc-100"
          >
            {t("适配")}
          </button>
          <button
            data-testid="iv-zoom-in"
            className="px-0.5 hover:text-zinc-100"
            onClick={() => applyZoom(zoom * ZOOM_STEP)}
            title={t("放大")}
          >
            +
          </button>
          <span
            data-testid="iv-percent"
            className="min-w-9 text-center font-mono tabular-nums"
            title={t("实际大小")}
            onClick={actualSize}
          >
            {actualPct}%
          </span>
        </div>
      )}
    </div>
  );
}
