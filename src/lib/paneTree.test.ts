import { describe, it, expect } from "vitest";
import {
  collectPaneIds,
  firstPaneId,
  replacePane,
  setSplitRatio,
  removePane,
  countPanes,
  isSinglePane,
  makeSplit,
  resetRatios,
  swapPanes,
  movePaneToEdge,
} from "./paneTree";
import type { PaneNode } from "./types";

// 构造测试树：split(1, row) -> pane(1) | split(2, col) -> pane(2) | pane(3)
function makeTree(): PaneNode {
  return {
    type: "split",
    id: 1,
    dir: "row",
    ratio: 0.5,
    a: { type: "pane", paneId: 1 },
    b: {
      type: "split",
      id: 2,
      dir: "col",
      ratio: 0.5,
      a: { type: "pane", paneId: 2 },
      b: { type: "pane", paneId: 3 },
    },
  };
}

describe("collectPaneIds", () => {
  it("收集所有 pane id", () => {
    expect(collectPaneIds(makeTree())).toEqual([1, 2, 3]);
  });
  it("单 pane 返回自身", () => {
    expect(collectPaneIds({ type: "pane", paneId: 5 })).toEqual([5]);
  });
});

describe("firstPaneId", () => {
  it("返回最左 pane", () => {
    expect(firstPaneId(makeTree())).toBe(1);
  });
});

describe("countPanes", () => {
  it("树有 3 个 pane", () => {
    expect(countPanes(makeTree())).toBe(3);
  });
  it("单 pane 返回 1", () => {
    expect(countPanes({ type: "pane", paneId: 1 })).toBe(1);
  });
});

describe("isSinglePane", () => {
  it("单 pane 为 true", () => {
    expect(isSinglePane({ type: "pane", paneId: 1 })).toBe(true);
  });
  it("split 为 false", () => {
    expect(isSinglePane(makeTree())).toBe(false);
  });
});

describe("replacePane", () => {
  it("替换指定 pane 为新 split", () => {
    const tree = makeTree();
    const newSplit = makeSplit(3, "row", { type: "pane", paneId: 4 }, { type: "pane", paneId: 5 });
    const result = replacePane(tree, 2, newSplit);
    expect(collectPaneIds(result)).toEqual([1, 4, 5, 3]);
  });
  it("替换不存在的 pane id 不报错", () => {
    const tree = makeTree();
    const result = replacePane(tree, 99, { type: "pane", paneId: 10 });
    expect(collectPaneIds(result)).toEqual([1, 2, 3]);
  });
});

describe("setSplitRatio", () => {
  it("设置 split 比例", () => {
    const tree = makeTree();
    const result = setSplitRatio(tree, 1, 0.3);
    expect(result.type === "split" ? result.ratio : 0).toBe(0.3);
  });
  it("比例被 clamp 到 [0.1, 0.9]", () => {
    const tree = makeTree();
    const low = setSplitRatio(tree, 1, 0.01);
    const high = setSplitRatio(tree, 1, 0.99);
    expect(low.type === "split" ? low.ratio : 0).toBe(0.1);
    expect(high.type === "split" ? high.ratio : 0).toBe(0.9);
  });
});

describe("removePane", () => {
  it("移除叶子 pane，兄弟提升", () => {
    const tree = makeTree();
    const result = removePane(tree, 3);
    expect(result).not.toBeNull();
    expect(collectPaneIds(result!)).toEqual([1, 2]);
  });
  it("移除 split 分支里的一个 pane", () => {
    const tree = makeTree();
    const result = removePane(tree, 2);
    expect(collectPaneIds(result!)).toEqual([1, 3]);
  });
  it("移除根 pane 返回 null", () => {
    expect(removePane({ type: "pane", paneId: 1 }, 1)).toBeNull();
  });
});

describe("resetRatios", () => {
  it("所有 split 比例重置为 0.5", () => {
    const tree = setSplitRatio(makeTree(), 1, 0.3);
    const result = resetRatios(tree);
    function check(node: PaneNode): boolean {
      if (node.type === "pane") return true;
      return node.ratio === 0.5 && check(node.a) && check(node.b);
    }
    expect(check(result)).toBe(true);
  });
});

describe("swapPanes", () => {
  it("互换两个叶子的位置", () => {
    const result = swapPanes(makeTree(), 1, 3);
    expect(collectPaneIds(result)).toEqual([3, 2, 1]);
  });
  it("互换嵌套分支中的叶子", () => {
    const result = swapPanes(makeTree(), 2, 3);
    expect(collectPaneIds(result)).toEqual([1, 3, 2]);
  });
  it("每个 paneId 仍只出现一次（不会两处同换成一个 pane）", () => {
    const result = swapPanes(makeTree(), 1, 2);
    const ids = collectPaneIds(result);
    expect(ids).toEqual([2, 1, 3]);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("自身交换返回等价树", () => {
    const tree = makeTree();
    expect(swapPanes(tree, 1, 1)).toEqual(tree);
  });
  it("树中不存在的 id 不改动", () => {
    const tree = makeTree();
    expect(swapPanes(tree, 1, 99)).toEqual(tree);
  });
});

describe("movePaneToEdge", () => {
  // makeTree: split1(row) -> pane1 | split2(col) -> pane2 / pane3
  const shape = (n: PaneNode): unknown =>
    n.type === "pane" ? n.paneId : { [n.dir]: [shape(n.a), shape(n.b)] };
  const row2: PaneNode = makeSplit(1, "row", { type: "pane", paneId: 1 }, { type: "pane", paneId: 2 });
  const col2: PaneNode = makeSplit(1, "col", { type: "pane", paneId: 1 }, { type: "pane", paneId: 2 });

  it("停靠到目标窗格左边：摘除源窗格后在目标位置插入 row 分屏（源作 a）", () => {
    const result = movePaneToEdge(makeTree(), 3, 1, "left", 9);
    expect(shape(result)).toEqual({ row: [{ row: [3, 1] }, 2] });
    expect(collectPaneIds(result)).toEqual([3, 1, 2]);
  });

  it("停靠到目标窗格右边：源作 b，新 split ratio=0.5 且用传入的 id", () => {
    const result = movePaneToEdge(makeTree(), 1, 2, "right", 9);
    expect(shape(result)).toEqual({ col: [{ row: [2, 1] }, 3] });
    expect(result.type === "split" && result.a.type === "split" ? result.a.id : 0).toBe(9);
    expect(result.type === "split" && result.a.type === "split" ? result.a.ratio : 0).toBe(0.5);
  });

  it("停靠到目标窗格上边：竖直 col 分屏，源作 a", () => {
    const result = movePaneToEdge(makeTree(), 3, 2, "top", 9);
    expect(shape(result)).toEqual({ row: [1, { col: [3, 2] }] });
    expect(result.type === "split" && result.b.type === "split" ? result.b.id : 0).toBe(9);
    expect(result.type === "split" && result.b.type === "split" ? result.b.ratio : 0).toBe(0.5);
  });

  it("停靠到目标窗格下边：竖直 col 分屏，源作 b", () => {
    const result = movePaneToEdge(makeTree(), 1, 2, "bottom", 9);
    expect(shape(result)).toEqual({ col: [{ col: [2, 1] }, 3] });
  });

  it("保留其余既有 split 的比例", () => {
    const tree = setSplitRatio(makeTree(), 1, 0.3);
    const result = movePaneToEdge(tree, 2, 1, "left", 9);
    expect(result.type === "split" ? result.ratio : 0).toBe(0.3);
  });

  it("源窗格已经紧贴目标该边（原位）时原样返回，不重置比例", () => {
    const row = setSplitRatio(row2, 1, 0.3);
    expect(movePaneToEdge(row, 1, 2, "left", 9)).toBe(row);
    expect(movePaneToEdge(row, 2, 1, "right", 9)).toBe(row);
    expect(movePaneToEdge(col2, 1, 2, "top", 9)).toBe(col2);
    expect(movePaneToEdge(col2, 2, 1, "bottom", 9)).toBe(col2);
    // 嵌套树里的兄弟原位：2 在 3 上方（split2 a/b）
    const tree = makeTree();
    expect(movePaneToEdge(tree, 2, 3, "top", 9)).toBe(tree);
    expect(movePaneToEdge(tree, 3, 2, "bottom", 9)).toBe(tree);
  });

  it("拖回自身 / 不存在的 id 原样返回", () => {
    const tree = makeTree();
    expect(movePaneToEdge(tree, 1, 1, "left", 9)).toBe(tree);
    expect(movePaneToEdge(tree, 1, 99, "left", 9)).toBe(tree);
    expect(movePaneToEdge(tree, 99, 1, "left", 9)).toBe(tree);
  });

  it("两个窗格时拖到对侧边等于左右换位", () => {
    const result = movePaneToEdge(row2, 1, 2, "right", 9);
    expect(shape(result)).toEqual({ row: [2, 1] });
  });
});
