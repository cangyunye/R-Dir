import { afterEach, describe, expect, it, vi } from "vitest";
import { addPathsToTag, resolveTagDropTarget, tagDropAt } from "./tag-drop";

describe("addPathsToTag", () => {
  it("新增标签且保留原标签/其它路径，不修改入参", () => {
    const prev = { "/a": ["red"], "/b": ["blue"] };
    const r = addPathsToTag(prev, "blue", ["/a", "/c"]);
    expect(r.added).toEqual(["/a", "/c"]);
    expect(r.already).toEqual([]);
    expect(r.next).toEqual({
      "/a": ["red", "blue"],
      "/b": ["blue"],
      "/c": ["blue"],
    });
    expect(prev).toEqual({ "/a": ["red"], "/b": ["blue"] });
  });

  it("重复路径去重，已带标签记入 already 且不重复", () => {
    const prev = { "/a": ["red"] };
    const r = addPathsToTag(prev, "red", ["/a", "/a", "/b", "/b", ""]);
    expect(r.added).toEqual(["/b"]);
    expect(r.already).toEqual(["/a"]);
    expect(r.next).toEqual({ "/a": ["red"], "/b": ["red"] });
  });

  it("全部已存在时返回原对象引用，便于跳过写盘", () => {
    const prev = { "/a": ["red"] };
    const r = addPathsToTag(prev, "red", ["/a"]);
    expect(r.next).toBe(prev);
    expect(r.added).toEqual([]);
    expect(r.already).toEqual(["/a"]);
  });

  it("文件夹路径按单个路径处理，不展开子项", () => {
    const r = addPathsToTag({}, "red", ["/docs"]);
    expect(r.next).toEqual({ "/docs": ["red"] });
    expect(r.added).toEqual(["/docs"]);
  });
});

describe("resolveTagDropTarget", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("命中标签行内部元素并返回 tagId；普通窗格/空节点返回 null", () => {
    document.body.innerHTML = `
      <button data-tag-drop-id="blue"><span>蓝色</span></button>
      <div data-pane-id="1"></div>
    `;
    expect(resolveTagDropTarget(document.querySelector("span"))).toBe("blue");
    expect(resolveTagDropTarget(document.querySelector("[data-pane-id]"))).toBeNull();
    expect(resolveTagDropTarget(null)).toBeNull();
  });

  it("tagDropAt 通过 elementFromPoint 做坐标命中", () => {
    document.body.innerHTML = `<button data-tag-drop-id="red"><span>红色</span></button>`;
    const inner = document.querySelector("span")!;
    Object.defineProperty(document, "elementFromPoint", {
      value: () => inner,
      configurable: true,
      writable: true,
    });
    expect(tagDropAt(10, 20)).toBe("red");
  });
});
