import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

const HOME = "/mock/home";

/** git 仓库预设注入（tauri-mock 里 __RDIR_MOCK_GIT_REPO__ 读 window 旗标） */
async function withGitRepo(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__RDIR_MOCK_GIT_REPO__ = true;
  });
}

/** 读 mock 记录的 git 写操作 */
const gitOpsOf = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __RDIR_E2E_MOCK__: { gitOps: { cmd: string; args: Record<string, unknown> }[] };
        }
      ).__RDIR_E2E_MOCK__.gitOps,
  );

/**
 * v0.54 Git 功能补全面板：
 * - 非 git 仓库右键无「Git」组（回归：此前是禁用项「不是 Git 仓库」）；
 * - 仓库预设：空白右键 Git 组（日志/与提交比较/拉取/推送/提交/分支）、日志面板
 *   提交列表→与当前比较→变更行→TextDiffDialog、提交选择器、提交面板三组+暂存+提交、
 *   文件右键四动作、恢复 HEAD 危险确认可取消、芯片点击开日志。
 */
test.describe("Git 集成面板（v0.54）", () => {
  test("非仓库：文件与空白右键均无 Git 组", async ({ page }) => {
    await installTauriMock(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // 非仓库：详情行无 git 角标（回归）；行首状态列同样不渲染（v0.54 方案A）
    await expect(page.locator('[data-git-badge]').first()).toHaveCount(0);
    await expect(page.locator('[data-git-col]')).toHaveCount(0);

    const menu = page.locator('[data-slot="context-menu-content"]');
    // 文件右键
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ button: "right" });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText("恢复 HEAD 版本");
    await page.keyboard.press("Escape");
    // 空白右键
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText("Git 日志");
  });

  test("详情列表：git 状态角标（文件 M + 子目录聚合 ?）", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // 直接子项：Notes.txt 未暂存修改 → M 角标（title 含提示文案），位于行首状态列内
    const badge = page.locator(`[data-path="${HOME}/Notes.txt"] [data-git-badge="M"]`);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute("title", /未暂存的修改/);
    await expect(badge.locator('xpath=ancestor::*[@data-git-col][1]')).toHaveCount(1);
    // 状态列每行一个格子（无状态条目格子空但存在）
    const colCount = await page.locator('[data-git-col]').count();
    expect(colCount).toBeGreaterThan(0);
    // 子目录聚合：Documents/pending.txt 未跟踪 → Documents 行 ? 角标
    await expect(
      page.locator(`[data-path="${HOME}/Documents"] [data-git-badge="?"]`),
    ).toBeVisible();
    // 无状态条目（Projects 不在状态夹具里）无角标
    await expect(page.locator(`[data-path="${HOME}/Projects"] [data-git-badge]`)).toHaveCount(0);
  });

  test("仓库：空白右键 Git 组 → 日志面板 → 与当前比较 → 点变更行打开 diff", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    // 空白右键 → 展开 Git 组
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await menu.getByText("Git", { exact: true }).click();
    await expect(menu.getByText("Git 日志")).toBeVisible();
    await expect(menu.getByText("与提交比较…")).toBeVisible();
    await expect(menu.getByText("拉取仓库")).toBeVisible();
    await expect(menu.getByText("推送到远端")).toBeVisible();
    await expect(menu.getByText("Git 提交…")).toBeVisible();
    // 分支列表在组尾（main 当前打勾置灰）
    await expect(menu.getByText("feature/x")).toBeVisible();
    await page.keyboard.press("Escape");

    // 状态栏芯片（main ●1）点击 → 日志面板
    await page.locator("[data-git-chip]").click();
    const panel = page.locator("[data-git-log]");
    await expect(panel).toBeVisible();
    // 提交列表新→旧，HEAD 徽章在 c3
    await expect(panel.locator('[data-git-commit-row="ccc3333"]')).toBeVisible();
    await expect(panel.locator('[data-git-commit-row="bbb2222"]')).toBeVisible();
    await expect(panel.locator('[data-git-commit-row="aaa1111"]')).toBeVisible();

    // 选中 c2（默认已选 c3）→ 「与当前比较」→ 变更列表 docs.md → 打开 diff
    await panel.locator('[data-git-commit-row="bbb2222"]').click();
    await panel.getByRole("button", { name: "与当前比较" }).click();
    const changeRow = panel.locator('[data-git-change-row]').filter({ hasText: "docs.md" });
    await expect(changeRow).toBeVisible();
    await changeRow.click();
    const diff = page.locator("[data-text-diff]");
    await expect(diff).toBeVisible();
    // patchText 模式渲染出夹具 diff 内容（标题含文件名）
    await expect(diff).toContainText("docs.md");
    // Esc 先关 diff（z 85 在顶层）再关日志面板
    await page.keyboard.press("Escape");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();
  });

  test("与提交比较…：选择器单选 → 日志面板直接落在「与当前比较」", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await menu.getByText("Git", { exact: true }).click();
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

  test("提交面板：三组变更 → 勾选暂存 → 提交 → toast + git_commit 记录", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await menu.getByText("Git", { exact: true }).click();
    await menu.getByText("Git 提交…").click();
    const panel = page.locator("[data-git-commit]");
    await expect(panel).toBeVisible();
    // 三组各一条
    await expect(panel.locator('[data-git-group="已暂存"]')).toBeVisible();
    await expect(panel.locator('[data-git-group="未暂存"]')).toBeVisible();
    await expect(panel.locator('[data-git-group="未跟踪"]')).toBeVisible();
    await expect(panel.locator('[data-git-status-row="docs.md"]')).toBeVisible();
    await expect(panel.locator('[data-git-status-row="src/staged.txt"]')).toBeVisible();
    await expect(panel.locator('[data-git-status-row="untracked.txt"]')).toBeVisible();

    // 无信息时提交禁用
    const commitBtn = panel.getByRole("button", { name: /提交 \(/ });
    await expect(commitBtn).toBeDisabled();
    // 勾选未暂存 docs.md（勾选 = 暂存动作）
    await panel.locator('[data-git-status-row="docs.md"] input[type="checkbox"]').click();
    const ops = await gitOpsOf(page);
    expect(ops).toContainEqual({
      cmd: "git_stage",
      args: { dir: HOME, paths: ["docs.md"], unstage: false },
    });
    // 填信息提交
    await panel.locator("textarea").fill("mock 提交信息");
    await commitBtn.click();
    const ops2 = await gitOpsOf(page);
    expect(ops2.some((o) => o.cmd === "git_commit")).toBeTruthy();
    // toast 提示已提交（mock 返回 ddd4444）且面板关闭
    await expect(page.locator("[data-toast]")).toContainText("ddd4444");
    await expect(panel).not.toBeVisible();
  });

  test("文件右键：四动作可见；恢复 HEAD 确认取消不执行、确认后记录", async ({ page }) => {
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
    // 文件组无仓库级项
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

  test("日志面板：选中提交后左栏宽度稳定（右轨道 minmax(0,1fr) 回归）", async ({ page }) => {
    await installTauriMock(page);
    await withGitRepo(page);
    await page.goto("/");
    await expect(page.locator("[data-git-chip]")).toBeVisible();
    await page.locator("[data-git-chip]").click();
    const panel = page.locator("[data-git-log]");
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-git-commit-row="ccc3333"]')).toBeVisible();
    const left = panel.locator("[data-git-list-col]");
    const right = panel.locator("[data-git-detail-col]");
    const w0 = await left.evaluate((el) => el.getBoundingClientRect().width);
    // 选中长主题提交（mock c2 主题最长）→ 左栏宽度不得被右栏内容挤压
    await panel.locator('[data-git-commit-row="bbb2222"]').click();
    await expect(panel.locator("[data-git-change-row]").first()).toBeVisible();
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
    const body = page.locator("[data-filelist-body]");
    const box = (await body.boundingBox())!;
    await body.click({ button: "right", position: { x: 120, y: box.height - 14 } });
    const menu = page.locator('[data-slot="context-menu-content"]');
    await expect(menu).toBeVisible();
    await menu.getByText("Git", { exact: true }).click();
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
