/**
 * v0.73.1 浏览模式滚轮翻页：把不同 deltaMode 的 wheel 增量归一化为 prev/next 意图。
 * - 累计同方向滚动量，达到阈值触发一次翻页（向下 = 下一项，向上 = 上一项）
 * - 触发后锁定，直到滚轮静止 quietMs 才重新允许，避免触控板惯性一次滑动连翻多张
 * - 方向反转清空累计量；滚轮静止超过 quietMs 也清空累计量
 */

export const WHEEL_NAV_THRESHOLD = 50;
export const WHEEL_NAV_LINE_PX = 16;
export const WHEEL_NAV_PAGE_PX = 800;
export const WHEEL_NAV_QUIET_MS = 120;

export interface WheelNavState {
  /** 当前方向累计的像素量（带符号） */
  acc: number;
  /** 一次翻页后锁定，等待滚轮静止（或重新允许后清除） */
  locked: boolean;
  /** 上次收到滚轮事件的时间戳 */
  lastTs: number;
}

export const WHEEL_NAV_INITIAL: WheelNavState = { acc: 0, locked: false, lastTs: 0 };

export interface WheelNavInput {
  deltaY: number;
  /** WheelEvent.deltaMode：0 像素 / 1 行 / 2 页 */
  deltaMode?: number;
  ts: number;
  threshold?: number;
  quietMs?: number;
  linePx?: number;
  pagePx?: number;
}

/** 将 wheel 增量换算为像素；非有限值或 0 视为无滚动 */
export function normalizeWheelDelta(
  deltaY: number,
  deltaMode = 0,
  linePx = WHEEL_NAV_LINE_PX,
  pagePx = WHEEL_NAV_PAGE_PX,
): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  const scale = deltaMode === 1 ? linePx : deltaMode === 2 ? pagePx : 1;
  return deltaY * scale;
}

/**
 * 推进滚轮分页状态：返回新状态与本次意图（-1 上一项 / 1 下一项 / 0 不翻页）。
 * 纯函数，时间由调用方注入。
 */
export function stepWheelNav(
  state: WheelNavState,
  input: WheelNavInput,
): { state: WheelNavState; dir: -1 | 0 | 1 } {
  const ts = input.ts;
  const quietMs = input.quietMs ?? WHEEL_NAV_QUIET_MS;
  const threshold = input.threshold ?? WHEEL_NAV_THRESHOLD;
  const delta = normalizeWheelDelta(
    input.deltaY,
    input.deltaMode,
    input.linePx,
    input.pagePx,
  );

  // 静止超过 quietMs：清空累计并解除锁定，本次视为新的滚轮手势
  const idle = ts - state.lastTs > quietMs;
  let acc = idle ? 0 : state.acc;
  let locked = idle ? false : state.locked;

  if (delta === 0) {
    return { state: { acc, locked, lastTs: state.lastTs }, dir: 0 };
  }

  // 锁定期间只刷新 lastTs，保持静止计时以抑制惯性连翻
  if (locked) {
    return { state: { acc: 0, locked: true, lastTs: ts }, dir: 0 };
  }

  // 方向反转清空旧累计，按新方向重新计
  if (acc !== 0 && Math.sign(acc) !== Math.sign(delta)) acc = 0;
  acc += delta;

  if (Math.abs(acc) >= threshold) {
    const dir: -1 | 1 = acc < 0 ? -1 : 1;
    return { state: { acc: 0, locked: true, lastTs: ts }, dir };
  }
  return { state: { acc, locked: false, lastTs: ts }, dir: 0 };
}
