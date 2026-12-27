import { describe, expect, it } from "vitest";

import {
  EXPAND_ALL_LIMIT,
  allExpandableIds,
  defaultExpanded,
  flattenRows,
  indexTree,
} from "./xml-tree";
import type { XmlNodeWire } from "./types";

function element(
  tag: string,
  attrs: Record<string, string> = {},
  children: XmlNodeWire[] = [],
): XmlNodeWire {
  return {
    tag,
    attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    text: "",
    line: 1,
    children,
  };
}

describe("xml-tree 默认展开", () => {
  it("可展开节点在上限内就全展开：深层元素与带属性叶子的属性行都在", () => {
    const { root } = indexTree(
      element("manifest", { package: "com.example" }, [
        element("application", { "android:name": ".App" }, [
          element("activity", { "android:name": ".MainActivity" }, [
            element("intent-filter", {}, [element("action", { "android:name": "android.intent.action.MAIN" })]),
          ]),
        ]),
      ]),
    );

    const expanded = defaultExpanded(root);
    expect([...expanded].sort((a, b) => a - b)).toEqual(allExpandableIds(root));

    // 旧的 root + 一级策略下 activity 收着（属性行不出），现在整棵树的属性行都直接可见
    const rows = flattenRows(root, { expanded, nodesOnly: false, query: "" });
    expect(rows.map((row) => row.rowId)).toEqual([
      "e1",
      "e1a0",
      "e2",
      "e2a0",
      "e3",
      "e3a0",
      "e4",
      "e5",
      "e5a0",
    ]);
  });

  it("可展开节点超过「展开全部」上限：退回 root + 一级", () => {
    const items = Array.from({ length: EXPAND_ALL_LIMIT + 1 }, (_, index) =>
      element("item", { id: String(index) }),
    );
    // 第一个 item 再挂一个带属性的子元素：二级以下必须收着
    items[0] = element("item", { id: "0" }, [element("detail", { kind: "x" })]);
    const { root } = indexTree(element("root", {}, items));
    expect(allExpandableIds(root).length).toBeGreaterThan(EXPAND_ALL_LIMIT);

    const expanded = defaultExpanded(root);
    expect(expanded.has(root.children[0].id)).toBe(true);
    expect(expanded.has(root.children[0].children[0].id)).toBe(false);
    expect(expanded.size).toBe(2 + EXPAND_ALL_LIMIT);
  });
});
