import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GitView } from "./GitView";
import type { GitViewHost } from "@/hooks/useGitRepo";

// api 夹具与 e2e/tauri-mock.ts 的 git 仓库预设同源：3 提交（新→旧）+ 三组状态 + 小 diff
// vi.mock 工厂会被提升到文件顶部：工厂里引用的夹具必须同样经 vi.hoisted 提升
const { LOG } = vi.hoisted(() => ({
  LOG: [
    { hash: "ccc3333ccc3333ccc3333ccc3333ccc3333ccc33", short: "ccc3333", author: "Mock", date_iso: "2026-12-03T12:00:00+08:00", subject: "c3: 领先上游一个提交", is_head: true, parents: "bbb2222bbb2222bbb2222bbb2222bbb2222bbb22" },
    { hash: "bbb2222bbb2222bbb2222bbb2222bbb2222bbb22", short: "bbb2222", author: "Mock", date_iso: "2026-12-02T11:00:00+08:00", subject: "c2: 重命名 app.txt→main.txt 并追加一行", is_head: false, parents: "aaa1111aaa1111aaa1111aaa1111aaa1111aaa11" },
    { hash: "aaa1111aaa1111aaa1111aaa1111aaa1111aaa11", short: "aaa1111", author: "Mock", date_iso: "2026-12-01T10:00:00+08:00", subject: "c1: 初始提交", is_head: false, parents: "" },
  ],
}));

const REPO_INFO = {
  repo_root: "/mock/home",
  branch: "main",
  upstream: "origin/main",
  upstream_short: "bbb2222",
  ahead: 1,
  behind: 0,
  dirty: 3,
  remote_name: "origin",
  remote_url: "git@github.com:cangyunye/R-Dir.git",
  last_fetch_ms: null,
  branches: [
    { name: "main", current: true, upstream: "origin/main", ahead: 1, behind: 0, gone: false, last_hash: "ccc3333", last_subject: "c3: 领先上游一个提交" },
    { name: "feature/x", current: false, upstream: null, ahead: 0, behind: 0, gone: false, last_hash: "bbb2222", last_subject: "c2: 重命名" },
  ],
  tags: [{ name: "v1.0", short: "aaa1111" }],
  pending: [LOG[0]],
};

vi.mock("@/lib/api", () => ({
  gitRepoInfo: vi.fn(),
  gitLog: vi.fn().mockResolvedValue(LOG),
  gitCommitChanges: vi.fn().mockImplementation((_dir: string, commit: string) =>
    commit.startsWith("bbb")
      ? Promise.resolve([
          { status: "R", path: "src/main.txt", old_path: "src/app.txt" },
          { status: "A", path: "docs.md", old_path: null },
        ])
      : Promise.resolve([{ status: "A", path: "src/new.txt", old_path: null }]),
  ),
  gitNumstat: vi.fn().mockImplementation((_dir: string, opts?: { commit?: string }) =>
    opts?.commit
      ? Promise.resolve([
          { path: "src/main.txt", additions: 1, deletions: 0 },
          { path: "docs.md", additions: 0, deletions: 0 },
        ])
      : Promise.resolve([{ path: "docs.md", additions: 1, deletions: 0 }]),
  ),
  gitFileDiff: vi.fn().mockResolvedValue(
    "diff --git a/docs.md b/docs.md\nindex 1..2 100644\n--- a/docs.md\n+++ b/docs.md\n@@ -1 +1,2 @@\n docs v1\n+modified but unstaged\n",
  ),
  gitUntrackedDiff: vi.fn().mockResolvedValue(
    "diff --git a/untracked.txt b/untracked.txt\nnew file mode 100644\nindex 0000000..e69de29\n--- /dev/null\n+++ b/untracked.txt\n@@ -0,0 +1 @@\n+hello\n",
  ),
  gitStatusFull: vi.fn().mockResolvedValue([
    { index_status: "A", worktree_status: " ", path: "src/staged.txt", old_path: null },
    { index_status: " ", worktree_status: "M", path: "docs.md", old_path: null },
    { index_status: "?", worktree_status: "?", path: "untracked.txt", old_path: null },
  ]),
  gitStage: vi.fn().mockResolvedValue(null),
  gitCommit: vi.fn().mockResolvedValue({ short: "ddd4444" }),
  gitCreateBranch: vi.fn().mockResolvedValue(null),
  gitFetch: vi.fn().mockResolvedValue(""),
  gitPull: vi.fn().mockResolvedValue(""),
  gitPush: vi.fn().mockResolvedValue(""),
  gitCheckoutBranch: vi.fn().mockResolvedValue(undefined),
}));

import {
  gitCommit,
  gitCreateBranch,
  gitFileDiff,
  gitPush,
  gitRepoInfo,
  gitStage,
  gitStatusFull,
  gitUntrackedDiff,
} from "@/lib/api";

const makeHost = (over: Partial<GitViewHost> = {}): GitViewHost => ({
  workspaceChanged: vi.fn(),
  checkout: vi.fn().mockResolvedValue(true),
  runNet: vi.fn(async (_title: string, _dir: string, run: (id: string) => Promise<string>) => run("id-1")),
  reportError: vi.fn(),
  ...over,
});

const textOf = (el: Element | null): string => el?.textContent ?? "";
const statusRow = (path: string) => document.querySelector(`[data-git-status-row="${path}"]`) as HTMLElement;
/** 行内「选中」按钮：整行只有文件名区域负责选中，行首勾选框负责暂存 */
const selectBtn = (path: string) => statusRow(path).querySelector("button[aria-pressed]") as HTMLElement;
const commitRow = (short: string) => document.querySelector(`[data-git-commit-row="${short}"]`) as HTMLElement;
/** 等更改列表渲染出该文件行（diff 标题栏也带文件名，不用文本查询定位行） */
const awaitStatusRow = async (path: string) => {
  await waitFor(() => expect(statusRow(path)).toBeTruthy());
  return statusRow(path);
};
/** 等该文件行成为选中项（聚焦效果在列表渲染后的 passive effect 里才落地） */
const awaitSelectedRow = async (path: string) => {
  await waitFor(() => expect(statusRow(path)?.dataset.selected).toBe("true"));
  return statusRow(path);
};
/** diff 行（增删标记与代码分属两个元素，按行取文本） */
const diffRows = () => Array.from(document.querySelectorAll(".diff-row")) as HTMLElement[];
/** 等时间线渲染出该提交行（列表加载后选中行 / 详情才稳定） */
const awaitCommitRow = async (short: string) => {
  await waitFor(() => expect(commitRow(short)).toBeTruthy());
  return commitRow(short);
};
const commitButton = () => screen.getByRole("button", { name: "提交到 main" }) as HTMLButtonElement;

beforeEach(() => {
  vi.mocked(gitRepoInfo).mockResolvedValue(REPO_INFO);
  // jsdom 没有 ResizeObserver：GitView 用它量窗格宽度定布局档位
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GitView · 更改页（取代原 GitCommitDialog）", () => {
  it("已暂存 / 未暂存两组 + 行数；首项自动选中并取其 diff", async () => {
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    expect(await screen.findByText("已暂存")).toBeTruthy();
    expect(screen.getByText("未暂存")).toBeTruthy();
    expect(screen.getByText("已暂存 1 个文件，另有 2 个未暂存")).toBeTruthy();
    // 头部：分支切换触发器 + 仓库名
    expect(textOf(document.querySelector("[data-git-branch-trigger]"))).toBe("main");
    expect(document.querySelector("[data-git-view]")?.getAttribute("data-git-root")).toBe("/mock/home");
    await waitFor(() => expect(gitFileDiff).toHaveBeenCalledWith("/mock/home", "HEAD", undefined, "src/staged.txt"));
    // docs.md 行：+1（numstat），位于未暂存组
    expect(within(statusRow("docs.md")).getByText("+1")).toBeTruthy();
    expect(statusRow("docs.md")?.dataset.selected).toBe("false");
    expect(statusRow("src/staged.txt")?.dataset.selected).toBe("true");
  });

  it("勾选未暂存条目 = git_stage(root, [path], false) 后重拉；组级「全部暂存」带未跟踪", async () => {
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    await screen.findByText("docs.md");
    fireEvent.click(within(statusRow("docs.md")).getByRole("checkbox"));
    await waitFor(() => expect(gitStage).toHaveBeenCalledWith("/mock/home", ["docs.md"], false));
    // 暂存后重拉状态（首次 1 次 + 暂存后 1 次）
    await waitFor(() => expect(gitStatusFull).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByText("全部暂存"));
    await waitFor(() =>
      expect(gitStage).toHaveBeenCalledWith("/mock/home", ["docs.md", "untracked.txt"], false),
    );
    // 已暂存组的「全部取消」只退已暂存路径（不捎带未跟踪——restore --staged 对其报错）
    fireEvent.click(screen.getByText("全部取消"));
    await waitFor(() => expect(gitStage).toHaveBeenCalledWith("/mock/home", ["src/staged.txt"], true));
  });

  it("未跟踪文件走 --no-index 整文件新增 diff；点选后展示增行", async () => {
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    await awaitStatusRow("untracked.txt");
    fireEvent.click(selectBtn("untracked.txt"));
    await waitFor(() => expect(gitUntrackedDiff).toHaveBeenCalledWith("/mock/home", "untracked.txt"));
    await waitFor(() => expect(diffRows().length).toBeGreaterThan(0));
    expect(diffRows().map((r) => `${r.dataset.kind}:${r.querySelector(".diff-sign")?.textContent}${r.querySelector(".diff-code")?.textContent}`)).toEqual([
      "add:+hello",
    ]);
    expect(document.querySelector(".diff-hunk")?.textContent).toContain("@@ -0,0 +1 @@");
    // 未跟踪文件不在 numstat 里（二进制标记兜底），不显示行数
    expect(statusRow("untracked.txt").querySelector("[data-s]")?.getAttribute("data-s")).toBe("?");
  });

  it("填说明后提交 → git_commit + 成功通知（带「查看历史」动作）→ 通知宿主刷新窗格", async () => {
    const host = makeHost();
    render(<GitView root="/mock/home" refreshKey={0} host={host} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    // 无说明时提交禁用；已暂存 1 > 0
    expect(commitButton().disabled).toBe(true);
    expect(screen.getByText("0/72")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("简要描述这次更改…"), { target: { value: "信息" } });
    expect(commitButton().disabled).toBe(false);
    fireEvent.click(commitButton());
    await waitFor(() => expect(gitCommit).toHaveBeenCalledWith("/mock/home", "信息"));
    await waitFor(() => expect(host.workspaceChanged).toHaveBeenCalledWith("/mock/home"));
    const toast = document.querySelector('[data-git-toast="success"]') as HTMLElement;
    await waitFor(() => expect(textOf(toast)).toContain("ddd4444"));
    fireEvent.click(within(toast).getByText("查看历史"));
    // 通知的动作切到历史页
    expect(await screen.findByRole("heading", { name: "历史" })).toBeTruthy();
  });

  it("没有已暂存文件：按钮文案改为「暂存文件后提交」、提示先勾选，填了说明也不能提交", async () => {
    vi.mocked(gitStatusFull).mockResolvedValueOnce([
      { index_status: " ", worktree_status: "M", path: "docs.md", old_path: null },
    ]);
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    await awaitStatusRow("docs.md");
    expect(screen.getByText("先勾选要提交的文件")).toBeTruthy();
    expect(screen.getByText("暂存文件后提交")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("简要描述这次更改…"), { target: { value: "信息" } });
    expect(screen.getByText("暂存文件后提交").closest("button")?.hasAttribute("disabled")).toBe(true);
    expect(gitCommit).not.toHaveBeenCalled();
    // 等 diff 取回，避免用例结束后还有未 settle 的状态更新
    await waitFor(() => expect(gitFileDiff).toHaveBeenCalledWith("/mock/home", "HEAD", undefined, "docs.md"));
  });

  it("提交说明超长按字符截断（maxLength=72），Ctrl+Enter 提交", async () => {
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    const input = screen.getByPlaceholderText("简要描述这次更改…") as HTMLTextAreaElement;
    expect(input.maxLength).toBe(72);
    fireEvent.change(input, { target: { value: "键盘提交" } });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(gitCommit).toHaveBeenCalledWith("/mock/home", "键盘提交"));
  });

  it("提交失败：错误留底到宿主 + 错误通知，不清空说明", async () => {
    vi.mocked(gitCommit).mockRejectedValueOnce("GIT_ERR|nothing to commit");
    const host = makeHost();
    render(<GitView root="/mock/home" refreshKey={0} host={host} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    fireEvent.change(screen.getByPlaceholderText("简要描述这次更改…"), { target: { value: "信息" } });
    fireEvent.click(commitButton());
    await waitFor(() => expect(host.reportError).toHaveBeenCalledWith("GIT_ERR|nothing to commit"));
    await waitFor(() =>
      expect(textOf(document.querySelector('[data-git-toast="error"]'))).toContain("nothing to commit"),
    );
    expect((screen.getByPlaceholderText("简要描述这次更改…") as HTMLTextAreaElement).value).toBe("信息");
  });

  it("focus 命中右键的文件：切到更改页并选中该行", async () => {
    render(<GitView root="/mock/home" refreshKey={0} initialView="history" focus="/mock/home/docs.md" host={makeHost()} onExit={vi.fn()} />);
    // 初始在历史页：聚焦命中后切到更改页并选中
    expect(await screen.findByRole("heading", { name: "历史" })).toBeTruthy();
    await awaitSelectedRow("docs.md");
    expect(screen.getByRole("heading", { name: "更改" })).toBeTruthy();
    expect(document.querySelector('[data-git-toast="info"]')).toBeNull();
  });

  it("focus 用仓库根相对路径同样命中", async () => {
    render(<GitView root="/mock/home" refreshKey={0} focus="docs.md" host={makeHost()} onExit={vi.fn()} />);
    await awaitSelectedRow("docs.md");
  });

  it("视图开着时再次聚焦同一文件（focus 字符串不变、focusKey 变化）→ 重新选中", async () => {
    const host = makeHost();
    const ui = (focusKey?: number) => (
      <GitView root="/mock/home" refreshKey={0} focus="/mock/home/docs.md" focusKey={focusKey} host={host} onExit={vi.fn()} />
    );
    const { rerender } = render(ui(1));
    await awaitSelectedRow("docs.md");
    // 用户点到了别的文件；随后又从该文件右键「Git 提交…」
    fireEvent.click(selectBtn("src/staged.txt"));
    expect(statusRow("src/staged.txt").dataset.selected).toBe("true");
    rerender(ui(2));
    await awaitSelectedRow("docs.md");
  });

  it("已开着的视图被再次导航：initialView 变化 → 跟随切换（地址栏 git://…?view= / 芯片 → 历史）", async () => {
    const host = makeHost();
    const ui = (initialView: "changes" | "history") => (
      <GitView root="/mock/home" refreshKey={0} initialView={initialView} host={host} onExit={vi.fn()} />
    );
    const { rerender } = render(ui("changes"));
    await screen.findByText("已暂存");
    rerender(ui("history"));
    await awaitCommitRow("ccc3333");
    expect(screen.getByRole("heading", { name: "历史" })).toBeTruthy();
    rerender(ui("changes"));
    expect(await screen.findByRole("heading", { name: "更改" })).toBeTruthy();
    expect(await awaitStatusRow("docs.md")).toBeTruthy();
  });

  it("focus 未命中（该文件没有未提交更改）：信息通知", async () => {
    render(<GitView root="/mock/home" refreshKey={0} focus="/mock/home/clean.txt" host={makeHost()} onExit={vi.fn()} />);
    await waitFor(() =>
      expect(textOf(document.querySelector('[data-git-toast="info"]'))).toContain("clean.txt"),
    );
  });
});

describe("GitView · 历史页", () => {
  it("时间线：HEAD / 当前分支 / 远端 / 其它分支 / 标签标记；详情含短 hash、变更文件、根提交父标注", async () => {
    render(<GitView root="/mock/home" refreshKey={0} initialView="history" host={makeHost()} onExit={vi.fn()} />);
    const head = await awaitCommitRow("ccc3333");
    expect(head.dataset.selected).toBe("true");
    expect(within(head).getByText("c3: 领先上游一个提交")).toBeTruthy();
    expect(within(head).getByText("HEAD")).toBeTruthy();
    expect(within(head).getByText("main")).toBeTruthy();
    // 上游 origin/main 指向 bbb2222 → 远端标签；feature/x 分支顶端也在 bbb2222
    expect(within(commitRow("bbb2222")).getByText("origin/main")).toBeTruthy();
    expect(within(commitRow("bbb2222")).getByText("feature/x")).toBeTruthy();
    expect(within(commitRow("aaa1111")).getByText("v1.0")).toBeTruthy();
    // 详情：ccc3333 的变更文件（行内显示文件名 + 目录，title 带完整路径）
    await waitFor(() => expect(document.querySelector('[data-git-change-row="src/new.txt"]')).toBeTruthy());
    expect(screen.getByText("ccc3333ccc3333ccc3333ccc3333ccc3333ccc33")).toBeTruthy();
    // 切到根提交：父提交标注
    fireEvent.click(commitRow("aaa1111"));
    expect(await screen.findByText("无（根提交）")).toBeTruthy();
    expect(commitRow("aaa1111").dataset.selected).toBe("true");
  });

  it("点标签：切历史页并按标签名筛选、选中对应提交", async () => {
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    fireEvent.click(screen.getByText("v1.0"));
    await waitFor(() => expect(commitRow("aaa1111")?.dataset.selected).toBe("true"));
    expect(screen.getByRole("heading", { name: "历史" })).toBeTruthy();
    expect(screen.getByPlaceholderText("筛选提交、作者或哈希…")).toHaveProperty("value", "v1.0");
  });

  it("落后远端时顶部有待拉取行，点「拉取」经宿主网络任务执行并提示完成", async () => {
    vi.mocked(gitRepoInfo).mockResolvedValueOnce({ ...REPO_INFO, ahead: 0, behind: 2 });
    const runNet = vi.fn(async (_t: string, _d: string, run: (id: string) => Promise<string>) => run("id-2"));
    const host = makeHost({ runNet });
    render(<GitView root="/mock/home" refreshKey={0} initialView="history" host={host} onExit={vi.fn()} />);
    const pending = await screen.findByText("远端有 2 个新提交待拉取");
    fireEvent.click(within(pending.closest(".remote-pending") as HTMLElement).getByText("拉取"));
    await waitFor(() => expect(runNet).toHaveBeenCalledWith("拉取仓库", "/mock/home", expect.any(Function)));
    expect(await screen.findByText("拉取完成")).toBeTruthy();
    expect(host.workspaceChanged).toHaveBeenCalledWith("/mock/home");
  });

  it("无上游分支时拉取只给提示，不发命令", async () => {
    vi.mocked(gitRepoInfo).mockResolvedValue({ ...REPO_INFO, upstream: null, upstream_short: null });
    const runNet = vi.fn();
    render(<GitView root="/mock/home" refreshKey={0} initialView="history" host={makeHost({ runNet })} onExit={vi.fn()} />);
    await awaitCommitRow("ccc3333");
    fireEvent.click(document.querySelector("[data-git-pull]") as HTMLElement);
    expect(await screen.findByText("当前分支还没有上游分支，先推送一次即可建立关联")).toBeTruthy();
    expect(runNet).not.toHaveBeenCalled();
  });
});

describe("GitView · 分支与推送", () => {
  const openBranchDialog = async () => {
    fireEvent.click(document.querySelector("[data-git-new-branch]") as HTMLElement);
    return (await waitFor(() => {
      const dialog = document.querySelector("[data-git-branch-dialog]") as HTMLElement | null;
      if (!dialog) throw new Error("dialog not open");
      return dialog;
    })) as HTMLElement;
  };

  it("新建分支：非法名就地报错；合法名 → git_create_branch（去空白）+ 已切换通知 + 刷新窗格", async () => {
    const host = makeHost();
    render(<GitView root="/mock/home" refreshKey={0} host={host} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    const dialog = await openBranchDialog();
    const input = within(dialog).getByLabelText("分支名称");
    fireEvent.change(input, { target: { value: "bad..name" } });
    fireEvent.click(within(dialog).getByText("创建并切换"));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("分支名不合法");
    expect(gitCreateBranch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: " feat/new " } });
    fireEvent.click(within(dialog).getByText("创建并切换"));
    await waitFor(() => expect(gitCreateBranch).toHaveBeenCalledWith("/mock/home", "feat/new"));
    await waitFor(() => expect(host.workspaceChanged).toHaveBeenCalledWith("/mock/home"));
    await waitFor(() => expect(document.querySelector("[data-git-branch-dialog]")).toBeNull());
    expect(await screen.findByText("已创建并切换到 feat/new")).toBeTruthy();
  });

  it("重名分支：前端即时报错，不发命令", async () => {
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    const dialog = await openBranchDialog();
    fireEvent.change(within(dialog).getByLabelText("分支名称"), { target: { value: "feature/x" } });
    fireEvent.click(within(dialog).getByText("创建并切换"));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("已存在同名分支");
    expect(gitCreateBranch).not.toHaveBeenCalled();
  });

  it("Push：先弹待推送清单，确认后经宿主执行；无上游分支的首推带 setUpstream", async () => {
    vi.mocked(gitRepoInfo).mockResolvedValue({ ...REPO_INFO, upstream: null, upstream_short: null });
    const runNet = vi.fn(async (_t: string, _d: string, run: (id: string) => Promise<string>) => run("id-3"));
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost({ runNet })} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    // 头部 Push 按钮可点（领先 1），计数徽标在按钮内
    const pushBtn = document.querySelector("[data-git-push]") as HTMLButtonElement;
    expect(pushBtn.tagName).toBe("BUTTON");
    expect(pushBtn.disabled).toBe(false);
    expect(textOf(pushBtn.querySelector("[data-git-ahead]"))).toBe("1");
    fireEvent.click(pushBtn);
    const confirm = document.querySelector("[data-git-push-confirm]") as HTMLElement;
    expect(within(confirm).getByText("推送到 origin/main")).toBeTruthy();
    expect(within(confirm).getByText("c3: 领先上游一个提交")).toBeTruthy();
    expect(within(confirm).getByText("这是该分支的首次推送，完成后会自动建立上游关联。")).toBeTruthy();
    fireEvent.click(within(confirm).getByText("推送 1 个提交并关联上游"));
    await waitFor(() => expect(gitPush).toHaveBeenCalledWith("/mock/home", "id-3", true));
    expect(await screen.findByText("已推送 1 个提交，并关联 origin/main")).toBeTruthy();
  });

  it("有上游时普通推送不带 setUpstream；远端有未拉取提交则拒绝（不假装成功）", async () => {
    const runNet = vi.fn(async (_t: string, _d: string, run: (id: string) => Promise<string>) => run("id-4"));
    const { unmount } = render(<GitView root="/mock/home" refreshKey={0} host={makeHost({ runNet })} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    fireEvent.click(document.querySelector("[data-git-push]") as HTMLElement);
    const confirm = document.querySelector("[data-git-push-confirm]") as HTMLElement;
    fireEvent.click(within(confirm).getByText("推送 1 个提交"));
    await waitFor(() => expect(gitPush).toHaveBeenCalledWith("/mock/home", "id-4", false));
    expect(await screen.findByText("已推送 1 个提交到 origin/main")).toBeTruthy();
    unmount();

    vi.mocked(gitRepoInfo).mockResolvedValue({ ...REPO_INFO, ahead: 1, behind: 1 });
    const runNet2 = vi.fn();
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost({ runNet: runNet2 })} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    fireEvent.click(document.querySelector("[data-git-push]") as HTMLElement);
    const confirm2 = document.querySelector("[data-git-push-confirm]") as HTMLElement;
    fireEvent.click(within(confirm2).getByText("推送 1 个提交"));
    expect(await screen.findByText("远端还有未拉取的提交，请先拉取再推送")).toBeTruthy();
    expect(runNet2).not.toHaveBeenCalled();
  });

  it("侧栏点其它分支 → 宿主确认切换（取消则不动）", async () => {
    const checkout = vi.fn().mockResolvedValue(false);
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost({ checkout })} onExit={vi.fn()} />);
    await screen.findByText("已暂存");
    fireEvent.click(document.querySelector('[data-git-side-branch="feature/x"]') as HTMLElement);
    await waitFor(() => expect(checkout).toHaveBeenCalledWith("/mock/home", "feature/x"));
    expect(screen.queryByText("已切换到 feature/x")).toBeNull();
  });

  it("头部返回按钮 → onExit", async () => {
    const onExit = vi.fn();
    render(<GitView root="/mock/home" refreshKey={0} host={makeHost()} onExit={onExit} />);
    await screen.findByText("已暂存");
    fireEvent.click(screen.getByRole("button", { name: "返回文件列表" }));
    expect(onExit).toHaveBeenCalled();
  });

  it("非仓库：整页错误态 + 返回文件列表", async () => {
    vi.mocked(gitRepoInfo).mockResolvedValue(null);
    const onExit = vi.fn();
    render(<GitView root="/mock/elsewhere" refreshKey={0} host={makeHost()} onExit={onExit} />);
    expect(await screen.findByText("不是 Git 仓库")).toBeTruthy();
    expect(document.querySelector("[data-git-view-error]")?.textContent).toContain("无法打开 Git 视图");
    fireEvent.click(screen.getByRole("button", { name: "返回文件列表" }));
    expect(onExit).toHaveBeenCalled();
  });
});
