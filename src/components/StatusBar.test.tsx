import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusBar } from "./StatusBar";

const base = {
  path: "/mock/home",
  total: 3,
  selected: [] as string[],
  selectedSize: 0,
  showHidden: false,
  error: null as string | null,
  notice: null as string | null,
  onCancelDownload: vi.fn(),
  onSharePanel: vi.fn(),
};

describe("StatusBar 传输指示（v0.18.1 修复）", () => {
  it("进行中显示阶段与文件名 + 百分比", () => {
    render(
      <StatusBar
        {...base}
        transfer={{
          phase: "download",
          label: "a.md",
          doneFiles: 0,
          totalFiles: 1,
          fileDone: 5,
          fileTotal: 10,
          done: false,
        }}
      />,
    );
    expect(screen.getByText("下载中：a.md")).toBeTruthy();
    expect(screen.getByText("50%")).toBeTruthy();
  });

  it("固定文案 label 不重复拼接阶段名（不再出现「复制中：复制中…」）", () => {
    render(
      <StatusBar
        {...base}
        transfer={{
          phase: "copy",
          label: "复制中…",
          doneFiles: 0,
          totalFiles: 2,
          fileDone: 0,
          fileTotal: 0,
          done: false,
        }}
      />,
    );
    expect(screen.getByText("复制中…")).toBeTruthy();
  });

  it("done=true 显示「下载完成」（App 收到后 1.5s 清除指示）", () => {
    render(
      <StatusBar
        {...base}
        transfer={{
          phase: "download",
          label: "a.md",
          doneFiles: 1,
          totalFiles: 1,
          fileDone: 10,
          fileTotal: 10,
          done: true,
          id: "http://x/f",
        }}
      />,
    );
    expect(screen.getByText("下载完成")).toBeTruthy();
    // 完成后不再提供「停止下载」
    expect(screen.queryByText("停止")).toBeNull();
  });

  it("done=true 且 label=传输失败 → 显示「复制失败」而非「复制完成」（失败曾被渲染成完成）", () => {
    render(
      <StatusBar
        {...base}
        transfer={{
          phase: "copy",
          label: "传输失败",
          doneFiles: 3,
          totalFiles: 3,
          fileDone: 0,
          fileTotal: 0,
          done: true,
        }}
      />,
    );
    expect(screen.getByText("复制失败")).toBeTruthy();
    expect(screen.queryByText("复制完成")).toBeNull();
  });

  it("失败收尾帧 + 已有具体错误 notice → 直接显示错误原因，不被「复制失败」盖住", () => {
    render(
      <StatusBar
        {...base}
        notice="复制 a.txt 失败：拒绝访问 (os error 5)（文件可能为只读、已锁定或正被其他程序占用）"
        transfer={{
          phase: "copy",
          label: "传输失败",
          doneFiles: 1,
          totalFiles: 1,
          fileDone: 0,
          fileTotal: 0,
          done: true,
        }}
      />,
    );
    expect(screen.getByText(/拒绝访问/)).toBeTruthy();
    expect(screen.queryByText("复制失败")).toBeNull();
  });

  it("done=true 且 label=已取消 → 显示「已取消」", () => {
    render(
      <StatusBar
        {...base}
        transfer={{
          phase: "move",
          label: "已取消",
          doneFiles: 1,
          totalFiles: 2,
          fileDone: 0,
          fileTotal: 0,
          done: true,
        }}
      />,
    );
    expect(screen.getByText("已取消")).toBeTruthy();
  });
});

describe("StatusBar Git 分支芯片", () => {
  it("git 传入时显示分支名与脏改动徽标", () => {
    render(
      <StatusBar
        {...base}
        git={{ branch: "feat/git-branch", dirty: 3, ahead: 1, behind: 0 }}
      />,
    );
    expect(screen.getByText("feat/git-branch")).toBeTruthy();
    expect(screen.getByText("●3")).toBeTruthy();
  });

  it("干净仓库只显示分支名（无脏徽标）", () => {
    render(
      <StatusBar
        {...base}
        git={{ branch: "main", dirty: 0, ahead: 0, behind: 0 }}
      />,
    );
    expect(screen.getByText("main")).toBeTruthy();
    expect(screen.queryByText(/●/)).toBeNull();
  });

  it("git 未传（非仓库 / 插件停用）→ 不渲染芯片", () => {
    render(<StatusBar {...base} />);
    expect(screen.queryByText("main")).toBeNull();
  });
});
