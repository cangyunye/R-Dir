/**
 * Vite 插件：把 CHANGELOG.md 的最新 5 个版本段落作为虚拟模块 `virtual:recent-changelog`
 * 内置进前端包（不把完整历史打进包；更老版本运行时按需从 GitHub 拉取 CHANGELOG.md）。
 *
 * 开发模式监听 CHANGELOG.md 变化并失效虚拟模块；构建时若找不到任何 `## vX.Y.Z` 段落直接报错，
 * 避免范式破坏后应用里更新日志静默为空。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const VIRTUAL_ID = "virtual:recent-changelog";
const RESOLVED_ID = "\0" + VIRTUAL_ID;
const RECENT_COUNT = 5;

/** 从完整 markdown 中截取最新 count 个 `## vX.Y.Z` 段落（保留原始 markdown） */
export function extractRecentChangelog(markdown, count = RECENT_COUNT) {
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+v?\d+\.\d+\.\d+/.test(lines[i])) starts.push(i);
  }
  if (starts.length === 0) return "";
  const taken = starts.slice(0, count);
  return (
    taken
      .map((start, idx) => {
        // 到下一个版本标题为止（最后一个取到的段落只到下一个真实版本标题，避免把更老版本带进来）
        const end = starts[idx + 1] ?? lines.length;
        return lines.slice(start, end).join("\n").trim();
      })
      .join("\n\n") + "\n"
  );
}

export function recentChangelogPlugin() {
  let changelogFile = "";
  return {
    name: "rdir-recent-changelog",
    configResolved(config) {
      changelogFile = path.resolve(config.root, "CHANGELOG.md");
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const md = readFileSync(changelogFile, "utf8");
      const recent = extractRecentChangelog(md, RECENT_COUNT);
      if (!recent.trim()) {
        throw new Error("[rdir-recent-changelog] CHANGELOG.md 中没有 `## vX.Y.Z` 版本段落");
      }
      this.addWatchFile(changelogFile);
      return `export default ${JSON.stringify(recent)};`;
    },
    handleHotUpdate(ctx) {
      if (!changelogFile || path.resolve(ctx.file) !== changelogFile) return;
      const mod = ctx.server.moduleGraph.getModuleById(RESOLVED_ID);
      if (mod) ctx.server.moduleGraph.invalidateModule(mod);
      ctx.server.ws.send({ type: "full-reload" });
      return [];
    },
  };
}
