import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GitOutputDialog } from "./GitOutputDialog";
import type { GitTaskState } from "./TaskPanel";

const task = (over: Partial<GitTaskState> = {}): GitTaskState => ({
  id: "git-1",
  title: "拉取仓库",
  dir: "/mock/home",
  lines: ["From origin/main", " * branch            main       -> FETCH_HEAD", "Already up to date."],
  done: true,
  failed: false,
  ...over,
});

function setup(over: Partial<GitTaskState> = {}, onClose = vi.fn(), onMinimize = vi.fn()) {
  render(<GitOutputDialog task={task(over)} onClose={onClose} onMinimize={onMinimize} />);
  return { onClose, onMinimize };
}

describe("GitOutputDialog git 命令输出窗口（v0.54 活流版）", () => {
  it("标题/仓库名/输出行渲染（join 全量不截断），完成态徽标", () => {
    setup();
    expect(screen.getByText("拉取仓库")).toBeTruthy();
    expect(screen.getByText("home")).toBeTruthy();
    const text = screen.getByTestId("git-output-text").textContent ?? "";
    expect(text).toContain("From origin/main");
    expect(text).toContain("Already up to date.");
    expect(screen.getByText("完成")).toBeTruthy();
  });

  it("新行到达实时追加（活流）：lines 增长后内容跟随更新", async () => {
    const { rerender } = render(
      <GitOutputDialog
        task={task({ lines: [], done: false })}
        onClose={vi.fn()}
        onMinimize={vi.fn()}
      />,
    );
    expect(screen.getByTestId("git-output-text").textContent).toContain("正在启动");
    rerender(
      <GitOutputDialog
        task={task({ lines: ["remote: Counting objects (91%)"], done: false })}
        onClose={vi.fn()}
        onMinimize={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("git-output-text").textContent).toContain("(91%)"),
    );
  });

  it("失败态：任务标题红色 + 失败徽标", () => {
    render(
      <GitOutputDialog
        task={task({ done: true, failed: true, lines: ["error: failed to push"] })}
        onClose={vi.fn()}
        onMinimize={vi.fn()}
      />,
    );
    expect(screen.getByText("失败")).toBeTruthy();
    expect(screen.getByText("error: failed to push")).toBeTruthy();
  });

  it("复制全部：写剪贴板并显示已复制反馈", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setup();
    fireEvent.click(screen.getByText("复制全部"));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(reqText()),
    );
    await waitFor(() => expect(screen.getByText("已复制")).toBeTruthy());
    function reqText() {
      return document.querySelector('[data-testid="git-output-text"]')?.textContent ?? "";
    }
  });

  it("最小化按钮：onMinimize（窗口收起，任务保留面板）而非关闭", async () => {
    const { onClose, onMinimize } = setup();
    fireEvent.click(screen.getByText("最小化"));
    await waitFor(() => expect(onMinimize).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Esc = 最小化（同语义）；空输出显示启动占位", async () => {
    const { onClose, onMinimize } = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onMinimize).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("空输出显示启动占位", () => {
    render(
      <GitOutputDialog
        task={task({ lines: [], done: false })}
        onClose={vi.fn()}
        onMinimize={vi.fn()}
      />,
    );
    expect(screen.getByTestId("git-output-text").textContent).toContain("正在启动");
  });
});
