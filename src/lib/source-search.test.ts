import { describe, it, expect } from "vitest";
import { findTextHits, lineHitRanges, splitByHits } from "./source-search";

describe("lineHitRanges", () => {
  it("空查询 / 全空白 → 无命中", () => {
    expect(lineHitRanges("abc", "")).toEqual([]);
    expect(lineHitRanges("abc", "   ")).toEqual([]);
  });
  it("大小写不敏感，一行可多条", () => {
    expect(lineHitRanges('<activity android:name=".MainActivity"/>', "activity")).toEqual([
      { start: 1, length: 8 },
      { start: 29, length: 8 },
    ]);
  });
  it("不重叠：aaa 搜 a 得到三段不叠", () => {
    expect(lineHitRanges("aaaa", "aa")).toEqual([
      { start: 0, length: 2 },
      { start: 2, length: 2 },
    ]);
  });
  it("中文与标点原样命中", () => {
    expect(lineHitRanges("<名称>清单</名称>", "清单")).toEqual([{ start: 4, length: 2 }]);
  });
  it("trim 查询词（与树行 highlightRanges 一致）", () => {
    expect(lineHitRanges("abc", "  b ")).toEqual([{ start: 1, length: 1 }]);
  });
});

describe("findTextHits", () => {
  it("跨行给出 0 起行号与行内列", () => {
    const lines = ["<root>", '  <item name="x"/>', "  <item name=\"x\"/>", "</root>"];
    expect(findTextHits(lines, "item")).toEqual([
      { line: 1, start: 3, length: 4 },
      { line: 2, start: 3, length: 4 },
    ]);
  });
  it("空查询 → 空数组", () => {
    expect(findTextHits(["a", "b"], " ")).toEqual([]);
  });
});

describe("splitByHits", () => {
  const ranges = [
    { start: 2, length: 3 },
    { start: 8, length: 2 },
  ];

  it("整行切段：普通/命中交替，覆盖全段无丢失", () => {
    const parts = splitByHits("0123456789", 0, ranges);
    expect(parts.map((p) => p.text).join("")).toBe("0123456789");
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(["234", "89"]);
  });
  it("token 偏移：命中跨 token 时按段切开", () => {
    // token = 行内 [3,6)："3456"；命中 [2,5) 覆盖其中 [3,5)
    const parts = splitByHits("3456", 3, [{ start: 2, length: 3 }]);
    expect(parts).toEqual([
      { text: "34", hit: true },
      { text: "56", hit: false },
    ]);
  });
  it("命中落在段外 → 整段普通", () => {
    expect(splitByHits("ab", 10, ranges)).toEqual([{ text: "ab", hit: false }]);
  });
  it("空文本 → 单段普通", () => {
    expect(splitByHits("", 0, ranges)).toEqual([{ text: "", hit: false }]);
  });
});
