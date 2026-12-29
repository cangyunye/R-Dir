import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ChangelogList } from "./ChangelogList";
import { parseChangelog, type ChangelogVersion } from "@/lib/changelog";
import { saveChangelogSeenVersion } from "@/lib/persist";

function mdFor(versions: string[]): ChangelogVersion[] {
  const body = versions
    .map(
      (v, i) => `## v${v} (2026-12-${String(30 - i).padStart(2, "0")})

> 摘要 ${v}。

- **修复：问题 ${v}**：修复说明 ${v}。
- **新增：功能 ${v}**：新增说明 ${v}。
`,
    )
    .join("\n");
  return parseChangelog(body);
}

const EMBEDDED = mdFor(["0.72.0", "0.71.0", "0.70.0", "0.69.0", "0.68.0"]);
const FULL = mdFor([
  "0.73.0",
  "0.72.0",
  "0.71.0",
  "0.70.0",
  "0.69.0",
  "0.68.0",
  "0.67.0",
  "0.66.0",
  "0.65.0",
  "0.64.0",
  "0.63.0",
  "0.62.0",
  "0.61.0",
]);

function setup(over: Partial<Parameters<typeof ChangelogList>[0]> = {}) {
  const onOpenChangelog = vi.fn();
  const loadFull = vi.fn(async () => FULL);
  render(
    <ChangelogList
      currentVersion="0.72.0"
      onOpenChangelog={onOpenChangelog}
      embedded={EMBEDDED}
      loadFull={loadFull}
      {...over}
    />,
  );
  return { onOpenChangelog, loadFull };
}

describe("ChangelogList 更新日志", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("渲染最近 5 个内置版本，默认展开最新版本并显示摘要与分类", () => {
    setup();
    for (const v of ["0.72.0", "0.71.0", "0.70.0", "0.69.0", "0.68.0"]) {
      expect(screen.getByText(`v${v}`)).toBeTruthy();
    }
    // 最新版本默认展开
    expect(screen.getByText("摘要 0.72.0。")).toBeTruthy();
    expect(screen.getByText("修复")).toBeTruthy();
    expect(screen.getByText("新增")).toBeTruthy();
    // 其他版本默认折叠
    expect(screen.queryByText("摘要 0.71.0。")).toBeNull();
  });

  it("点击版本行可展开/收起", () => {
    setup();
    fireEvent.click(screen.getByText("v0.71.0"));
    expect(screen.getByText("摘要 0.71.0。")).toBeTruthy();
    fireEvent.click(screen.getByText("v0.71.0"));
    expect(screen.queryByText("摘要 0.71.0。")).toBeNull();
  });

  it("NEW 徽标：版本号大于已读版本且不超过当前版本时显示", () => {
    saveChangelogSeenVersion("0.70.0");
    setup();
    const rows = Array.from(document.querySelectorAll("[data-changelog-version]"));
    const hasNew = (v: string) =>
      rows
        .find((r) => r.getAttribute("data-changelog-version") === v)
        ?.textContent?.includes("NEW") ?? false;
    expect(hasNew("0.72.0")).toBe(true);
    expect(hasNew("0.71.0")).toBe(true);
    expect(hasNew("0.70.0")).toBe(false);
  });

  it("全新安装（无已读记录）不显示 NEW", () => {
    setup();
    expect(document.body.textContent).not.toContain("NEW");
  });

  it("加载更多：首次拉取完整 CHANGELOG 追加更老版本（排除内置与更新版本），每次 5 个", async () => {
    const { loadFull } = setup();
    fireEvent.click(screen.getByRole("button", { name: /加载更多/ }));
    await waitFor(() => expect(screen.getByText("v0.67.0")).toBeTruthy());
    // 0.73.0 新于当前版本被过滤，0.68.0 内置不重复
    expect(screen.queryByText("v0.73.0")).toBeNull();
    expect(screen.getAllByText("v0.68.0")).toHaveLength(1);
    expect(screen.getByText("v0.67.0")).toBeTruthy();
    expect(screen.getByText("v0.63.0")).toBeTruthy();
    expect(screen.queryByText("v0.62.0")).toBeNull();
    expect(loadFull).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /加载更多/ }));
    await waitFor(() => expect(screen.getByText("v0.62.0")).toBeTruthy());
    expect(screen.getByText("v0.61.0")).toBeTruthy();
    // 第二次点击不再重新拉取
    expect(loadFull).toHaveBeenCalledTimes(1);
    expect(screen.getByText("已显示全部版本")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /加载更多/ })).toBeNull();
  });

  it("加载失败显示错误与重试，重试成功后追加", async () => {
    const loadFull = vi
      .fn<() => Promise<ChangelogVersion[]>>()
      .mockRejectedValueOnce(new Error("网络错误"))
      .mockResolvedValueOnce(FULL);
    setup({ loadFull });
    fireEvent.click(screen.getByRole("button", { name: /加载更多/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("网络错误"));
    fireEvent.click(screen.getByRole("button", { name: /重试/ }));
    await waitFor(() => expect(screen.getByText("v0.67.0")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("在 GitHub 查看按钮触发回调", () => {
    const { onOpenChangelog } = setup();
    fireEvent.click(screen.getByRole("button", { name: /在 GitHub 查看/ }));
    expect(onOpenChangelog).toHaveBeenCalledTimes(1);
  });
});
