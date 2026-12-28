/**
 * R-Dir · JSON 树形预览数据结构（v0.58）。
 *
 * 与 XML 预览（后端 xml_outline）不同，JSON 在前端解析：预览上限 2MB，JSON.parse
 * 后再索引成带 parent/depth/path 的节点树。这里只放纯函数：宽松 JSONC 清洗、
 * 解析错误定位、节点索引、默认展开、搜索命中/祖先链、可见行扁平化、路径与高亮分段。
 */

export type JsonValueType = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface JsonNode {
  id: number;
  /** 对象键（string）或数组下标（number）；根为 null */
  key: string | number | null;
  isIndex: boolean;
  type: JsonValueType;
  /** 原始值：容器节点保存解析后的引用，叶子保存标量 */
  value: unknown;
  depth: number;
  /** JSONPath，如 $.server.users[2].name */
  path: string;
  parent: JsonNode | null;
  children: JsonNode[];
  /** 容器完整子项数；节点上限截断时可能大于 children.length */
  childCount: number;
}

export interface IndexedJsonTree {
  root: JsonNode;
  count: number;
  /** 层级数（根 = 1） */
  depth: number;
  /** 节点数超过上限 / 深度超过保护值，只索引了前一部分 */
  truncated: boolean;
}

export interface JsonParseError {
  message: string;
  line?: number;
  column?: number;
}

export interface JsonParseResult {
  ok: boolean;
  value?: unknown;
  /** 解析成功 = 格式化后的 JSON；失败 = 原文 */
  pretty: string;
  error?: JsonParseError;
  /** 严格 JSON 失败后经 JSONC 清洗才解析成功（仅 .json 会提示） */
  relaxed: boolean;
}

export type JsonRow = { node: JsonNode; open: boolean };
export type JsonSearch = { hits: JsonNode[]; visible: Set<number> };

export const ROW_HEIGHT = 26;
/** 每层缩进（与原型 --depth*16px 对齐） */
export const INDENT = 16;
export const BASE_PAD = 10;
export const CHEVRON = 16;
export const CHEVRON_GAP = 4;
/** 全展开超出上限时退回的分层策略（原型口径）：深度 ≤ 2 且子项 ≤ 40 的容器默认展开 */
export const AUTO_EXPAND_DEPTH = 2;
export const AUTO_EXPAND_MAX = 40;
/** 前端索引节点上限：超过后只展示前一部分并提示「已截断」 */
export const MAX_JSON_NODES = 50_000;
/** 递归保护：极端深层嵌套不把栈打爆 */
export const MAX_JSON_DEPTH = 512;
/** 展开全部的节点上限，防止 5 万节点一次性进 DOM（虚拟滚动仍会吃掉搜索成本） */
export const EXPAND_ALL_LIMIT = 2_000;
/** 原文态高亮渲染上限；超出只渲染前 256KB（与 TextView 同口径） */
export const MAX_SOURCE_CHARS = 256 * 1024;

function typeOf(value: unknown): JsonValueType {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const kind = typeof value;
  if (kind === 'object') return 'object';
  if (kind === 'string' || kind === 'number' || kind === 'boolean') return kind;
  return 'null';
}

/** 对象键 → JSONPath 片段；标识符走 .key，其余走 ["key"] */
export function jsonPathKey(base: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? base + '.' + key : base + '[' + JSON.stringify(key) + ']';
}

/**
 * 解析 → 索引节点树。节点数或深度超限时置 truncated（不抛错），
 * 组件仍展示已索引到的部分。
 */
export function buildJsonTree(value: unknown, maxNodes = MAX_JSON_NODES): IndexedJsonTree {
  const cap = Math.max(1, maxNodes);
  let nextId = 0;
  let count = 0;
  let maxDepth = 0;
  let truncated = false;

  const build = (
    key: string | number | null,
    isIndex: boolean,
    current: unknown,
    parent: JsonNode | null,
    path: string,
    depth: number,
  ): JsonNode | null => {
    if (count >= cap || depth > MAX_JSON_DEPTH) {
      truncated = true;
      return null;
    }
    const type = typeOf(current);
    const node: JsonNode = {
      id: ++nextId,
      key,
      isIndex,
      type,
      value: current,
      depth,
      path,
      parent,
      children: [],
      childCount: 0,
    };
    count += 1;
    maxDepth = Math.max(maxDepth, depth + 1);

    if (type === 'object' || type === 'array') {
      if (type === 'array') {
        const list = current as unknown[];
        node.childCount = list.length;
        for (let index = 0; index < list.length; index += 1) {
          if (count >= cap) {
            truncated = true;
            break;
          }
          const child = build(index, true, list[index], node, path + '[' + index + ']', depth + 1);
          if (child) node.children.push(child);
        }
      } else {
        const record = current as Record<string, unknown>;
        const keys = Object.keys(record);
        node.childCount = keys.length;
        for (const name of keys) {
          if (count >= cap) {
            truncated = true;
            break;
          }
          const child = build(name, false, record[name], node, jsonPathKey(path, name), depth + 1);
          if (child) node.children.push(child);
        }
      }
    }

    return node;
  };

  const root = build(null, false, value, null, '$', 0) as JsonNode;
  return { root, count, depth: maxDepth, truncated };
}

export function nodeById(root: JsonNode, id: number): JsonNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = nodeById(child, id);
    if (found) return found;
  }
  return null;
}

/** 祖先 id 集合（不含自身）；过滤模式用来强制展开命中链路 */
export function ancestorIds(node: JsonNode): Set<number> {
  const ids = new Set<number>();
  let cursor = node.parent;
  while (cursor) {
    ids.add(cursor.id);
    cursor = cursor.parent;
  }
  return ids;
}

/** 叶子展示文本：字符串带引号（与原文一致），容器为空串 */
export function jsonValueText(node: JsonNode): string {
  switch (node.type) {
    case 'string':
      return JSON.stringify(node.value);
    case 'number':
      return String(node.value);
    case 'boolean':
      return node.value ? 'true' : 'false';
    case 'null':
      return 'null';
    default:
      return '';
  }
}

/** 复制「值」：字符串给原文，容器给格式化 JSON */
export function jsonCopyValue(node: JsonNode): string {
  if (node.type === 'string') return String(node.value);
  if (node.type === 'object' || node.type === 'array') return JSON.stringify(node.value, null, 2) ?? '';
  return jsonValueText(node);
}

/** 复制「子树」：任意节点都序列化为格式化 JSON */
export function jsonCopySubtree(node: JsonNode): string {
  return JSON.stringify(node.value, null, 2) ?? 'null';
}

/**
 * 默认展开：可展开节点总数在「展开全部」上限内就全展开（配置文件一眼看全，
 * 与点「展开全部」同一结果）；超出的大文件全展开是一面墙，退回
 * 「深度 ≤ 2 且子项 ≤ 40」保住结构概览。
 */
export function defaultExpandedJson(
  root: JsonNode,
  depth = AUTO_EXPAND_DEPTH,
  maxChildren = AUTO_EXPAND_MAX,
): Set<number> {
  const all = allExpandableIds(root);
  if (all.length <= EXPAND_ALL_LIMIT) return new Set(all);
  const ids = new Set<number>();
  const walk = (node: JsonNode) => {
    if (node.childCount > 0 && node.depth <= depth && node.childCount <= maxChildren) ids.add(node.id);
    node.children.forEach(walk);
  };
  walk(root);
  return ids;
}

export function allExpandableIds(root: JsonNode): number[] {
  const ids: number[] = [];
  const walk = (node: JsonNode) => {
    if (node.childCount > 0) {
      ids.push(node.id);
      node.children.forEach(walk);
    }
  };
  walk(root);
  return ids;
}

/** 搜索键与叶子值（不区分大小写子串；命中一次即止，与原型一致） */
export function searchJson(root: JsonNode, query: string): JsonSearch {
  const hits: JsonNode[] = [];
  const visible = new Set<number>();
  const needle = query.trim().toLowerCase();
  if (!needle) return { hits, visible };

  const walk = (node: JsonNode) => {
    let hit = false;
    // 数组下标不算语义 key：搜 "2" 不应命中每一层的 [2]（数字值仍可命中）
    if (node.key !== null && !node.isIndex && String(node.key).toLowerCase().includes(needle)) hit = true;
    if (!hit && node.type !== 'object' && node.type !== 'array') {
      if (jsonValueText(node).toLowerCase().includes(needle)) hit = true;
    }
    if (hit) {
      hits.push(node);
      let cursor: JsonNode | null = node;
      while (cursor) {
        visible.add(cursor.id);
        cursor = cursor.parent;
      }
    }
    node.children.forEach(walk);
  };
  walk(root);
  return { hits, visible };
}

/**
 * 可见行扁平化：
 * - filter：只走命中 + 祖先链（原型行为），祖先强制展开；命中容器若有可见子项则显示为展开态
 * - highlight：正常展开树，只把当前命中的祖先强制打开
 */
export function flattenJson(
  root: JsonNode,
  options: {
    expanded: ReadonlySet<number>;
    query: string;
    mode: 'filter' | 'highlight';
    current?: JsonNode | null;
  },
  visible: Set<number> = new Set<number>(),
): JsonRow[] {
  const rows: JsonRow[] = [];
  const filtering = !!options.query.trim() && options.mode === 'filter';

  if (filtering) {
    const walk = (node: JsonNode) => {
      if (!visible.has(node.id)) return;
      const open = node.children.some((child) => visible.has(child.id));
      rows.push({ node, open });
      node.children.forEach(walk);
    };
    walk(root);
    return rows;
  }

  const forced = options.current ? ancestorIds(options.current) : new Set<number>();
  const walk = (node: JsonNode) => {
    const open = options.expanded.has(node.id) || forced.has(node.id);
    rows.push({ node, open });
    if (open) node.children.forEach(walk);
  };
  walk(root);
  return rows;
}

/** 把文本按查询词切成「命中 / 非命中」片段，渲染 <mark> 用。 */
export function highlightRanges(text: string, query: string): { text: string; hit: boolean }[] {
  const needle = query.trim();
  if (!needle) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const target = needle.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const at = lower.indexOf(target, cursor);
    if (at < 0) {
      parts.push({ text: text.slice(cursor), hit: false });
      break;
    }
    if (at > cursor) parts.push({ text: text.slice(cursor, at), hit: false });
    parts.push({ text: text.slice(at, at + target.length), hit: true });
    cursor = at + target.length;
  }
  return parts;
}

function lineColumnAt(text: string, position: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  const stop = Math.max(0, Math.min(text.length, position));
  for (let index = 0; index < stop; index += 1) {
    if (text[index] === '\n') {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { line, column: stop - lineStart + 1 };
}

function describeJsonError(error: unknown, text: string): JsonParseError {
  const raw = error instanceof Error ? error.message : String(error);
  const message = raw
    .replace(/\s*\(line\s+\d+\s+column\s+\d+\)\s*$/i, '')
    .replace(/\s*in JSON at position \d+\s*$/i, '')
    .replace(/\s*at position \d+\s*$/i, '')
    .trim();
  const lineColumn = /line\s+(\d+)\s+column\s+(\d+)/i.exec(raw);
  if (lineColumn) {
    return { message, line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
  }
  const position = /position\s+(\d+)/i.exec(raw);
  if (position) {
    const at = lineColumnAt(text, Number(position[1]));
    return { message, line: at.line, column: at.column };
  }
  return { message };
}

/**
 * JSONC 宽松清洗：字符串感知地抹掉 // 与 /* *\/ 注释、尾逗号。
 * 所有替换等长（注释字符换空格、保留换行），错误位置仍可直接映射原文。
 */
export function sanitizeJsonc(source: string): string {
  let out = '';
  let last = 0;
  let index = 0;
  let inString = false;
  let escape = false;

  while (index < source.length) {
    const ch = source[index];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      index += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      index += 1;
      continue;
    }
    if (ch === '/' && source[index + 1] === '/') {
      out += source.slice(last, index);
      let end = index + 2;
      while (end < source.length && source[end] !== '\n' && source[end] !== '\r') end += 1;
      out += ' '.repeat(end - index);
      index = end;
      last = end;
      continue;
    }
    if (ch === '/' && source[index + 1] === '*') {
      out += source.slice(last, index);
      let end = index + 2;
      while (end < source.length && !(source[end] === '*' && source[end + 1] === '/')) end += 1;
      const stop = Math.min(source.length, end + 2);
      out += source.slice(index, stop).replace(/[^\r\n]/g, ' ');
      index = stop;
      last = stop;
      continue;
    }
    index += 1;
  }
  out += source.slice(last);

  // 第二遍：尾逗号（字符串外）换成等长空格
  let result = '';
  let segment = 0;
  inString = false;
  escape = false;
  for (let cursor = 0; cursor < out.length; cursor += 1) {
    const ch = out[cursor];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch !== ',') continue;
    let next = cursor + 1;
    while (next < out.length) {
      const ahead = out[next];
      if (ahead !== ' ' && ahead !== '\t' && ahead !== '\r' && ahead !== '\n') break;
      next += 1;
    }
    if (next < out.length && (out[next] === '}' || out[next] === ']')) {
      result += out.slice(segment, cursor) + ' ';
      segment = cursor + 1;
    }
  }
  result += out.slice(segment);
  return result;
}

/**
 * 解析 JSON：先严格解析；失败后仅在内容确实被 JSONC 清洗改变时再宽松尝试一次。
 * .jsonc 直接走宽松解析（不额外提示），.json 宽松成功则 relaxed = true（顶部提示）。
 */
export function parseJsonDocument(source: string, options: { jsonc?: boolean } = {}): JsonParseResult {
  const clean = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  let sanitized: string | null = null;
  const getSanitized = () => (sanitized ??= sanitizeJsonc(clean));

  let lastError: JsonParseError | undefined;
  const attempt = (text: string, relaxed: boolean): JsonParseResult | null => {
    try {
      const value = JSON.parse(text) as unknown;
      return {
        ok: true,
        value,
        pretty: JSON.stringify(value, null, 2) ?? 'null',
        relaxed,
      };
    } catch (error) {
      lastError = describeJsonError(error, clean);
      return null;
    }
  };

  if (options.jsonc) {
    const text = getSanitized();
    const result = attempt(text, text !== clean);
    if (result) return result;
  } else {
    // 合法 JSON 直接命中严格解析；只有严格解析失败时才做逐字符的 JSONC 清洗
    const result = attempt(clean, false);
    if (result) return result;
    const text = getSanitized();
    if (text !== clean) {
      const relaxed = attempt(text, true);
      if (relaxed) return relaxed;
    }
  }
  return { ok: false, pretty: clean, error: lastError, relaxed: false };
}
