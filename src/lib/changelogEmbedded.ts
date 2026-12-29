/** v0.72 更新日志：构建期内置的最近 5 个版本（由 Vite 插件截取 CHANGELOG.md 段落） */
import recentRaw from "virtual:recent-changelog";
import { parseChangelog, type ChangelogVersion } from "./changelog";

/** 随应用内置的版本数量（与 Vite 插件 RECENT_COUNT 一致） */
export const EMBEDDED_CHANGELOG_COUNT = 5;

let cached: ChangelogVersion[] | null = null;

/** 解析构建期内置的最近 5 个版本（结果模块级缓存） */
export function getEmbeddedChangelog(): ChangelogVersion[] {
  if (cached === null) cached = parseChangelog(recentRaw);
  return cached;
}
