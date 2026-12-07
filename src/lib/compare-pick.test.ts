import { describe, it, expect } from "vitest";
import { pickComparePaths } from "./compare-pick";

const pane = (id: number, selection: string[], tagId?: string) => ({ id, selection, tagId });

describe("pickComparePaths（v0.56 快捷比较选中解析）", () => {
  it("活动窗格恰好两项：同目录多选，两项都取活动窗格", () => {
    expect(pickComparePaths(pane(1, ["/a.txt", "/b.txt"]), [pane(2, ["/c.txt"])])).toEqual([
      { paneId: 1, path: "/a.txt" },
      { paneId: 1, path: "/b.txt" },
    ]);
  });

  it("活动窗格一项 + 恰好一个其他路径窗格一项：跨窗格两选", () => {
    expect(pickComparePaths(pane(1, ["/a.txt"]), [pane(2, ["/b.txt"])])).toEqual([
      { paneId: 1, path: "/a.txt" },
      { paneId: 2, path: "/b.txt" },
    ]);
  });

  it("其他窗格多于一个各选一项：候选不唯一，返回 null", () => {
    expect(pickComparePaths(pane(1, ["/a.txt"]), [pane(2, ["/b.txt"]), pane(3, ["/c.txt"])])).toBeNull();
  });

  it("其他窗格选了多项：不构成两选，返回 null", () => {
    expect(pickComparePaths(pane(1, ["/a.txt"]), [pane(2, ["/b.txt", "/c.txt"])])).toBeNull();
  });

  it("活动窗格 0 项 / 3 项：返回 null", () => {
    expect(pickComparePaths(pane(1, []), [pane(2, ["/b.txt"])])).toBeNull();
    expect(pickComparePaths(pane(1, ["/a", "/b", "/c"]), [])).toBeNull();
  });

  it("虚拟标签窗格的选中不参与跨窗格候选", () => {
    expect(pickComparePaths(pane(1, ["/a.txt"]), [pane(2, ["tags://x/y"], "x")])).toBeNull();
  });

  it("活动窗格两项优先于跨窗格候选", () => {
    expect(pickComparePaths(pane(1, ["/a.txt", "/b.txt"]), [pane(2, ["/c.txt"])])).toEqual([
      { paneId: 1, path: "/a.txt" },
      { paneId: 1, path: "/b.txt" },
    ]);
  });
});
