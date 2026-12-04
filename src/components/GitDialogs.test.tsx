import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GitLogDialog, type GitLogRequest } from "./GitLogDialog";
import { GitCommitDialog } from "./GitCommitDialog";
import { CommitPickerDialog } from "./CommitPickerDialog";

// api 夹具与 e2e/tauri-mock.ts 的 git 仓库预设同源：3 提交（新→旧）+ 三组状态 + 小 diff
vi.mock("@/lib/api", () => ({
  gitLog: vi.fn().mockResolvedValue([
    { hash: "ccc3333ccc", short: "ccc3333", author: "Mock", date_iso: "2026-12-03T12:00:00+08:00", subject: "c3: 领先上游一个提交", is_head: true, parents: "bbb2222bbb" },
    { hash: "bbb2222bbb", short: "bbb2222", author: "Mock", date_iso: "2026-12-02T11:00:00+08:00", subject: "c2: 重命名", is_head: false, parents: "aaa1111aaa" },
    { hash: "aaa1111aaa", short: "aaa1111", author: "Mock", date_iso: "2026-12-01T10:00:00+08:00", subject: "c1: 初始提交", is_head: false, parents: "" },
  ]),
  gitCommitChanges: vi.fn().mockImplementation((_dir: string, commit: string, againstWorktree: boolean) =>
    againstWorktree
      ? Promise.resolve([{ status: "M", path: "docs.md", old_path: null }])
      : commit.startsWith("bbb")
        ? Promise.resolve([
            { status: "R", path: "src/main.txt", old_path: "src/app.txt" },
            { status: "A", path: "docs.md", old_path: null },
          ])
        : Promise.resolve([{ status: "A", path: "src/new.txt", old_path: null }]),
  ),
  gitFileDiff: vi.fn().mockResolvedValue("diff --git a/docs.md b/docs.md\n--- a/docs.md\n+++ b/docs.md\n@@ -1 +1,2 @@\n docs v1\n+modified but unstaged\n"),
  gitStatusFull: vi.fn().mockResolvedValue([
    { index_status: "A", worktree_status: " ", path: "src/staged.txt", old_path: null },
    { index_status: " ", worktree_status: "M", path: "docs.md", old_path: null },
    { index_status: "?", worktree_status: "?", path: "untracked.txt", old_path: null },
  ]),
  gitStatusBrief: vi.fn().mockResolvedValue({ repo_root: "/mock", branch: "main", upstream: "origin/main", ahead: 1, behind: 0, dirty: 3 }),
  gitStage: vi.fn().mockResolvedValue(null),
  gitCommit: vi.fn().mockResolvedValue({ short: "ddd4444" }),
}));

import { gitStage, gitCommit } from "@/lib/api";

describe("GitCommitDialog（提交面板）", () => {
  it("渲染三组变更；无提交信息时提交禁用", async () => {
    const onCommitted = vi.fn();
    render(
      <GitCommitDialog dir="/repo" onCommitted={onCommitted} onOpenDiff={vi.fn()} onClose={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText("已暂存")).toBeTruthy());
    expect(screen.getByText("未暂存")).toBeTruthy();
    expect(screen.getByText("未跟踪")).toBeTruthy();
    // 已暂存 1 个文件（src/staged.txt）
    expect(screen.getByText("已暂存 1 个文件")).toBeTruthy();
    const commitBtn = screen.getByText(/提交 \(/) as HTMLButtonElement;
    expect(commitBtn.disabled).toBe(true);
    // 提交信息后按钮启用（已暂存 1 > 0）
    fireEvent.change(screen.getByPlaceholderText(/概述本次变更/), { target: { value: "msg" } });
    expect(commitBtn.disabled).toBe(false);
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it("勾选未暂存条目 = git_stage(dir, [path], false)；点提交走 git_commit", async () => {
    const onCommitted = vi.fn();
    render(
      <GitCommitDialog dir="/repo" onCommitted={onCommitted} onOpenDiff={vi.fn()} onClose={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText("docs.md")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("docs.md"));
    await waitFor(() => expect(gitStage).toHaveBeenCalledWith("/repo", ["docs.md"], false));
    fireEvent.change(screen.getByPlaceholderText(/概述本次变更/), { target: { value: "信息" } });
    fireEvent.click(screen.getByText(/提交 \(/));
    await waitFor(() => expect(gitCommit).toHaveBeenCalledWith("/repo", "信息"));
    await waitFor(() => expect(onCommitted).toHaveBeenCalledWith("ddd4444"));
  });

  it("未跟踪条目无 diff 预览（按钮禁用）", async () => {
    render(
      <GitCommitDialog dir="/repo" onCommitted={vi.fn()} onOpenDiff={vi.fn()} onClose={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText("untracked.txt")).toBeTruthy());
    const btn = screen.getByText("untracked.txt").closest("button") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
  it("最大化按钮与 Alt+Enter 切换窗口尺寸", async () => {
    render(
      <GitCommitDialog dir="/repo" onCommitted={vi.fn()} onOpenDiff={vi.fn()} onClose={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText("已暂存")).toBeTruthy());
    const box = () =>
      (screen.getByTestId("git-commit-maximize").closest("[data-git-commit]") as HTMLElement)
        .firstElementChild as HTMLElement;
    const before = box().style.width;
    fireEvent.click(screen.getByTestId("git-commit-maximize"));
    const mid = box().style.width;
    expect(mid).not.toBe(before);
    expect(mid).toContain("100vw");
    // Alt+Enter 再切回（F11 / mod+shift+F 同路；textarea 的 Ctrl+Enter 仍归提交）
    fireEvent.keyDown(window, { key: "Enter", altKey: true });
    expect(box().style.width).toBe(before);
  });
});

describe("GitLogDialog（日志面板）", () => {
  const req: GitLogRequest = { dir: "/repo" };

  it("渲染提交列表（新→旧，默认选中第一条）", async () => {
    render(<GitLogDialog req={req} onOpenDiff={vi.fn()} onClose={vi.fn()} />);
    const c3 = await screen.findByTitle("ccc3333 c3: 领先上游一个提交");
    expect(c3).toBeTruthy();
    expect(screen.getByTitle("bbb2222 c2: 重命名")).toBeTruthy();
    expect(screen.getByTitle("aaa1111 c1: 初始提交")).toBeTruthy();
  });

  it("F11 / 最大化按钮切换窗口尺寸", async () => {
    render(<GitLogDialog req={req} onOpenDiff={vi.fn()} onClose={vi.fn()} />);
    await screen.findByTitle("ccc3333 c3: 领先上游一个提交");
    const box = () =>
      (screen.getByTestId("git-log-maximize").closest("[data-git-log]") as HTMLElement)
        .firstElementChild as HTMLElement;
    const before = box().style.width;
    fireEvent.keyDown(window, { key: "F11" });
    expect(box().style.width).not.toBe(before);
    fireEvent.click(screen.getByTestId("git-log-maximize"));
    expect(box().style.width).toBe(before);
  });
});

describe("CommitPickerDialog（提交选择器）", () => {
  it("双列模式：基线/目标列 + 工作区默认选中，比较回调 (HEAD, null)", async () => {
    const onPickPair = vi.fn();
    render(
      <CommitPickerDialog
        dir="/repo"
        fileName="a.txt"
        pair
        onPickPair={onPickPair}
        onClose={vi.fn()}
      />,
    );
    await screen.findByText("基线 commit");
    expect(screen.getByText("目标 commit")).toBeTruthy();
    expect(screen.getByText("工作区（当前内容）")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "比较" }));
    await waitFor(() =>
      expect(onPickPair).toHaveBeenCalledWith(
        expect.objectContaining({ short: "ccc3333" }),
        null,
      ),
    );
  });

  it("单选模式：确定回调选中提交", async () => {
    const onPick = vi.fn();
    render(<CommitPickerDialog dir="/repo" onPick={onPick} onClose={vi.fn()} />);
    await screen.findByText(/选中提交后将列出/);
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ short: "ccc3333" })),
    );
  });
});
