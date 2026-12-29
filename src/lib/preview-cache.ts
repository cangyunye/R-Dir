/**
 * 文本预览会话缓存（TextView / StructuredView 共用）：
 * - key = path|mtime|size，文件变化自然失效；
 * - 按字符数估算内存封顶 16MB，LRU 淘汰；
 * - 合并在途请求：快速切换 A→B→A 不重复走 IPC；调用方取消后响应仍回填缓存。
 */
import { readTextFile } from "@/lib/api";

export type TextPreview = Awaited<ReturnType<typeof readTextFile>>;

const MAX_BYTES = 16 * 1024 * 1024;
const cache = new Map<string, TextPreview>();
let cacheBytes = 0;
const pending = new Map<string, Promise<TextPreview>>();

/** 测试隔离用：清空会话缓存与在途登记。 */
export function clearTextPreviewCache() {
  cache.clear();
  cacheBytes = 0;
  pending.clear();
}

export function previewTextKey(
  path: string,
  mtime?: number | null,
  size?: number | null,
): string {
  return `${path}|${mtime ?? ""}|${size ?? ""}`;
}

function cacheGet(key: string): TextPreview | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: TextPreview) {
  const bytes = value.text.length * 2;
  const prev = cache.get(key);
  if (prev !== undefined) {
    cacheBytes -= prev.text.length * 2;
    cache.delete(key);
  }
  if (bytes > MAX_BYTES) return;
  cache.set(key, value);
  cacheBytes += bytes;
  while (cacheBytes > MAX_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const old = cache.get(oldest);
    cache.delete(oldest);
    cacheBytes -= (old?.text.length ?? 0) * 2;
  }
}

export function readTextPreviewCached(
  path: string,
  mtime?: number | null,
  size?: number | null,
): Promise<TextPreview> {
  const key = previewTextKey(path, mtime, size);
  const hit = cacheGet(key);
  if (hit) return Promise.resolve(hit);
  const existing = pending.get(key);
  if (existing) return existing;
  const task = readTextFile(path)
    .then((r) => {
      cacheSet(key, r);
      return r;
    })
    .finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}
