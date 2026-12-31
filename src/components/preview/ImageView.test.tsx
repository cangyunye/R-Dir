import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ImageView, type ImageWheelMode } from "./ImageView";
import { previewData } from "@/lib/api";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  previewData: vi.fn(),
}));

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function mountImage(wheelMode?: ImageWheelMode, path = `/mock/iv-${Math.random()}.png`) {
  vi.mocked(previewData).mockResolvedValue(PNG_1X1);
  const onZoom = vi.fn();
  render(
    <ImageView
      path={path}
      mtime={1700000000000}
      fallback={<div data-testid="iv-fallback" />}
      zoomScale={1}
      onZoomScaleChange={onZoom}
      wheelMode={wheelMode}
    />,
  );
  const box = screen.getByTestId("preview-image");
  await waitFor(() => expect(box.querySelector("img")).not.toBeNull());
  // 挂载时重置视图会回调一次 setZoom(1)，清掉后再断言滚轮触发
  onZoom.mockClear();
  return { box, onZoom };
}

describe("ImageView 滚轮模式（v0.73.1）", () => {
  it("默认模式：普通滚轮仍缩放（预览栏/居中大窗行为不变）", async () => {
    const { box, onZoom } = await mountImage();
    expect(box.getAttribute("title")).toBe("滚轮缩放 · 拖拽平移 · 双击适配");
    fireEvent.wheel(box, { deltaY: -100, clientX: 20, clientY: 20 });
    expect(onZoom).toHaveBeenCalledTimes(1);
    expect(onZoom.mock.calls[0][0]).toBeCloseTo(1.2, 5);
  });

  it("ctrl-zoom 模式：普通滚轮不缩放，Ctrl+滚轮缩放", async () => {
    const { box, onZoom } = await mountImage("ctrl-zoom");
    expect(box.getAttribute("title")).toBe("Ctrl+滚轮缩放 · 拖拽平移 · 双击适配");
    fireEvent.wheel(box, { deltaY: -100, clientX: 20, clientY: 20 });
    expect(onZoom).not.toHaveBeenCalled();

    fireEvent.wheel(box, { deltaY: -100, ctrlKey: true, clientX: 20, clientY: 20 });
    expect(onZoom).toHaveBeenCalledTimes(1);
    expect(onZoom.mock.calls[0][0]).toBeCloseTo(1.2, 5);
  });
});
