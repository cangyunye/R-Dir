import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** git 仓库预设注入（tauri-mock 里 __RDIR_MOCK_GIT_REPO__ 读 window 旗标） */
async function withGitRepo(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__RDIR_MOCK_GIT_REPO__ = true;
  });
}

/** 追加工作区状态条目（文件右键 → Git 提交… 的聚焦用例：让 HOME/Notes.txt 有未暂存修改） */
async function withDirtyNotes(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__RDIR_MOCK_GIT_STATUS_EXTRA__ = [
      { index_status: " ", worktree_status: "M", path: "Notes.txt", old_path: null },
    ];
  });
}

type GitOp = { cmd: string; args: Record<string, unknown> };

/** 读 mock 记录的 git 写操作 */
const gitOpsOf = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __RDIR_E2E_MOCK__: { gitOps: GitOp[] };
        }
      ).__RDIR_E2E_MOCK__.gitOps,
  );

/** 读 mock 记录的分支切换 */
const gitCheckoutsOf = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __RDIR_E2E_MOCK__: { gitCheckouts: { dir: string; branch: string }[] };
        }
      ).__RDIR_E2E_MOCK__.gitCheckouts,
  );

/** 空白右键 → 展开 Git 子菜单 */
async function openRepoGitMenu(page: import("@playwright/test").Page) {
  const body = page.locator("[data-filelist-body]");
  const box = (await body.boundingBox())!;
  await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
  const menu = page.locator('[data-slot="context-menu-content"]');
  await menu.getByText("Git", { exact: true }).click();
  return menu;
}

/**
 * Git 集成面板：
 * - v0.54：非 git 仓库右键无「Git」组；详情行 git 角标；文件右键四动作；
 *   「与提交比较…」提交选择器 → 日志面板 → TextDiffDialog；拉取输出窗口；
 * - v0.66：仓库级日志 / 提交改走 `git://` 窗格内的 Git 视图（侧栏 + 头部 +
 *   更改 / 历史双视图），文件右键补「Git 提交…」并聚焦到该文件的更改。
 */
test.describe("Git 集成面板", () => {
  test("非仓库：文件与空白右键均无 Git 组；地址栏 git:// 提示不是仓库", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // 详情行无行首 git 状态列/角标（v0.71 起整个移除，非仓库与仓库布局一致）
    await expect(page.locator('[data-git-badge]')).toHaveCount(0);
    await expect(page.locator('[data-git-col]')).toHaveCount(0);

    const menu = page.locator('[data-slot="context-menu-content"]');
    // 文件右键
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText("恢复 HEAD 版本");
    await expect(menu).not.toContainText("Git 提交…");
    await page.keyboard.press("Escape");
    // 空白右键
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText("Git 日志");

    // 地址栏 git:// 写法：仓库校验不通过 → 状态栏红字提示（showError），窗格仍是文件列表
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill(`git://${HOME}`);
    await input.press("Enter");
    await expect(page.locator("[data-statusbar]")).toContainText(`不是 Git 仓库：${HOME}`);
    await expect(page.locator("[data-git-view]")).toHaveCount(0);
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  });

  test("详情列表：仓库内同样不渲染行首 git 状态列/角标；顶栏 Git 按钮与 mod+shift+g 直达 Git 视图更改页", async ({
    page,
  }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // v0.71：行首状态列整体移除（仓库内也不插列、不出角标），进出仓库不再回流
    await expect(page.locator("[data-git-col]")).toHaveCount(0);
    await expect(page.locator("[data-git-badge]")).toHaveCount(0);

    // 顶栏 Git 图标按钮 → 当前目录 Git 视图（更改页）
    const gitBtn = page.getByTestId("git-app-toggle");
    await expect(gitBtn).toBeVisible();
    await gitBtn.click();
    const view = page.locator("[data-git-view]");
    await expect(view).toBeVisible();
    await expect(view.locator('[data-git-status-row="docs.md"]')).toBeVisible();

    // 重新载入回到文件列表，再用快捷键 mod+shift+g 打开（等价入口）
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await page.keyboard.press(`${MOD}+Shift+G`);
    await expect(page.locator("[data-git-view]")).toBeVisible();
    await expect(page.locator('[data-git-status-row="docs.md"]')).toBeVisible();
  });

  test("仓库：空白右键 Git 组 → Git 日志 → Git 视图历史页；地址栏 git://；返回文件列表", async ({
    page,
  }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // 空白右键 → 展开 Git 组
    const menu = await openRepoGitMenu(page);
    await expect(menu.getByText("Git 日志")).toBeVisible();
    await expect(menu.getByText("与提交比较…")).toBeVisible();
    await expect(menu.getByText("拉取仓库")).toBeVisible();
    await expect(menu.getByText("推送到远端")).toBeVisible();
    await expect(menu.getByText("Git 提交…")).toBeVisible();
    // 分支列表在组尾（main 当前打勾置灰）
    await expect(menu.getByText("feature/x")).toBeVisible();

    // Git 日志 → 当前窗格就地转成 Git 视图（历史页），不再弹日志对话框
    await menu.getByText("Git 日志").click();
    const view = page.locator("[data-git-view]");
    await expect(view).toBeVisible();
    await expect(view).toHaveAttribute("data-git-root", HOME);
    await expect(view).toHaveAttribute("data-narrow", "false");
    await expect(page.locator("[data-git-log]")).toHaveCount(0);
    // 侧栏：仓库卡 + 更改 / 历史导航（历史为当前页）+ 分支 + 远端 + 标签
    await expect(view.locator('[data-git-nav="history"]')).toHaveAttribute("aria-current", "page");
    await expect(view.locator('[data-git-side-branch="main"]')).toHaveAttribute("aria-current", "true");
    await expect(view.locator('[data-git-side-branch="feature/x"]')).toBeVisible();
    await expect(view.locator('[data-git-tag="v1.0"]')).toBeVisible();
    await expect(view.locator("[data-git-remote-section]")).toContainText("origin");
    // 提交列表新→旧，HEAD 徽章在 c3；详情含完整 hash
    await expect(view.locator('[data-git-commit-row="ccc3333"]')).toBeVisible();
    await expect(view.locator('[data-git-commit-row="bbb2222"]')).toBeVisible();
    await expect(view.locator('[data-git-commit-row="aaa1111"]')).toBeVisible();
    await expect(view.locator('[data-git-commit-row="ccc3333"]')).toContainText("HEAD");
    await expect(view.locator("[data-git-history-detail]")).toContainText(
      "ccc3333ccc3333ccc3333ccc3333ccc3333ccc33",
    );
    // 头部：分支触发器 + 领先计数徽标 + 返回按钮
    await expect(view.locator("[data-git-branch-trigger]")).toContainText("main");
    await expect(view.locator("[data-git-ahead]")).toHaveText("1");

    // 页签标题 / 地址栏走 git:// 写法（窗格真实路径仍是仓库目录）
    await expect(page.locator('[data-tab-idx="0"]')).toContainText("home · Git");
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await expect(input).toHaveValue(`git://${HOME}?view=history`);
    await input.press("Escape");

    // 地址栏切到更改页
    await page.keyboard.press(`${MOD}+l`);
    await input.fill(`git://${HOME}`);
    await input.press("Enter");
    await expect(view.locator('[data-git-nav="changes"]')).toHaveAttribute("aria-current", "page");
    // 已开着 Git 视图：复用同一窗格（不新增页签、不开第二个视图）
    await expect(page.locator("[data-git-view]")).toHaveCount(1);
    await expect(page.locator("[data-tab-idx]")).toHaveCount(1);

    // 返回文件列表 → 回到进入前的目录；前进逐步恢复（换子视图是一次显式导航：
    // 先回到历史页，再前进一步回到地址栏切过去的更改页）
    await view.locator("[data-git-exit]").click();
    await expect(view).toHaveCount(0);
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    await expect(page.locator('[data-tab-idx="0"]')).toContainText("home");
    const forward = page.getByRole("button", { name: "前进" });
    await forward.click();
    await expect(view).toBeVisible();
    await expect(view.locator('[data-git-nav="history"]')).toHaveAttribute("aria-current", "page");
    await forward.click();
    await expect(view.locator('[data-git-nav="changes"]')).toHaveAttribute("aria-current", "page");
  });

  test("状态栏芯片 → Git 视图历史页：切提交 → 变更文件 → 内嵌 diff；左栏宽度稳定", async ({
    page,
  }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator("[data-git-chip]")).toBeVisible();
    // 芯片带领先计数（↑1）
    await expect(page.locator("[data-git-chip] [data-git-ahead]")).toHaveText("↑1");
    await page.locator("[data-git-chip]").click();
    const view = page.locator("[data-git-view]");
    await expect(view.locator('[data-git-commit-row="ccc3333"]')).toBeVisible();
    await expect(view.locator('[data-git-nav="history"]')).toHaveAttribute("aria-current", "page");

    const left = view.locator(".git-list-pane");
    const right = view.locator(".git-detail-pane");
    const w0 = await left.evaluate((el) => el.getBoundingClientRect().width);
    // 选中长主题提交（mock c2 主题最长）→ 左栏宽度不得被右栏内容挤压
    await view.locator('[data-git-commit-row="bbb2222"]').click();
    const detail = view.locator("[data-git-history-detail]");
    await expect(detail.locator('[data-git-change-row="src/main.txt"]')).toBeVisible();
    await expect(detail.locator('[data-git-change-row="docs.md"]')).toBeVisible();
    // 重命名行：行内显示新名，title 带旧路径 → 新路径
    await expect(detail.locator('[data-git-change-row="src/main.txt"]')).toHaveAttribute(
      "title",
      "src/app.txt → src/main.txt",
    );
    const w1 = await left.evaluate((el) => el.getBoundingClientRect().width);
    const rw = await right.evaluate((el) => el.getBoundingClientRect().width);
    expect(Math.abs(w1 - w0)).toBeLessThan(2);
    expect(w1).toBeGreaterThan(0);
    expect(rw).toBeGreaterThan(0);
    // 选中的提交行高亮
    await expect(view.locator('[data-git-commit-row="bbb2222"]')).toHaveAttribute("data-selected", "true");

    // 点变更文件 → 右栏内嵌 diff（不弹 TextDiffDialog）
    await detail.locator('[data-git-change-row="docs.md"]').click();
    await expect(detail.locator(".diff-row")).not.toHaveCount(0);
    await expect(detail).toContainText("+modified but unstaged");
    await expect(page.locator("[data-text-diff]")).toHaveCount(0);

    // 标签跳转：点 v1.0 → 选中对应提交 + 筛选框填入标签名
    await view.locator('[data-git-tag="v1.0"]').click();
    await expect(view.locator('[data-git-commit-row="aaa1111"]')).toHaveAttribute("data-selected", "true");
    await expect(view.locator(".git-list-pane [data-git-filter]")).toHaveValue("v1.0");
  });

  test("空白右键 → Git 提交… → Git 视图更改页：两组变更 → 勾选暂存 → 提交 → 成功通知", async ({
    page,
  }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const menu = await openRepoGitMenu(page);
    await menu.getByText("Git 提交…").click();
    const view = page.locator("[data-git-view]");
    await expect(view).toBeVisible();
    await expect(view.locator('[data-git-nav="changes"]')).toHaveAttribute("aria-current", "page");
    // 已暂存 / 未暂存两组各含其项（未跟踪文件并入未暂存组）
    await expect(view.locator('[data-git-group="已暂存"]')).toBeVisible();
    await expect(view.locator('[data-git-group="未暂存"]')).toBeVisible();
    await expect(view.locator('[data-git-group="未跟踪"]')).toHaveCount(0);
    await expect(view.locator('[data-git-status-row="docs.md"]')).toBeVisible();
    await expect(view.locator('[data-git-status-row="src/staged.txt"]')).toBeVisible();
    await expect(view.locator('[data-git-status-row="untracked.txt"]')).toBeVisible();
    await expect(view.locator('[data-git-status-row="untracked.txt"] [data-s]')).toHaveText("?");

    // 提交区：无说明时禁用
    const commitBtn = view.locator("[data-git-commit-button]");
    await expect(commitBtn).toBeDisabled();
    await expect(commitBtn).toHaveText("提交到 main");
    // 勾选未暂存 docs.md（勾选 = 暂存动作）
    await view.locator('[data-git-status-row="docs.md"] [data-git-stage-check]').click();
    await expect
      .poll(async () => (await gitOpsOf(page)).some(
        (o) => o.cmd === "git_stage" && (o.args.paths as string[])[0] === "docs.md" && o.args.unstage === false,
      ))
      .toBe(true);
    // 组级「全部暂存」带上未跟踪文件
    await view.locator('[data-git-group-action="未暂存"]').click();
    await expect
      .poll(async () => (await gitOpsOf(page)).some(
        (o) => o.cmd === "git_stage" && (o.args.paths as string[]).includes("untracked.txt"),
      ))
      .toBe(true);

    // 未跟踪文件：整文件新增 diff（右栏撑满详情栏、diff 区有实际高度可滚动——回归：曾塌成 0 高）
    await view.locator('[data-git-status-row="untracked.txt"] button[aria-pressed]').click();
    await expect(view.locator(".diff-row[data-kind='add']")).toHaveCount(1);
    await expect(view).toContainText("hello");
    const scrollBox = (await view.locator(".diff-scroll").boundingBox())!;
    expect(scrollBox.height).toBeGreaterThan(120);

    // 填说明提交
    await view.locator("#git-commit-message").fill("mock 提交信息");
    await expect(commitBtn).toBeEnabled();
    await commitBtn.click();
    await expect
      .poll(async () => (await gitOpsOf(page)).some((o) => o.cmd === "git_commit"))
      .toBe(true);
    // 视图内成功通知（mock 返回 ddd4444）带「查看历史」动作；视图不关闭
    const toast = view.locator('[data-git-toast="success"]').last();
    await expect(toast).toContainText("ddd4444");
    await expect(view).toBeVisible();
    await toast.locator("[data-git-toast-action]").click();
    await expect(view.locator('[data-git-nav="history"]')).toHaveAttribute("aria-current", "page");
  });

  test("文件右键：四动作 + Git 提交…；恢复 HEAD 确认取消不执行、确认后记录", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const entry = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    const menu = page.locator('[data-slot="context-menu-content"]');

    // 取消路径
    await entry.click({ button: "right" });
    await menu.getByText("Git", { exact: true }).click();
    await expect(menu.getByText("拉取最新版")).toBeVisible();
    await expect(menu.getByText("恢复 HEAD 版本")).toBeVisible();
    await expect(menu.getByText("文件 Git 日志")).toBeVisible();
    await expect(menu.getByText("与提交比较此文件…")).toBeVisible();
    // v0.66：文件级补「Git 提交…」入口；文件组仍无仓库级项
    await expect(menu.getByText("Git 提交…")).toBeVisible();
    await expect(menu.getByText("推送到远端")).toHaveCount(0);
    await menu.getByText("恢复 HEAD 版本").click();
    const confirm = page.locator("[data-app-confirm]");
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "取消" }).click();
    expect((await gitOpsOf(page)).some((o) => o.cmd === "git_restore_head")).toBeFalsy();

    // 确认路径
    await entry.click({ button: "right" });
    await menu.getByText("Git", { exact: true }).click();
    await menu.getByText("恢复 HEAD 版本").click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "恢复" }).click();
    const ops = await gitOpsOf(page);
    expect(ops).toContainEqual({
      cmd: "git_restore_head",
      args: { dir: HOME, paths: [`${HOME}/Notes.txt`] },
    });
  });

  test("文件右键 → Git 提交… → Git 视图更改页并聚焦该文件（右键的文件被选中）", async ({
    page,
  }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await withDirtyNotes(page);
    await page.goto("/");
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await menu.getByText("Git", { exact: true }).click();
    await menu.locator("[data-git-commit-entry]").click();
    const view = page.locator("[data-git-view]");
    await expect(view).toBeVisible();
    await expect(view.locator('[data-git-nav="changes"]')).toHaveAttribute("aria-current", "page");
    // 右键的文件在更改列表里且被选中（其余文件不抢焦点）
    const row = view.locator('[data-git-status-row="Notes.txt"]');
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-selected", "true");
    await expect(view.locator('[data-git-status-row="src/staged.txt"]')).toHaveAttribute(
      "data-selected",
      "false",
    );
    await expect(view.locator('[data-git-toast="info"]')).toHaveCount(0);
    // 子目录里右键文件同样落到仓库根的 Git 视图
    await view.locator("[data-git-exit]").click();
    await page.locator(`[data-path="${HOME}/Documents"]`).dblclick();
    await page.locator(`[data-path="${HOME}/Documents/readme.md"]`).click({ button: "right" });
    await menu.getByText("Git", { exact: true }).click();
    await menu.locator("[data-git-commit-entry]").click();
    await expect(view).toHaveAttribute("data-git-root", HOME);
    // 该文件没有未提交更改：信息通知，不选中任何额外行
    await expect(view.locator('[data-git-toast="info"]')).toContainText("readme.md");
  });

  test("Git 视图头部：Fetch / Push 确认弹层 / 新建分支 / 侧栏切换分支（脏树确认）", async ({
    page,
  }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await page.locator("[data-git-chip]").click();
    const view = page.locator("[data-git-view]");
    await expect(view.locator('[data-git-commit-row="ccc3333"]')).toBeVisible();

    // Fetch：后台任务执行并记录（不弹输出窗口）
    await view.locator("[data-git-fetch]").click();
    await expect
      .poll(async () => (await gitOpsOf(page)).some((o) => o.cmd === "git_fetch" && o.args.dir === HOME))
      .toBe(true);
    await expect(page.locator("[data-git-output]")).toHaveCount(0);

    // Push：先弹待推送清单 → 确认 → git_push（已有上游：不带 -u）
    await expect(view.locator("[data-git-push]")).toBeEnabled();
    await view.locator("[data-git-push]").click();
    const pushConfirm = view.locator("[data-git-push-confirm]");
    await expect(pushConfirm).toContainText("推送到 origin/main");
    await expect(pushConfirm).toContainText("c3: 领先上游一个提交");
    await expect(pushConfirm.getByRole("button", { name: "推送 1 个提交" })).toBeVisible();
    await pushConfirm.getByRole("button", { name: "推送 1 个提交" }).click();
    await expect
      .poll(async () => (await gitOpsOf(page)).some(
        (o) => o.cmd === "git_push" && o.args.dir === HOME && o.args.setUpstream === false,
      ))
      .toBe(true);
    await expect(view.locator('[data-git-toast="success"]').last()).toContainText("已推送 1 个提交到 origin/main");
    await expect(pushConfirm).toHaveCount(0);

    // 新建分支：对话框 → 合法名 → git_create_branch + 已切换通知
    await view.locator("[data-git-new-branch]").first().click();
    const dialog = view.locator("[data-git-branch-dialog]");
    await expect(dialog).toBeVisible();
    await dialog.locator("[data-git-branch-input]").fill("feat/e2e");
    await dialog.locator("[data-git-branch-submit]").click();
    await expect
      .poll(async () => (await gitOpsOf(page)).some(
        (o) => o.cmd === "git_create_branch" && o.args.dir === HOME && o.args.name === "feat/e2e",
      ))
      .toBe(true);
    await expect(dialog).toHaveCount(0);
    await expect(view.locator('[data-git-toast="success"]').last()).toContainText("已创建并切换到 feat/e2e");

    // 侧栏切到其它分支：工作区脏 → 宿主 danger 确认 → git_checkout_branch
    await view.locator('[data-git-side-branch="feature/x"]').click();
    const confirm = page.locator("[data-app-confirm]");
    await expect(confirm).toContainText("未提交修改");
    await confirm.getByRole("button", { name: "切换" }).click();
    await expect
      .poll(async () => (await gitCheckoutsOf(page)).some((c) => c.dir === HOME && c.branch === "feature/x"))
      .toBe(true);
    await expect(view.locator('[data-git-toast="info"]').last()).toContainText("已切换到 feature/x");
  });

  test("Git 视图窄窗格：上下堆叠布局（data-narrow）", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    // 视口宽 600：窗格宽度落在 720 断点以下
    await page.setViewportSize({ width: 600, height: 720 });
    await page.goto("/");
    await page.keyboard.press(`${MOD}+l`);
    const input = page.locator("#rdir-addr-input");
    await input.fill(`git://${HOME}`);
    await input.press("Enter");
    const view = page.locator("[data-git-view]");
    await expect(view).toHaveAttribute("data-narrow", "true");
    await expect(view.locator("[data-git-exit]")).toBeVisible();
    await expect(view.locator('[data-git-status-row="docs.md"]')).toBeVisible();
  });

  test("与提交比较…：选择器单选 → 日志面板直接落在「与当前比较」", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const menu = await openRepoGitMenu(page);
    await menu.getByText("与提交比较…").click();
    const picker = page.locator("[data-git-commit-picker]");
    await expect(picker).toBeVisible();
    // 默认选中 HEAD（ccc3333），双列模式未启用（单选无「目标 commit」列）
    await expect(picker.locator('[data-git-pick-row="ccc3333"]')).toBeVisible();
    await picker.getByRole("button", { name: "确定" }).click();
    const panel = page.locator("[data-git-log]");
    await expect(panel).toBeVisible();
    // 初始模式 = 与当前比较：变更列表直接出现 docs.md
    await expect(panel.locator('[data-git-change-row]').filter({ hasText: "docs.md" })).toBeVisible();
  });

  test("日志面板：选中提交 → 变更行 → TextDiffDialog；Esc 先关 diff 再关面板", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const menu = await openRepoGitMenu(page);
    await menu.getByText("与提交比较…").click();
    const picker = page.locator("[data-git-commit-picker]");
    await picker.getByRole("button", { name: "确定" }).click();
    const panel = page.locator("[data-git-log]");
    await expect(panel).toBeVisible();
    // 选中 c2（默认 HEAD c3）→ 「与当前比较」→ 变更列表 docs.md → 打开 diff
    await panel.locator('[data-git-commit-row="bbb2222"]').click();
    await panel.getByRole("button", { name: "与当前比较" }).click();
    const changeRow = panel.locator('[data-git-change-row]').filter({ hasText: "docs.md" });
    await expect(changeRow).toBeVisible();
    await changeRow.click();
    const diff = page.locator("[data-text-diff]");
    await expect(diff).toBeVisible();
    // patchText 模式渲染出夹具 diff 内容（标题含文件名）
    await expect(diff).toContainText("docs.md");
    await page.keyboard.press("Escape");
    await expect(diff).toHaveCount(0);
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();
  });

  test("日志面板：选中提交后左栏宽度稳定（右轨道 minmax(0,1fr) 回归）", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const menu = await openRepoGitMenu(page);
    await menu.getByText("与提交比较…").click();
    const picker = page.locator("[data-git-commit-picker]");
    await picker.getByRole("button", { name: "确定" }).click();
    const panel = page.locator("[data-git-log]");
    await expect(panel.locator('[data-git-commit-row="ccc3333"]')).toBeVisible();
    const left = panel.locator("[data-git-list-col]");
    const right = panel.locator("[data-git-detail-col]");
    const w0 = await left.evaluate((el) => el.getBoundingClientRect().width);
    // 选中长主题提交（mock c2 主题最长）→ 左栏宽度不得被右栏内容挤压
    await panel.locator('[data-git-commit-row="bbb2222"]').click();
    await expect(panel.locator('[data-git-change-row]').first()).toBeVisible();
    const w1 = await left.evaluate((el) => el.getBoundingClientRect().width);
    const rw = await right.evaluate((el) => el.getBoundingClientRect().width);
    expect(Math.abs(w1 - w0)).toBeLessThan(2);
    expect(w1).toBeGreaterThan(rw * 2); // 3:1，提交列表为主列
  });

  test("文件右键：与提交比较此文件… 双列选择器 → diff 打开", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const entry = page.locator(`[data-path="${HOME}/Notes.txt"]`);
    const menu = page.locator('[data-slot="context-menu-content"]');
    await entry.click({ button: "right" });
    await menu.getByText("Git", { exact: true }).click();
    await menu.getByText("与提交比较此文件…").click();
    const picker = page.locator("[data-git-commit-picker]");
    await expect(picker).toBeVisible();
    await expect(picker.getByText("基线 commit")).toBeVisible();
    await expect(picker.getByText("目标 commit")).toBeVisible();
    // 默认：基线 HEAD(ccc3333) / 目标 工作区
    await expect(picker.locator('[data-git-pick-worktree]')).toBeVisible();
    await picker.getByRole("button", { name: "比较" }).click();
    const diff = page.locator("[data-text-diff]");
    await expect(diff).toBeVisible();
    await expect(diff).toContainText("Notes.txt");
  });

  test("空白右键 → 拉取仓库：窗口启动即开、最小化到任务面板可重开（v0.54.1 流式）", async ({
    page,
  }) => {
    // mock 命令注入 1.2s 延迟：验证窗口先于完成出现 + 最小化/重开时间窗
    await page.addInitScript(() => {
      (window as unknown as { __RDIR_IPC_DELAY__?: Record<string, number> }).__RDIR_IPC_DELAY__ = {
        git_pull: 1200,
      };
    });
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
    // 空白右键 → 展开 Git 组 → 拉取仓库（与既有用例同选择器）
    const menu = await openRepoGitMenu(page);
    await menu.getByText("拉取仓库").click();
    // 确认框 → 拉取
    await page.getByRole("button", { name: "拉取" }).click();
    // 窗口启动即开（命令尚在跑：不塞气泡）
    const win = page.locator("[data-git-output]");
    await expect(win).toBeVisible();
    await expect(page.locator("[data-toast]")).toHaveCount(0);
    // 最小化 → 窗口收起、任务面板出现 git 行（进行中）
    await win.locator('[data-git-output-minimize=""]').click();
    await expect(win).toHaveCount(0);
    const row = page.locator('[data-git-task-row=""]');
    await expect(row).toBeVisible();
    await expect(row).toContainText("拉取仓库");
    // 命令完成 → 行落完成态；点击行重开窗口 → 完整输出可见
    await expect(row).toContainText("完成", { timeout: 6000 });
    await row.click();
    await expect(win).toBeVisible();
    await expect(win.locator('[data-testid="git-output-text"]')).toContainText(
      "Already up to date.",
    );
    // 关闭窗口 → 已完成任务随后清除
    await win.locator('[data-git-output-minimize=""]').click();
    await expect(page.locator('[data-git-task-row=""]')).toHaveCount(0, { timeout: 3000 });
  });
});
