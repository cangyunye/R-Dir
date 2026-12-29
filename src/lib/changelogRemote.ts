/**
 * v0.72 更新日志远程兜底：完整 CHANGELOG.md 下载 + 本地缓存。
 *
 * 只用仓库的原始 CHANGELOG.md（与 GitHub Release notes 同源、无 API 限流），
 * 不走 GitHub Releases API 分页。缓存优先：本地有原始文本就直接解析，没有才联网下载一次。
 */
import { parseChangelog, type ChangelogVersion } from "./changelog";
import { compareVersions, REPO_URL } from "./update";

export const CHANGELOG_RAW_URL = `https://raw.githubusercontent.com/cangyunye/R-Dir/main/CHANGELOG.md`;
export const CHANGELOG_PAGE_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;

const CACHE_KEY = "rfm.changelog-remote-v1";

export interface ChangelogCache {
  fetchedAt: number;
  raw: string;
}

/** 读取本地缓存的完整 CHANGELOG.md（损坏/缺失返回 null，不抛错） */
export function loadChangelogCache(): ChangelogCache | null {
  try {
    const stored = localStorage.getItem(CACHE_KEY);
    if (!stored) return null;
    const data = JSON.parse(stored) as Partial<ChangelogCache>;
    if (typeof data.raw !== "string" || !data.raw.trim()) return null;
    return {
      fetchedAt: typeof data.fetchedAt === "number" ? data.fetchedAt : 0,
      raw: data.raw,
    };
  } catch {
    return null;
  }
}

/** 写入本地缓存（容量不足等失败静默忽略，仅本次会话内存可用） */
export function saveChangelogCache(raw: string): void {
  try {
    const payload: ChangelogCache = { fetchedAt: Date.now(), raw };
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

/** 下载完整 CHANGELOG.md 并写缓存 */
export async function downloadChangelog(): Promise<string> {
  const res = await fetch(CHANGELOG_RAW_URL, {
    headers: { Accept: "text/plain" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!text.trim()) throw new Error("CHANGELOG.md 为空");
  saveChangelogCache(text);
  return text;
}

/** 缓存优先加载完整更新日志：本地有缓存直接用，没有才下载 */
export async function loadFullChangelog(): Promise<ChangelogVersion[]> {
  const cached = loadChangelogCache();
  const raw = cached?.raw ?? (await downloadChangelog());
  return parseChangelog(raw);
}

/**
 * 从完整版本列表筛选更老版本：排除内置已有、排除新于当前应用版本（main 上尚未发布的）、倒序。
 */
export function olderChangelogVersions(
  full: ChangelogVersion[],
  embeddedVersions: string[],
  currentVersion: string,
): ChangelogVersion[] {
  const embedded = new Set(embeddedVersions);
  const hasCurrent = /^\d+\.\d+\.\d+/.test(currentVersion);
  return full
    .filter((v) => {
      if (embedded.has(v.version)) return false;
      if (hasCurrent && compareVersions(v.version, currentVersion) > 0) return false;
      return true;
    })
    .sort((a, b) => compareVersions(b.version, a.version));
}
