/**
 * 系统原生文件图标(v0.55):按扩展名(或 exe/msi 按文件)经 Rust native_icon_get
 * 取系统关联应用图标(Word/Excel…),失败/无关联/平台不支持回退内置 <FileIcon>。
 *
 * 缓存:模块级 LRU(key = ext|size;exe/msi 额外带 path|mtime)+ 同 key 在途
 * promise 去重(同扩展名大量行只发一次 invoke)。模式照搬 ThumbImage。
 * 开关:设置「文件图标:系统原生/内置」(persist.nativeIcons,默认开),关闭后
 * 直接渲染内置图标;切换经 rdir-native-icons-change 事件通知全部实例。
 */
import { useEffect, useState } from "react";
import { nativeIconGet } from "@/lib/api";
import { loadNativeIcons, saveNativeIcons } from "@/lib/persist";
import type { FileEntry } from "@/lib/types";
import { FileIcon } from "./FileIcon";
import { cn } from "@/lib/utils";

const MAX_CACHE = 256;
const cache = new Map<string, string>();

function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit); // 刷新 LRU 新鲜度
  }
  return hit;
}

function cacheSet(key: string, url: string) {
  cache.delete(key);
  cache.set(key, url);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** 在途去重:同 key 并发请求共享一次 invoke(列表滚动时同扩展名几十行并发) */
const inflight = new Map<string, Promise<string | null>>();

function fetchIcon(key: string, ext: string, path: string | undefined, size: number): Promise<string | null> {
  const hit = inflight.get(key);
  if (hit) return hit;
  const p = nativeIconGet(ext, path ?? null, size)
    .catch(() => null)
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Windows 上 exe/msi 每文件图标;其余扩展名级提取无需真实路径 */
function isPerFileExt(ext: string): boolean {
  return ext === "exe" || ext === "msi";
}

// ---- 开关 store:localStorage + 事件广播(设置面板切换后全部实例即时生效) ----

let enabledCache: boolean | null = null;
const CHANGE_EVENT = "rdir-native-icons-change";

export function nativeIconsEnabled(): boolean {
  if (enabledCache === null) enabledCache = loadNativeIcons();
  return enabledCache;
}

export function setNativeIconsEnabled(v: boolean): void {
  enabledCache = v;
  saveNativeIcons(v);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function NativeFileIcon({
  entry,
  size = 16,
  className,
}: {
  entry: FileEntry;
  size?: number;
  className?: string;
}) {
  const [enabled, setEnabled] = useState(nativeIconsEnabled());
  useEffect(() => {
    const onChange = () => setEnabled(nativeIconsEnabled());
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, []);

  const [url, setUrl] = useState<string | null>(null);

  // 目录/链接/远程路径不取原生图标;未启用时直接内置
  const eligible =
    enabled && !entry.is_dir && !entry.is_symlink && !entry.path.includes("://");

  const ext = entry.extension?.toLowerCase() ?? "";
  const perFile = eligible && isPerFileExt(ext);
  const sz = size <= 20 ? 32 : 256;
  // 缓存键与后端 native_icon.rs 保持一致：扩展名图标按 ext|size（所有同扩展名文件共享
  // 一次请求/LRU 条目），只有 exe/msi 这类每文件图标才带 path|mtime。
  const key = eligible ? (perFile ? `${entry.path}|${entry.modified ?? 0}|${sz}` : `${ext}|${sz}`) : "";

  useEffect(() => {
    if (!eligible) return;
    const cached = cacheGet(key);
    if (cached) {
      setUrl(cached);
      return;
    }
    // 未命中/无关联:保持 null = 渲染内置兜底(失败不重试,无负缓存必要)
    let cancelled = false;
    fetchIcon(key, ext, perFile ? entry.path : undefined, size <= 20 ? 32 : 256)
      .then((data) => {
        if (cancelled) return;
        if (data) {
          cacheSet(key, data);
          setUrl(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, eligible]);

  if (eligible && url) {
    return (
      <img
        src={url}
        width={size}
        height={size}
        alt=""
        aria-hidden
        draggable={false}
        className={cn("shrink-0 object-contain", className)}
      />
    );
  }
  // 失败/无关联/未启用 → 内置图标(加载中维持内置,首帧即有形)
  return <FileIcon entry={entry} size={size} className={className} />;
}
