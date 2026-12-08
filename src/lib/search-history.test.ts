import { describe, expect, it } from "vitest";
import { pushRecentSearch, RECENT_SEARCH_MAX } from "./search-history";

describe("search-history（v0.59 最近搜索）", () => {
  it("空查询不入表；新查询置顶并去重（忽略大小写）", () => {
    expect(pushRecentSearch([], "  ")).toEqual([]);
    expect(pushRecentSearch(["a", "b"], "c")).toEqual(["c", "a", "b"]);
    expect(pushRecentSearch(["a", "b"], "b")).toEqual(["b", "a"]);
    expect(pushRecentSearch(["Alpha", "beta"], "alpha")).toEqual(["alpha", "beta"]);
    // 保留最新一次输入的原文大小写
    expect(pushRecentSearch(["alpha"], "ALPHA")).toEqual(["ALPHA"]);
  });

  it("上限 8 条，超出丢弃最旧", () => {
    let list: string[] = [];
    for (let i = 0; i < RECENT_SEARCH_MAX + 3; i++) list = pushRecentSearch(list, `q${i}`);
    expect(list).toHaveLength(RECENT_SEARCH_MAX);
    expect(list[0]).toBe(`q${RECENT_SEARCH_MAX + 2}`);
    expect(list).not.toContain("q0");
  });

  it("不修改输入数组", () => {
    const input = ["a", "b"];
    const out = pushRecentSearch(input, "c");
    expect(input).toEqual(["a", "b"]);
    expect(out).not.toBe(input);
  });
});
