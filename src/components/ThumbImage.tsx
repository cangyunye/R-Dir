/**
 * 画廊模式缩略图（v0.27.0）：进入视口后经 Rust thumb_get 取 PNG data URL，
 * 内存 LRU 缓存（key = 路径|mtime，刷新目录后 mtime 变化自然失效）。
 * 不支持/加载失败渲染 fallback（调用方传大类型图标）。
 */
import { useEffect, useRef, useState } from "react";
import { thumbGet } from "@/lib/api";
import { cn } from "@/lib/utils";

/** v0.67 缩略图内存缓存按总字节数封顶（同 ImageView 口径）：高分屏 2x 缩略图体积更大，
 *  仅按条数（原 256 条）在照片墙上最坏可驻留数十 MB 到上百 MB。 */
const MAX_CACHE_BYTES = 96 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 512;
const cache = new Map<string, string>();
let cacheBytes = 0;

function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit); // 刷新 LRU 新鲜度
  }
  return hit;
}

function cacheSet(key: string, url: string) {
  const bytes = url.length; // data URL 为 ASCII，length ≈ 字节数
  const prev = cache.get(key);
  if (prev !== undefined) {
    cacheBytes -= prev.length;
    cache.delete(key);
  }
  if (bytes > MAX_CACHE_BYTES) return; // 单张超上限不缓存，只展示
  cache.set(key, url);
  cacheBytes += bytes;
  while (cache.size > MAX_CACHE_ENTRIES || cacheBytes > MAX_CACHE_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cacheBytes -= cache.get(oldest)?.length ?? 0;
    cache.delete(oldest);
  }
}

/** v0.67 缩略图请求并发上限：照片墙一次进入视口几十张时不把磁盘/解码线程打满 */
const MAX_CONCURRENT = 4;
let activeThumbs = 0;
const thumbQueue: (() => void)[] = [];

function requestThumb(path: string, size: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeThumbs += 1;
      thumbGet(path, size)
        .then(resolve, reject)
        .finally(() => {
          activeThumbs -= 1;
          const next = thumbQueue.shift();
          if (next) next();
        });
    };
    if (activeThumbs < MAX_CONCURRENT) run();
    else thumbQueue.push(run);
  });
}

export function ThumbImage({
  path,
  mtime,
  size,
  className,
  fallback,
}: {
  path: string;
  mtime: number | null;
  /** 请求的缩略图边长（px，前端展示尺寸，后端等比内切） */
  size: number;
  className?: string;
  fallback: React.ReactNode;
}) {
  // v0.67 按屏幕像素比请求：128 档在 2x 屏取 256 源图，避免缩略图发糊；缓存 key 带尺寸
  // （同一张图在相册条 144 与画廊 128/256 间不再串用同一份缓存）
  const dpr =
    typeof window !== "undefined" && typeof window.devicePixelRatio === "number" && window.devicePixelRatio > 0
      ? Math.min(3, window.devicePixelRatio)
      : 1;
  const reqSize = Math.max(96, Math.min(512, Math.round(size * dpr)));
  const key = `${path}|${mtime ?? 0}|${reqSize}`;
  const [url, setUrl] = useState<string | null>(() => cacheGet(key) ?? null);
  const [failed, setFailed] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(url !== null);

  useEffect(() => {
    setUrl(cacheGet(key) ?? null);
    setFailed(false);
  }, [key]);

  // 进入视口才开始取图（大量图片的目录避免一次性全量解码）。
  // 无 IntersectionObserver 的环境（jsdom 测试）直接视为可见。
  useEffect(() => {
    if (visible) return;
    const el = hostRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "256px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible || url || failed) return;
    let cancelled = false;
    requestThumb(path, reqSize)
      .then((data) => {
        if (cancelled) return;
        if (data) {
          cacheSet(key, data);
          setUrl(data);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, url, failed, path, reqSize, key]);

  return (
    <div ref={hostRef} className={cn("flex items-center justify-center", className)}>
      {url ? (
        <img
          src={url}
          alt=""
          aria-hidden
          draggable={false}
          className="max-h-full max-w-full rounded-md object-contain shadow-md"
        />
      ) : failed ? (
        fallback
      ) : (
        <div className="h-full w-full animate-pulse rounded-md bg-muted/60" />
      )}
    </div>
  );
}
