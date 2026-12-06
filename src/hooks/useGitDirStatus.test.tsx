import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

// api mock：默认成功返回一条未暂存修改；按 dir 可注入失败/空态
const gitStatusDir = vi.fn();
vi.mock("@/lib/api", () => ({
  gitStatusDir: (...args: unknown[]) => gitStatusDir(...args),
}));

import { clearGitDirStatusCache, useGitDirStatus } from "./useGitDirStatus";

const DIR = "C:/repo";

describe("useGitDirStatus（防抖探测）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    gitStatusDir.mockReset();
    clearGitDirStatusCache(); // 会话缓存跨用例残留清除
    gitStatusDir.mockResolvedValue([
      { index_status: " ", worktree_status: "M", path: "docs.md", old_path: null },
    ]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("dir=null 不探测", () => {
    const { result } = renderHook(() => useGitDirStatus(null));
    vi.advanceTimersByTime(1000);
    expect(gitStatusDir).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it("防抖 400ms 后探测并构建映射", async () => {
    const { result } = renderHook(() => useGitDirStatus(DIR));
    expect(gitStatusDir).not.toHaveBeenCalled(); // 防抖窗口内不发起
    vi.advanceTimersByTime(400);
    await act(async () => {}); // 冲刷 promise 微任务 + 状态更新
    expect(gitStatusDir).toHaveBeenCalledWith(DIR);
    expect(result.current?.get("docs.md")?.letter).toBe("M");
  });

  it("400ms 窗口内多次 bump 合并为一次探测（防抖去重）", async () => {
    const { rerender } = renderHook(({ b }) => useGitDirStatus(DIR, b), {
      initialProps: { b: 0 },
    });
    for (let i = 1; i <= 5; i++) {
      rerender({ b: i });
      vi.advanceTimersByTime(100); // 每次 bump 间隔 100ms < 400ms 防抖窗
    }
    vi.advanceTimersByTime(400);
    await act(async () => {});
    expect(gitStatusDir).toHaveBeenCalledTimes(1);
  });

  it("探测失败 → null（不渲染角标）", async () => {
    gitStatusDir.mockRejectedValue("GIT_ERR|boom");
    const { result } = renderHook(() => useGitDirStatus(DIR));
    vi.advanceTimersByTime(400);
    await act(async () => {});
    expect(result.current).toBeNull();
  });

  it("会话缓存：重挂载/切回同目录同步命中（列不闪）", async () => {
    const a = renderHook(() => useGitDirStatus(DIR));
    vi.advanceTimersByTime(400);
    await act(async () => {});
    expect(a.result.current?.get("docs.md")?.letter).toBe("M");
    const calls = gitStatusDir.mock.calls.length;
    a.unmount();
    // 重挂载：初始化即命中缓存（列零闪烁），随后仍防抖重探刷新
    const b = renderHook(() => useGitDirStatus(DIR));
    expect(b.result.current?.get("docs.md")?.letter).toBe("M");
    vi.advanceTimersByTime(400);
    await act(async () => {});
    expect(gitStatusDir.mock.calls.length).toBeGreaterThan(calls);
  });

  it("探测失败缓存 null：切回不闪出旧角标", async () => {
    gitStatusDir.mockRejectedValueOnce("GIT_ERR|boom");
    const a = renderHook(() => useGitDirStatus(DIR));
    vi.advanceTimersByTime(400);
    await act(async () => {});
    expect(a.result.current).toBeNull();
    a.rerender(); // 无 bump 重渲染
    expect(a.result.current).toBeNull();
  });

  it("空状态 → 空 Map（清除旧角标而非保留陈值）", async () => {
    gitStatusDir.mockResolvedValue([]);
    const { result } = renderHook(() => useGitDirStatus(DIR));
    vi.advanceTimersByTime(400);
    await act(async () => {});
    expect(result.current).not.toBeNull();
    expect(result.current!.size).toBe(0);
  });
});
