import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GitOutputDialog } from "./GitOutputDialog";

const req = {
  title: "拉取仓库",
  dir: "/mock/home",
  summary: "From origin/main\n * branch            main       -> FETCH_HEAD\nAlready up to date.",
};

function setup(onClose = vi.fn()) {
  render(<GitOutputDialog req={req} onClose={onClose} />);
  return { onClose };
}

describe("GitOutputDialog git 命令输出窗口（v0.54）", () => {
  it("标题/仓库名/完整输出渲染（不再截断首行），输出块带 data 钩子", () => {
    setup();
    expect(screen.getByText("拉取仓库")).toBeTruthy();
    expect(screen.getByText("home")).toBeTruthy();
    const text = screen.getByTestId("git-output-text").textContent ?? "";
    // 完整输出（多行都在，不再只取首行 120 字符）
    expect(text).toContain("From origin/main");
    expect(text).toContain("Already up to date.");
  });

  it("空输出显示占位文案", () => {
    render(<GitOutputDialog req={{ ...req, summary: "" }} onClose={vi.fn()} />);
    expect(screen.getByTestId("git-output-text").textContent).toContain("（无输出）");
  });

  it("复制全部：写剪贴板并显示已复制反馈", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setup();
    fireEvent.click(screen.getByText("复制全部"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(req.summary));
    await waitFor(() => expect(screen.getByText("已复制")).toBeTruthy());
  });

  it("Esc 关闭（栈顶守卫交给 modal-stack，jsdom 下视为栈顶）", async () => {
    const { onClose } = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
