import { describe, it, expect } from "vitest";
import { paneDropZoneAt } from "./pane-dock";

const rect = { left: 100, top: 50, width: 400, height: 200 };

describe("paneDropZoneAt", () => {
  it("中心 50% 区域判为交换区 center", () => {
    expect(paneDropZoneAt(rect, 300, 150)).toBe("center");
    expect(paneDropZoneAt(rect, 201, 101)).toBe("center");
    expect(paneDropZoneAt(rect, 399, 199)).toBe("center");
  });

  it("四边各 25% 判为对应停靠边", () => {
    expect(paneDropZoneAt(rect, 110, 150)).toBe("left");
    expect(paneDropZoneAt(rect, 490, 150)).toBe("right");
    expect(paneDropZoneAt(rect, 300, 55)).toBe("top");
    expect(paneDropZoneAt(rect, 300, 245)).toBe("bottom");
  });

  it("25% 边界本身归入边缘区", () => {
    expect(paneDropZoneAt(rect, 200, 150)).toBe("left");
    expect(paneDropZoneAt(rect, 400, 150)).toBe("right");
    expect(paneDropZoneAt(rect, 300, 100)).toBe("top");
    expect(paneDropZoneAt(rect, 300, 200)).toBe("bottom");
  });

  it("角落按归一化距离最近的边判定", () => {
    // 左上角：left=0.025, top=0.025 相等，按固定优先级取 left
    expect(paneDropZoneAt(rect, 110, 55)).toBe("left");
    // 右上角：right=0.025 比 top=0.2 更近 → right
    expect(paneDropZoneAt(rect, 490, 90)).toBe("right");
    // 右下角：bottom=0.025 比 right=0.2 更近 → bottom
    expect(paneDropZoneAt(rect, 420, 245)).toBe("bottom");
  });

  it("零尺寸矩形安全返回 center", () => {
    expect(paneDropZoneAt({ left: 0, top: 0, width: 0, height: 0 }, 0, 0)).toBe("center");
  });
});
