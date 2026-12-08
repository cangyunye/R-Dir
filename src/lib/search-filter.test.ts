import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEARCH_FILTER,
  filterActive,
  matchesSearchFilter,
  sizeRange,
  startOfToday,
  timeRange,
} from "./search-filter";

const MB = 1024 * 1024;

describe("search-filter（v0.59 大小 / 时间筛选）", () => {
  it("大小区间边界：空 / 小 / 中 / 大互不重叠", () => {
    expect(sizeRange("empty")).toEqual({ min: 0, max: 1 });
    expect(sizeRange("small")).toEqual({ min: 1, max: MB + 1 });
    expect(sizeRange("medium")).toEqual({ min: MB + 1, max: 100 * MB + 1 });
    expect(sizeRange("large")).toEqual({ min: 100 * MB + 1 });
    expect(sizeRange("any")).toEqual({});

    const file = (size: number) => ({ is_dir: false, size, modified: 1_700_000_000_000 });
    expect(matchesSearchFilter(file(0), { size: "empty", time: "any" })).toBe(true);
    expect(matchesSearchFilter(file(0), { size: "small", time: "any" })).toBe(false);
    expect(matchesSearchFilter(file(1), { size: "small", time: "any" })).toBe(true);
    expect(matchesSearchFilter(file(MB), { size: "small", time: "any" })).toBe(true);
    expect(matchesSearchFilter(file(MB + 1), { size: "small", time: "any" })).toBe(false);
    expect(matchesSearchFilter(file(MB + 1), { size: "medium", time: "any" })).toBe(true);
    expect(matchesSearchFilter(file(100 * MB + 1), { size: "medium", time: "any" })).toBe(false);
    expect(matchesSearchFilter(file(100 * MB + 1), { size: "large", time: "any" })).toBe(true);
  });

  it("大小筛选排除目录；时间筛选保留目录", () => {
    const dir = { is_dir: true, size: 0, modified: 1_700_000_000_000 };
    expect(matchesSearchFilter(dir, { size: "small", time: "any" })).toBe(false);
    expect(matchesSearchFilter(dir, { size: "any", time: "year" }, 1_700_000_000_000)).toBe(true);
  });

  it("时间边界：今天 / 7 天 / 30 天 / 今年 / 更早", () => {
    // 2026-12-08 15:00 本地时间
    const now = new Date(2026, 11, 8, 15, 0, 0, 0).getTime();
    const today = startOfToday(now);
    const at = (ms: number) => ({ is_dir: false, size: 1, modified: ms });
    const minusDays = (d: number, n: number) => {
      const x = new Date(d);
      x.setDate(x.getDate() - n);
      return x.getTime();
    };

    expect(timeRange("today", now)).toEqual({ after: today });
    expect(timeRange("week", now).after).toBe(minusDays(today, 6));
    expect(timeRange("month", now).after).toBe(minusDays(today, 29));
    expect(timeRange("year", now)).toEqual({ after: new Date(2026, 0, 1).getTime() });
    expect(timeRange("older", now)).toEqual({ before: new Date(2026, 0, 1).getTime() });

    expect(matchesSearchFilter(at(today), { size: "any", time: "today" }, now)).toBe(true);
    expect(matchesSearchFilter(at(today - 1), { size: "any", time: "today" }, now)).toBe(false);
    expect(matchesSearchFilter(at(minusDays(today, 6)), { size: "any", time: "week" }, now)).toBe(true);
    expect(matchesSearchFilter(at(minusDays(today, 7)), { size: "any", time: "week" }, now)).toBe(false);
    expect(matchesSearchFilter(at(new Date(2025, 11, 31).getTime()), { size: "any", time: "older" }, now)).toBe(true);
    expect(matchesSearchFilter(at(new Date(2026, 0, 1).getTime()), { size: "any", time: "older" }, now)).toBe(false);
  });

  it("mtime 未知（0 / null）在时间筛选下不命中", () => {
    const now = Date.now();
    expect(
      matchesSearchFilter({ is_dir: false, size: 1, modified: null }, { size: "any", time: "today" }, now),
    ).toBe(false);
    expect(
      matchesSearchFilter({ is_dir: false, size: 1, modified: 0 }, { size: "any", time: "today" }, now),
    ).toBe(false);
  });

  it("filterActive：两个维度都为 any 才算未启用", () => {
    expect(filterActive(DEFAULT_SEARCH_FILTER)).toBe(false);
    expect(filterActive({ size: "large", time: "any" })).toBe(true);
    expect(filterActive({ size: "any", time: "today" })).toBe(true);
  });
});
