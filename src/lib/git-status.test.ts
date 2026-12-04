import { describe, expect, it } from "vitest";
import { buildGitStatusMap, statusLetter, STATUS_CLS } from "./git-status";
import type { GitStatusEntry } from "@/lib/api";

const e = (index: string, worktree: string, path: string, old_path: string | null = null): GitStatusEntry => ({
  index_status: index,
  worktree_status: worktree,
  path,
  old_path,
});

describe("statusLetter（XY → 展示字母）", () => {
  it("index 侧优先，未跟踪 ?，双方空位为空", () => {
    expect(statusLetter(e("M", " ", "a"))).toBe("M");
    expect(statusLetter(e(" ", "M", "a"))).toBe("M");
    expect(statusLetter(e("A", "M", "a"))).toBe("A");
    expect(statusLetter(e("?", "?", "a"))).toBe("?");
    expect(statusLetter(e(" ", " ", "a"))).toBe("");
  });

  it("配色映射与两面板口径一致", () => {
    expect(STATUS_CLS.M).toContain("amber");
    expect(STATUS_CLS.A).toContain("emerald");
    expect(STATUS_CLS.D).toContain("destructive");
    expect(STATUS_CLS.R).toContain("sky");
  });
});

describe("buildGitStatusMap（目录级状态 → 行角标映射）", () => {
  it("直接子项按名入表，tip 含 XY 组合键", () => {
    const m = buildGitStatusMap([e(" ", "M", "docs.md")]);
    expect(m.get("docs.md")?.letter).toBe("M");
    expect(m.get("docs.md")?.tipKeys).toEqual(["未暂存的修改"]);
    expect(m.has("other.txt")).toBe(false);
  });

  it("未跟踪条目 tip=未跟踪；重命名携带 old_path", () => {
    const m = buildGitStatusMap([e("?", "?", "untracked.txt"), e("R", " ", "new.txt", "old.txt")]);
    expect(m.get("untracked.txt")?.tipKeys).toEqual(["未跟踪"]);
    expect(m.get("new.txt")?.letter).toBe("R");
    expect(m.get("new.txt")?.old_path).toBe("old.txt");
  });

  it("嵌套改动聚合到目录行，字母按优先级（M 高于 ?）", () => {
    const m = buildGitStatusMap([e("?", "?", "src/pending.txt"), e(" ", "M", "src/b.txt")]);
    expect(m.get("src")?.letter).toBe("M");
    expect(m.get("src")?.tipKeys).toEqual(["子目录有改动"]);
  });

  it("目录自身也是直接状态条目时以直接条目为准（不覆盖）", () => {
    // 构造：目录自身 A（如被 add 的新目录不可能有嵌套——用子树 M + 目录自身条目的组合形态）
    const m = buildGitStatusMap([e(" ", "M", "src/inner.txt"), e("A", " ", "src")]);
    expect(m.get("src")?.letter).toBe("A");
    expect(m.get("src")?.tipKeys).toEqual(["已暂存新增"]);
  });

  it("空状态 → 空映射", () => {
    expect(buildGitStatusMap([]).size).toBe(0);
  });
});
