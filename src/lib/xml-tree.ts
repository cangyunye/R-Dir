/**
 * R-Dir · XML 树形预览数据结构与展平（v0.57）。
 *
 * 后端 `xml_outline` 返回 wire 节点（tag/attrs/text/children/line）；本模块补
 * id/parent/depth/seg，负责搜索命中、祖先展开、26px 行扁平化、路径与高亮分段。
 * 解析在 Rust 侧完成（quick-xml 流式），这里不读文件、不做 DOMParser。
 */
import type { XmlAttr, XmlNodeWire } from '@/lib/types';

export const ROW_HEIGHT = 26;
export const INDENT = 14;
export const BASE_PAD = 8;
export const CHEVRON = 14;
export const CHEVRON_GAP = 4;
export const EXPAND_ALL_LIMIT = 2000;

/** 前端索引后的节点：后端只给 tag/attrs/text/children/line，其余字段由 indexTree 补。 */
export type XmlNode = Omit<XmlNodeWire, 'children'> & {
  id: number;
  children: XmlNode[];
  depth: number;
  /** 状态栏与「复制节点路径」使用的片段名，同名兄弟超过一个时带 [n] */
  seg: string;
  parent: XmlNode | null;
};

export type IndexedTree = { root: XmlNode; count: number; depth: number };

export type ElementRow = { kind: 'element'; rowId: string; node: XmlNode; open: boolean };
export type AttrRow = { kind: 'attr'; rowId: string; node: XmlNode; attr: XmlAttr; index: number };
export type TreeRow = ElementRow | AttrRow;

export type Match = { rowId: string; node: XmlNode };

export type TreeViewState = {
  expanded: ReadonlySet<number>;
  nodesOnly: boolean;
  query: string;
};

export const rowIdOf = (node: XmlNode) => `e${node.id}`;
export const attrRowIdOf = (node: XmlNode, index: number) => `e${node.id}a${index}`;

const XML_NS = 'http://www.w3.org/XML/1998/namespace';

/** 补齐 id / parent / depth / seg，并统计节点数与最大层级。 */
export function indexTree(root: XmlNodeWire): IndexedTree {
  let id = 0;
  let count = 0;
  let maxDepth = 0;
  const walk = (
    wire: XmlNodeWire,
    parent: XmlNode | null,
    depth: number,
    siblingIndex: number,
    siblingTotal: number,
  ): XmlNode => {
    const node = wire as unknown as XmlNode;
    node.id = ++id;
    node.parent = parent;
    node.depth = depth;
    node.seg = siblingTotal > 1 ? `${node.tag}[${siblingIndex}]` : node.tag;
    count += 1;
    maxDepth = Math.max(maxDepth, depth + 1);
    const totals = new Map<string, number>();
    node.children.forEach((child) => totals.set(child.tag, (totals.get(child.tag) ?? 0) + 1));
    const seen = new Map<string, number>();
    node.children = node.children.map((child) => {
      const next = (seen.get(child.tag) ?? 0) + 1;
      seen.set(child.tag, next);
      return walk(child, node, depth + 1, next, totals.get(child.tag) ?? 1);
    });
    return node;
  };
  const indexed = walk(root, null, 0, 1, 1);
  return { root: indexed, count, depth: maxDepth };
}

export function nodePath(node: XmlNode, sep = ' › '): string {
  const parts: string[] = [];
  let cursor: XmlNode | null = node;
  while (cursor) {
    parts.unshift(cursor.seg);
    cursor = cursor.parent;
  }
  return parts.join(sep);
}

export function nodeById(root: XmlNode, id: number): XmlNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = nodeById(child, id);
    if (found) return found;
  }
  return null;
}

/** xmlns:* 排在属性组末尾，视觉上降级。 */
export function orderedAttrs(node: XmlNode): { attr: XmlAttr; index: number }[] {
  const namespaced: { attr: XmlAttr; index: number }[] = [];
  const rest: { attr: XmlAttr; index: number }[] = [];
  node.attrs.forEach((attr, index) => {
    if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:') || attr.name === XML_NS) {
      namespaced.push({ attr, index });
    } else {
      rest.push({ attr, index });
    }
  });
  return [...rest, ...namespaced];
}

/** 搜索命中：只看节点开启时不返回属性行的命中，避免高亮落在隐藏行上。 */
export function searchHits(root: XmlNode, query: string, nodesOnly: boolean): Match[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Match[] = [];
  const seen = new Set<string>();
  const push = (rowId: string, node: XmlNode) => {
    if (seen.has(rowId)) return;
    seen.add(rowId);
    hits.push({ rowId, node });
  };
  const walk = (node: XmlNode) => {
    if (node.tag.toLowerCase().includes(q)) push(rowIdOf(node), node);
    if (!nodesOnly) {
      if (node.text && node.text.toLowerCase().includes(q)) push(rowIdOf(node), node);
      node.attrs.forEach((attr, index) => {
        if (`${attr.name}=${attr.value}`.toLowerCase().includes(q)) push(attrRowIdOf(node, index), node);
      });
    }
    node.children.forEach(walk);
  };
  walk(root);
  return hits;
}

/** 命中节点的祖先全部视作展开；属性命中还要展开所属元素本身。 */
export function expandedAncestors(hits: Match[]): Set<number> {
  const ids = new Set<number>();
  hits.forEach((hit) => {
    let cursor: XmlNode | null = /a\d+$/.test(hit.rowId) ? hit.node : hit.node.parent;
    while (cursor) {
      ids.add(cursor.id);
      cursor = cursor.parent;
    }
  });
  return ids;
}

export function flattenRows(root: XmlNode, state: TreeViewState, hits: Match[] = []): TreeRow[] {
  const forced = expandedAncestors(hits);
  const rows: TreeRow[] = [];
  const walk = (node: XmlNode) => {
    const open = state.expanded.has(node.id) || forced.has(node.id);
    rows.push({ kind: 'element', rowId: rowIdOf(node), node, open });
    if (!open) return;
    if (!state.nodesOnly) {
      orderedAttrs(node).forEach(({ attr, index }) => {
        rows.push({ kind: 'attr', rowId: attrRowIdOf(node, index), node, attr, index });
      });
    }
    node.children.forEach(walk);
  };
  walk(root);
  return rows;
}

/**
 * 默认展开：可展开节点（有子元素或属性）在「展开全部」上限内就全展开，
 * 带属性的叶子元素直接亮出属性行；超出的大文件退回 root + 一级。
 */
export function defaultExpanded(root: XmlNode, depth = 1): Set<number> {
  const all = allExpandableIds(root);
  if (all.length <= EXPAND_ALL_LIMIT) return new Set(all);
  const ids = new Set<number>();
  const walk = (node: XmlNode) => {
    if (node.depth <= depth) ids.add(node.id);
    node.children.forEach(walk);
  };
  walk(root);
  return ids;
}

export function allExpandableIds(root: XmlNode): number[] {
  const ids: number[] = [];
  const walk = (node: XmlNode) => {
    if (node.children.length || node.attrs.length) {
      ids.push(node.id);
      node.children.forEach(walk);
    }
  };
  walk(root);
  return ids;
}

/** 把文本按查询词切成「命中 / 非命中」片段，渲染 <mark> 用。 */
export function highlightRanges(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim();
  if (!q) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const at = lower.indexOf(needle, cursor);
    if (at < 0) {
      parts.push({ text: text.slice(cursor), hit: false });
      break;
    }
    if (at > cursor) parts.push({ text: text.slice(cursor, at), hit: false });
    parts.push({ text: text.slice(at, at + needle.length), hit: true });
    cursor = at + needle.length;
  }
  return parts;
}