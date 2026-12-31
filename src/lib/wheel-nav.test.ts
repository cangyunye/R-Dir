import { describe, it, expect } from "vitest";
import {
  WHEEL_NAV_INITIAL,
  normalizeWheelDelta,
  stepWheelNav,
  type WheelNavState,
} from "./wheel-nav";

function feed(
  state: WheelNavState,
  events: { deltaY: number; deltaMode?: number; ts: number }[],
): { state: WheelNavState; dirs: number[] } {
  const dirs: number[] = [];
  let cur = state;
  for (const e of events) {
    const r = stepWheelNav(cur, e);
    cur = r.state;
    dirs.push(r.dir);
  }
  return { state: cur, dirs };
}

describe("wheel-nav 滚轮翻页分页器", () => {
  it("deltaMode 归一化：像素原样 / 行 × 16 / 页 × 800", () => {
    expect(normalizeWheelDelta(10, 0)).toBe(10);
    expect(normalizeWheelDelta(3, 1)).toBe(48);
    expect(normalizeWheelDelta(1, 2)).toBe(800);
    expect(normalizeWheelDelta(0, 1)).toBe(0);
    expect(normalizeWheelDelta(Number.NaN, 0)).toBe(0);
  });

  it("累计到阈值触发一次：向下 next（1）、向上 prev（-1）", () => {
    expect(feed(WHEEL_NAV_INITIAL, [{ deltaY: 100, ts: 1000 }]).dirs).toEqual([1]);
    expect(feed(WHEEL_NAV_INITIAL, [{ deltaY: -100, ts: 1000 }]).dirs).toEqual([-1]);
    // 分两次累计过阈值，只有第二次触发
    expect(
      feed(WHEEL_NAV_INITIAL, [
        { deltaY: 30, ts: 1000 },
        { deltaY: 30, ts: 1020 },
      ]).dirs,
    ).toEqual([0, 1]);
    // 行模式：3 行 = 48px 不足 50，4 行 = 64 触发
    expect(
      feed(WHEEL_NAV_INITIAL, [
        { deltaY: 3, deltaMode: 1, ts: 1000 },
        { deltaY: 4, deltaMode: 1, ts: 1020 },
      ]).dirs,
    ).toEqual([0, 1]);
  });

  it("方向反转清空旧累计，按新方向重新计", () => {
    const r = feed(WHEEL_NAV_INITIAL, [
      { deltaY: 30, ts: 1000 },
      { deltaY: -30, ts: 1020 },
    ]);
    expect(r.dirs).toEqual([0, 0]);
    expect(r.state.acc).toBe(-30);
  });

  it("触发后锁定：惯性连续滚动不连翻，静止 quietMs 后重新允许", () => {
    const first = feed(WHEEL_NAV_INITIAL, [
      { deltaY: 100, ts: 1000 },
      { deltaY: 100, ts: 1016 },
      { deltaY: 100, ts: 1032 },
      { deltaY: 100, ts: 1100 },
    ]);
    expect(first.dirs).toEqual([1, 0, 0, 0]);
    // 最后一次事件 ts=1100，再静止超过 120ms 才可再次触发
    const resumed = stepWheelNav(first.state, { deltaY: 100, ts: 1221 });
    expect(resumed.dir).toBe(1);
    // 静止不足仍忽略
    const stillLocked = stepWheelNav(first.state, { deltaY: 100, ts: 1219 });
    expect(stillLocked.dir).toBe(0);
  });

  it("静止超过 quietMs 清空未触发累计量；水平滚轮忽略", () => {
    const r = feed(WHEEL_NAV_INITIAL, [
      { deltaY: 30, ts: 1000 },
      { deltaY: 30, ts: 1200 },
    ]);
    expect(r.dirs).toEqual([0, 0]);
    expect(r.state.acc).toBe(30);
    expect(stepWheelNav(r.state, { deltaY: 0, ts: 1220 }).dir).toBe(0);
    expect(stepWheelNav(r.state, { deltaY: 0, deltaMode: 1, ts: 1220 }).dir).toBe(0);
  });
});
