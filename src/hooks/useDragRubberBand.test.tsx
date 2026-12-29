import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { useDragRubberBand } from "./useDragRubberBand";

function Harness({
  onDropTag,
  onTagHover,
}: {
  onDropTag: (tagId: string, paths: string[]) => void;
  onTagHover: (tagId: string | null) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { beginDragCandidate, armDragListeners, cleanupDrag, ghostRef } = useDragRubberBand({
    rectRef: rootRef,
    hitRootRef: rootRef,
    hitSelector: "[data-path]",
    paneId: 1,
    selection: [],
    resolveTarget: () => ({ paneId: null, dirPath: null }),
    onSelectRange: () => {},
    onClearSelection: () => {},
    onDropPaths: () => {},
    onDragOverChange: () => {},
    onDropTag,
    onTagHover,
  });

  return (
    <div ref={rootRef}>
      <div
        data-testid="src"
        data-path="/a.txt"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          beginDragCandidate(e.clientX, e.clientY, ["/a.txt"]);
          armDragListeners();
        }}
      />
      <button data-tag-drop-id="red">
        <span>red</span>
      </button>
      <div ref={ghostRef} />
      <button onClick={cleanupDrag}>cleanup</button>
    </div>
  );
}

function probe(el: Element | null) {
  Object.defineProperty(document, "elementFromPoint", {
    value: () => el,
    configurable: true,
    writable: true,
  });
}

function startDrag() {
  fireEvent.mouseDown(screen.getByTestId("src"), { button: 0, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(window, { clientX: 40, clientY: 40 });
}

describe("useDragRubberBand 标签投放", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  it("拖到标签：悬停回调、松手投放 tag 并清除悬停", () => {
    const onDropTag = vi.fn();
    const onTagHover = vi.fn();
    render(<Harness onDropTag={onDropTag} onTagHover={onTagHover} />);
    probe(screen.getByText("red"));

    startDrag();
    expect(onTagHover).toHaveBeenLastCalledWith("red");

    fireEvent.mouseUp(window, { button: 0, clientX: 40, clientY: 40 });
    expect(onDropTag).toHaveBeenCalledWith("red", ["/a.txt"]);
    expect(onTagHover).toHaveBeenLastCalledWith(null);
  });

  it("拖到标签后移开再松手：清除悬停、不投放", () => {
    const onDropTag = vi.fn();
    const onTagHover = vi.fn();
    render(<Harness onDropTag={onDropTag} onTagHover={onTagHover} />);
    probe(screen.getByText("red"));

    startDrag();
    expect(onTagHover).toHaveBeenLastCalledWith("red");

    probe(null);
    fireEvent.mouseMove(window, { clientX: 80, clientY: 80 });
    expect(onTagHover).toHaveBeenLastCalledWith(null);

    fireEvent.mouseUp(window, { button: 0, clientX: 80, clientY: 80 });
    expect(onDropTag).not.toHaveBeenCalled();
  });
});
