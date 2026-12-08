import { describe, expect, it } from "vitest";
import {
  compareSearchRows,
  DEFAULT_SEARCH_SORT,
  groupSearchRows,
  sortSearchRows,
  type SearchSort,
  type SearchSortable,
} from "./search-sort";

const row = (over: Partial<SearchSortable> = {}): SearchSortable => ({
  path: "/a/file.txt",
  name: "file.txt",
  isDir: false,
  size: 10,
  mtime: 1000,
  ...over,
});

const sort = (over: Partial<SearchSort>): SearchSort => ({ ...DEFAULT_SEARCH_SORT, ...over });

describe("search-sort（v0.59 结果排序）", () => {
  it("默认路径升序，目录始终在文件前", () => {
    const rows = [
      row({ path: "/b/x.txt", name: "x.txt" }),
      row({ path: "/a/dir", name: "dir", isDir: true }),
      row({ path: "/a/a.txt", name: "a.txt" }),
      row({ path: "/a/zdir", name: "zdir", isDir: true }),
    ];
    const out = sortSearchRows(rows, DEFAULT_SEARCH_SORT, (r) => r).map((r) => r.path);
    expect(out).toEqual(["/a/dir", "/a/zdir", "/a/a.txt", "/b/x.txt"]);
  });

  it("名称排序：自然数字序 + 降序", () => {
    const rows = [
      row({ path: "/a/file10.txt", name: "file10.txt" }),
      row({ path: "/a/file2.txt", name: "file2.txt" }),
      row({ path: "/a/File1.txt", name: "File1.txt" }),
    ];
    expect(sortSearchRows(rows, sort({ key: "name" }), (r) => r).map((r) => r.name)).toEqual([
      "File1.txt",
      "file2.txt",
      "file10.txt",
    ]);
    expect(sortSearchRows(rows, sort({ key: "name", dir: "desc" }), (r) => r).map((r) => r.name)).toEqual([
      "file10.txt",
      "file2.txt",
      "File1.txt",
    ]);
  });

  it("大小排序：未知值恒排最后（升序/降序一致），目录仍在前", () => {
    const rows = [
      row({ path: "/a/unknown.bin", name: "unknown.bin", size: null }),
      row({ path: "/a/big.bin", name: "big.bin", size: 900 }),
      row({ path: "/a/small.bin", name: "small.bin", size: 1 }),
      row({ path: "/a/dir", name: "dir", isDir: true }),
    ];
    expect(sortSearchRows(rows, sort({ key: "size" }), (r) => r).map((r) => r.name)).toEqual([
      "dir",
      "small.bin",
      "big.bin",
      "unknown.bin",
    ]);
    expect(sortSearchRows(rows, sort({ key: "size", dir: "desc" }), (r) => r).map((r) => r.name)).toEqual([
      "dir",
      "big.bin",
      "small.bin",
      "unknown.bin",
    ]);
  });

  it("修改时间排序：0 = 未知，未知最后；同值按路径稳定兜底", () => {
    const rows = [
      row({ path: "/a/b.txt", name: "b.txt", mtime: 0 }),
      row({ path: "/a/old.txt", name: "old.txt", mtime: 100 }),
      row({ path: "/a/new.txt", name: "new.txt", mtime: 900 }),
      row({ path: "/a/tie2.txt", name: "tie2.txt", mtime: 100 }),
      row({ path: "/a/tie1.txt", name: "tie1.txt", mtime: 100 }),
    ];
    expect(sortSearchRows(rows, sort({ key: "modified" }), (r) => r).map((r) => r.name)).toEqual([
      "old.txt",
      "tie1.txt",
      "tie2.txt",
      "new.txt",
      "b.txt",
    ]);
    expect(sortSearchRows(rows, sort({ key: "modified", dir: "desc" }), (r) => r).map((r) => r.name)).toEqual([
      "new.txt",
      "old.txt",
      "tie1.txt",
      "tie2.txt",
      "b.txt",
    ]);
  });

  it("按目录分组：组间目录升序，组内应用当前排序", () => {
    const rows = [
      row({ path: "/b/x.txt", name: "x.txt", size: 2 }),
      row({ path: "/a/big.txt", name: "big.txt", size: 900 }),
      row({ path: "/b/a.txt", name: "a.txt", size: 1 }),
      row({ path: "/a/small.txt", name: "small.txt", size: 1 }),
    ];
    const dirOf = (r: SearchSortable) => r.path.slice(0, r.path.lastIndexOf("/"));
    const groups = groupSearchRows(rows, sort({ key: "size" }), (r) => r, dirOf);
    expect(groups.map((g) => g.dir)).toEqual(["/a", "/b"]);
    expect(groups[0].rows.map((r) => r.name)).toEqual(["small.txt", "big.txt"]);
    expect(groups[1].rows.map((r) => r.name)).toEqual(["a.txt", "x.txt"]);
  });

  it("compareSearchRows 不修改输入，排序返回副本", () => {
    const rows = [row({ path: "/a/b", name: "b" }), row({ path: "/a/a", name: "a" })];
    const copy = [...rows];
    const out = sortSearchRows(rows, DEFAULT_SEARCH_SORT, (r) => r);
    expect(out).not.toBe(rows);
    expect(rows).toEqual(copy);
    expect(compareSearchRows(rows[0], rows[1], DEFAULT_SEARCH_SORT)).toBeGreaterThan(0);
  });
});
