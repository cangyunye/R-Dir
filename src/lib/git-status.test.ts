import { describe, expect, it } from "vitest";
import { statusLetter, STATUS_CLS } from "./git-status";

const e = (index: string, worktree: string, path: string, old_path: string | null = null) => ({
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
