import type { PaneDockEdge } from "./types";

/** 窗格拖拽落点分区：四边 = 停靠到目标窗格对应半边；center = 交换现有位置 */
export type PaneDropZone = PaneDockEdge | "center";

export interface PaneDropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 边缘停靠区占目标窗格相应维度的比例（左/右按宽度，上/下按高度） */
export const PANE_DOCK_EDGE_FRACTION = 0.25;

/** 按鼠标点在窗格矩形内的归一化位置判定落点分区。
 *  距哪条边最近（归一化比例）且不超过 edgeFraction 即判该边；否则为中心交换区。 */
export function paneDropZoneAt(
  rect: PaneDropRect,
  x: number,
  y: number,
  edgeFraction = PANE_DOCK_EDGE_FRACTION,
): PaneDropZone {
  if (rect.width <= 0 || rect.height <= 0) return "center";
  const left = (x - rect.left) / rect.width;
  const right = 1 - left;
  const top = (y - rect.top) / rect.height;
  const bottom = 1 - top;
  const min = Math.min(left, right, top, bottom);
  if (min > edgeFraction) return "center";
  if (min === left) return "left";
  if (min === right) return "right";
  if (min === top) return "top";
  return "bottom";
}
