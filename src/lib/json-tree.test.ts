import { describe, expect, it } from "vitest";

import {
  EXPAND_ALL_LIMIT,
  allExpandableIds,
  buildJsonTree,
  defaultExpandedJson,
  flattenJson,
  highlightRanges,
  jsonCopySubtree,
  jsonCopyValue,
  jsonPathKey,
  jsonValueText,
  parseJsonDocument,
  sanitizeJsonc,
  searchJson,
} from "./json-tree";
import { highlightJsonSource } from "./json-source";

describe("parseJsonDocument / sanitizeJsonc", () => {
  it("严格 JSON：pretty 两空格缩进，relaxed = false", () => {
    const result = parseJsonDocument('{"name":"r-dir","n":1}');
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ name: "r-dir", n: 1 });
    expect(result.pretty).toContain('\n  "name": "r-dir"');
    expect(result.relaxed).toBe(false);
  });

  it("JSONC：注释与尾逗号被等长空格替换，解析成功且位置不漂移", () => {
    const source = '{\n  // comment\n  "a": 1,\n  "b": [1, 2,],\n}';
    const cleaned = sanitizeJsonc(source);
    expect(cleaned.length).toBe(source.length);
    expect(cleaned).toContain('"a": 1');
    const result = parseJsonDocument(source, { jsonc: true });
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ a: 1, b: [1, 2] });
    expect(result.relaxed).toBe(true);
  });

  it("字符串里的 // 与尾逗号不清理", () => {
    const source = '{"url":"http://x","text":"a,]","list":[1,2]}';
    expect(sanitizeJsonc(source)).toBe(source);
    expect(parseJsonDocument(source, { jsonc: true }).ok).toBe(true);
  });

  it(".json 严格解析失败但宽松可解：relaxed = true（顶部提示用）", () => {
    const result = parseJsonDocument('{ // tsconfig\n "compilerOptions": {},\n}');
    expect(result.ok).toBe(true);
    expect(result.relaxed).toBe(true);
  });

  it("BOM 被剥离", () => {
    const result = parseJsonDocument('\uFEFF{"a":1}');
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ a: 1 });
  });

  it("语法错误：给出可读消息与行号", () => {
    const result = parseJsonDocument('{\n  "a": 1,\n  "b": }\n');
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain("Unexpected");
    // 不同 JS 引擎的错误消息格式不同：Chromium/WebKit 带 position/line，Node 24 只给上下文；
    // 有行号时必须在第 3 行，没有则保持 undefined（组件仍展示原始消息）。
    if (result.error?.line !== undefined) expect(result.error.line).toBe(3);
  });
});

describe("buildJsonTree / 展开与路径", () => {
  const tree = buildJsonTree({
    name: "r-dir",
    list: [1, 2],
    nested: { active: true, quota: null },
  });

  it("索引节点数、路径、类型与子项计数", () => {
    expect(tree.count).toBe(8);
    expect(tree.depth).toBe(3);
    expect(tree.truncated).toBe(false);
    expect(tree.root.path).toBe("$");
    expect(tree.root.children.map((node) => node.path)).toEqual(["$.name", "$.list", "$.nested"]);
    expect(tree.root.children[1].children.map((node) => node.path)).toEqual(["$.list[0]", "$.list[1]"]);
    expect(tree.root.children[2].children.map((node) => node.path)).toEqual([
      "$.nested.active",
      "$.nested.quota",
    ]);
    const quota = tree.root.children[2].children[1];
    expect(quota.type).toBe("null");
    expect(jsonValueText(quota)).toBe("null");
    expect(tree.root.children[1].children[0].isIndex).toBe(true);
  });

  it("路径片段：标识符用 .key，其余用 [\"key\"]", () => {
    expect(jsonPathKey("$", "name")).toBe("$.name");
    expect(jsonPathKey("$", "a-b")).toBe('$["a-b"]');
    expect(jsonPathKey("$", 'a"b')).toBe('$["a\\"b"]');
    expect(jsonPathKey("$", "中文")).toBe('$["中文"]');
  });

  it("默认展开：可展开节点在上限内就全展开（等同于点「展开全部」）", () => {
    const expanded = defaultExpandedJson(tree.root);
    const expandedPaths = [...expanded].map((id) => {
      const node = tree.root.id === id ? tree.root : tree.root.children.find((child) => child.id === id);
      return node?.path;
    });
    expect(expandedPaths).toContain("$");
    expect(expandedPaths).toContain("$.list");
    expect(expandedPaths).toContain("$.nested");
    expect(expanded.size).toBe(3);
    expect([...expanded].sort((a, b) => a - b)).toEqual(allExpandableIds(tree.root));
  });

  it("全展开不看深度与宽度：深层嵌套与 40 个以上子项的容器也默认打开", () => {
    const deep = buildJsonTree({
      a: { b: { c: { d: { e: 1 } } } },
      wide: Array.from({ length: 60 }, (_, index) => ({ id: index })),
    });
    const expanded = defaultExpandedJson(deep.root);
    expect(expanded.size).toBe(allExpandableIds(deep.root).length);
    // $.a.b.c.d：深度 4；$.wide：60 个子项——旧的分层策略下两者都收着
    expect(expanded.has(deep.root.children[0].children[0].children[0].children[0].id)).toBe(true);
    expect(expanded.has(deep.root.children[1].id)).toBe(true);
  });

  it("可展开节点超过「展开全部」上限：退回深度 ≤ 2 且子项 ≤ 40（原型口径）", () => {
    const big = buildJsonTree({
      deep: { mid: { leaf: { x: 1 } } },
      items: Array.from({ length: EXPAND_ALL_LIMIT }, () => ({ ok: true })),
    });
    expect(allExpandableIds(big.root).length).toBeGreaterThan(EXPAND_ALL_LIMIT);

    const expanded = defaultExpandedJson(big.root);
    const [deep, items] = big.root.children;
    // $.deep.mid：深度 2 → 展开；$.deep.mid.leaf：深度 3 → 收起；$.items：2,000 个子项 → 收起
    expect(expanded.has(deep.children[0].id)).toBe(true);
    expect(expanded.has(deep.children[0].children[0].id)).toBe(false);
    expect(expanded.has(items.id)).toBe(false);
  });

  it("节点上限：只索引到上限并置 truncated，childCount 仍是完整值", () => {
    const limited = buildJsonTree({ a: [1, 2, 3, 4, 5] }, 3);
    expect(limited.count).toBe(3);
    expect(limited.truncated).toBe(true);
    expect(limited.root.children[0].childCount).toBe(5);
    expect(limited.root.children[0].children).toHaveLength(1);
  });
});

describe("searchJson / 祖先链 / flattenJson", () => {
  const tree = buildJsonTree({
    server: { users: [{ name: "guest" }, { name: "deploy" }] },
    flag: true,
  });

  it("命中键与叶子值，visible 包含完整祖先链", () => {
    const byValue = searchJson(tree.root, "deploy");
    expect(byValue.hits).toHaveLength(1);
    expect(byValue.hits[0].path).toBe("$.server.users[1].name");
    expect(byValue.visible.size).toBe(5);

    const byKey = searchJson(tree.root, "FLAG");
    expect(byKey.hits).toHaveLength(1);
    expect(byKey.hits[0].path).toBe("$.flag");
    expect(byKey.visible.size).toBe(2);
  });

  it("数组下标不参与 key 匹配（数字值仍命中）", () => {
    const listTree = buildJsonTree({ list: [1, 2, 3] });
    const result = searchJson(listTree.root, "2");
    expect(result.hits.map((hit) => hit.path)).toEqual(["$.list[1]"]);
  });

  it("filter 模式只输出命中 + 祖先链，父节点呈展开态", () => {
    const result = searchJson(tree.root, "deploy");
    const rows = flattenJson(
      tree.root,
      { expanded: new Set(), query: "deploy", mode: "filter", current: result.hits[0] },
      result.visible,
    );
    expect(rows.map((row) => row.node.path)).toEqual([
      "$",
      "$.server",
      "$.server.users",
      "$.server.users[1]",
      "$.server.users[1].name",
    ]);
    expect(rows.every((row, index) => index === rows.length - 1 || row.open)).toBe(true);
  });

  it("highlight 模式保留完整展开树，并强制打开当前命中的祖先", () => {
    const result = searchJson(tree.root, "deploy");
    const rows = flattenJson(tree.root, {
      expanded: new Set(),
      query: "deploy",
      mode: "highlight",
      current: result.hits[0],
    });
    expect(rows.map((row) => row.node.path)).toEqual([
      "$",
      "$.server",
      "$.server.users",
      "$.server.users[0]",
      "$.server.users[1]",
      "$.server.users[1].name",
      "$.flag",
    ]);
  });

  it("无查询时按 expanded 展开", () => {
    const rows = flattenJson(tree.root, {
      expanded: new Set([tree.root.id, tree.root.children[0].id]),
      query: "",
      mode: "filter",
      current: null,
    });
    expect(rows.map((row) => row.node.path)).toEqual(["$", "$.server", "$.server.users", "$.flag"]);
    expect(rows[2].open).toBe(false);
  });
});

describe("展示与复制文本", () => {
  it("字符串展示带引号；复制值去引号；容器复制为格式化 JSON", () => {
    const tree = buildJsonTree({ s: "x", n: 3, b: false, nul: null, obj: { a: 1 } });
    const [s, n, b, nul, obj] = tree.root.children;
    expect(jsonValueText(s)).toBe('"x"');
    expect(jsonCopyValue(s)).toBe("x");
    expect(jsonCopyValue(n)).toBe("3");
    expect(jsonCopyValue(b)).toBe("false");
    expect(jsonCopyValue(nul)).toBe("null");
    expect(jsonCopyValue(obj)).toContain('"a": 1');
    expect(jsonCopySubtree(obj)).toBe('{\n  "a": 1\n}');
  });

  it("highlightRanges 命中分段；无查询返回整段", () => {
    expect(highlightRanges("aXbXc", "x")).toEqual([
      { text: "a", hit: false },
      { text: "X", hit: true },
      { text: "b", hit: false },
      { text: "X", hit: true },
      { text: "c", hit: false },
    ]);
    expect(highlightRanges("abc", "")).toEqual([{ text: "abc", hit: false }]);
  });
});

describe("highlightJsonSource", () => {
  it("键/字符串/数字/布尔/null 各自上色，普通标点原样", () => {
    const html = highlightJsonSource('{"a":1,"b":true,"c":null}');
    expect(html).toContain('<span class="jv-key">"a"</span>');
    expect(html).toContain('<span class="jv-number">1</span>');
    expect(html).toContain('<span class="jv-boolean">true</span>');
    expect(html).toContain('<span class="jv-null">null</span>');
  });

  it("HTML 转义：字符串里的标签不会变成 DOM", () => {
    const html = highlightJsonSource('{"x":"<script>alert(1)</script>"}');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("字符串里的数字不被拆成 number span", () => {
    const html = highlightJsonSource('{"x":"a1b"}');
    expect(html).toContain('<span class="jv-string">"a1b"</span>');
    expect(html).not.toContain('<span class="jv-number">');
  });
});
