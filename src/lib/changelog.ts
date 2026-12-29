/**
 * CHANGELOG.md 解析器（v0.72）。
 *
 * 唯一事实来源是仓库根目录 CHANGELOG.md（release.yml 也从同一段落生成 GitHub Release notes）。
 * - 新范式：`### 新增 / 优化 / 修复 / 开发` 分组；`### 开发` 只进 GitHub Release，应用内不展示；
 * - 旧格式兼容：按 `- **分类：标题**——说明` 的粗体前缀 + 关键词推断分组，嵌套子项并入上一条；
 * - 解析结果只保留用户可感知条目（kind !== "dev"），按版本号倒序。
 */
import { compareVersions } from "./update";

export type ChangelogKind = "added" | "improved" | "fixed" | "other" | "dev";

export interface ChangelogItem {
  title: string;
  body: string;
  kind: ChangelogKind;
}

export interface ChangelogSection {
  kind: Exclude<ChangelogKind, "dev">;
  items: ChangelogItem[];
}

export interface ChangelogVersion {
  version: string;
  date: string | null;
  summary: string | null;
  sections: ChangelogSection[];
}

const VISIBLE_KINDS: Exclude<ChangelogKind, "dev">[] = ["added", "improved", "fixed", "other"];

const VERSION_HEADING_RE =
  /^##\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*(?:\((\d{4}-\d{2}-\d{2})\))?\s*$/;

/** 分组标题 / 粗体前缀 → 分类（顺序：修复 > 优化 > 新增 > 开发 > 其他） */
export function kindFromLabel(label: string): ChangelogKind {
  const s = label.trim().toLowerCase();
  if (!s) return "other";
  if (/修复|修正|热门修复|bug|hotfix|\bfix\b/.test(s)) return "fixed";
  if (/性能|优化|改进|提升|体验|流畅|perf|optim|improve/.test(s)) return "improved";
  if (/新功能|新特性|新增|新类型|feature|added|\bnew\b/.test(s)) return "added";
  if (/测试|版本|验证|构建|开发|诊断|语言包|依赖|文档|重构|内部|工程|chore|dev|test/.test(s)) {
    return "dev";
  }
  return "other";
}

/**
 * 旧格式粗体标题前缀：`修复：xxx` / `修复（Windows）：xxx` / `性能：xxx` 等。
 * 只有前缀本身能识别成分类时才拆分，避免把普通标题里的冒号当分类。
 */
function splitCategoryPrefix(text: string): { kind: ChangelogKind; rest: string } | null {
  const m = text.match(/^([^：:]{1,16})[：:]\s*(.+)$/);
  if (!m) return null;
  const label = m[1].trim();
  const kind = kindFromLabel(label);
  // 标签本身不像分类关键词（如「全盘索引：…」）→ 不拆
  if (kind === "other" && !/^(其他|其它|杂项|并入|移除|调整|改进项|顺手小项)/.test(label)) return null;
  return { kind, rest: m[2].trim() };
}

function stripMarkdown(text: string): string {
  return text.replace(/\*\*/g, "").replace(/`/g, "").trim();
}

interface DraftItem extends ChangelogItem {
  kind: ChangelogKind;
}

/** 解析版本正文的行（不含 `## ` 标题行） */
function parseBody(lines: string[]): {
  summary: string | null;
  sections: ChangelogSection[];
} {
  const summaryParts: string[] = [];
  const items: DraftItem[] = [];
  let useHeadings = false;
  let headingKind: ChangelogKind = "other";
  let allowContinuation = false;
  let contentStarted = false;
  const prevItem = (): DraftItem | undefined =>
    allowContinuation ? items[items.length - 1] : undefined;

  const pushItem = (kind: ChangelogKind, text: string) => {
    const raw = text.trim();
    if (!raw) return;
    let title = "";
    let body = "";
    let itemKind: ChangelogKind = kind;

    // `**粗体标题**` 形式的旧格式：标题 + 说明分离（必须在 stripMarkdown 之前匹配）
    const bold = raw.match(/^\*\*([^*]+)\*\*\s*(?:[：:。—-]+\s*)?([\s\S]*)$/);
    if (bold) {
      let rawTitle = stripMarkdown(bold[1]);
      body = stripMarkdown(bold[2]);
      const prefixed = splitCategoryPrefix(rawTitle);
      if (prefixed) {
        if (itemKind === "other") itemKind = prefixed.kind;
        rawTitle = prefixed.rest;
      } else if (itemKind === "other") {
        itemKind = kindFromLabel(rawTitle);
      }
      title = rawTitle;
    } else {
      const clean = stripMarkdown(raw);
      const prefixed = splitCategoryPrefix(clean);
      if (prefixed) {
        if (itemKind === "other") itemKind = prefixed.kind;
        title = prefixed.rest;
      } else {
        if (itemKind === "other") itemKind = kindFromLabel(clean);
        title = clean;
      }
    }

    const item: DraftItem = { title, body, kind: itemKind };
    items.push(item);
    allowContinuation = true;
    contentStarted = true;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!contentStarted && /^>\s?/.test(trimmed)) {
      summaryParts.push(trimmed.replace(/^>\s?/, "").trim());
      continue;
    }

    const heading = trimmed.match(/^###\s+(.+?)\s*$/);
    if (heading) {
      useHeadings = true;
      headingKind = kindFromLabel(heading[1]);
      allowContinuation = false;
      continue;
    }

    // 顶层列表项（≥2 空格缩进且有上一条 → 并入上一条）
    const bullet = line.match(/^(\s*)[-*]\s+(.*)$/);
    if (bullet) {
      const indent = bullet[1].length;
      const text = bullet[2];
      const prev = prevItem();
      if (indent >= 2 && prev) {
        const extra = stripMarkdown(text);
        if (extra) prev.body = prev.body ? `${prev.body} ${extra}` : extra;
        continue;
      }
      pushItem(useHeadings ? headingKind : "other", text);
      continue;
    }

    // 非列表续行：并入上一条正文（历史段落偶有多行说明）
    const prev = prevItem();
    if (prev) {
      const extra = stripMarkdown(trimmed);
      if (extra) prev.body = prev.body ? `${prev.body} ${extra}` : extra;
    }
  }

  // 过滤开发项并按固定顺序分组
  const visible = items.filter((it) => it.kind !== "dev");
  const sections: ChangelogSection[] = [];
  for (const kind of VISIBLE_KINDS) {
    const grouped = visible.filter((it) => it.kind === kind);
    if (grouped.length > 0) {
      sections.push({
        kind,
        items: grouped.map(({ title, body, kind: k }) => ({ title, body, kind: k })),
      });
    }
  }

  const summary = summaryParts.length > 0 ? summaryParts.join(" ").trim() : null;
  return { summary, sections };
}

/** 解析完整 CHANGELOG.md → 版本列表（倒序） */
export function parseChangelog(markdown: string): ChangelogVersion[] {
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const versions: ChangelogVersion[] = [];
  let current: { version: string; date: string | null; body: string[] } | null = null;

  const flush = () => {
    if (!current) return;
    const { summary, sections } = parseBody(current.body);
    versions.push({
      version: current.version,
      date: current.date,
      summary,
      sections,
    });
  };

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      const m = line.match(VERSION_HEADING_RE);
      flush();
      current = null;
      if (m) current = { version: m[1], date: m[2] ?? null, body: [] };
      continue;
    }
    if (current) current.body.push(line);
  }
  flush();

  // 版本倒序（同版本保持出现顺序）；非法版本号不可能进来
  return versions
    .map((v, i) => ({ v, i }))
    .sort((a, b) => compareVersions(b.v.version, a.v.version) || a.i - b.i)
    .map(({ v }) => v);
}

/** 解析单段 `## ` 截取内容（虚拟模块只内置最近 5 段） */
export function parseRecentChangelog(markdown: string): ChangelogVersion[] {
  return parseChangelog(markdown);
}
