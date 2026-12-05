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

describe("StatusBar 状态段（v0.54 传输指示已迁往任务面板，左段回归通知/错误/路径）", () => {
  it("notice 存在时优先显示通知（黄色警示行）", () => {
    render(
      <StatusBar
        {...base}
        notice="复制 a.txt 失败：拒绝访问 (os error 5)（文件可能为只读、已锁定或正被其他程序占用）"
      />,
    );
    expect(screen.getByText(/拒绝访问/)).toBeTruthy();
    expect(screen.queryByText("/mock/home")).toBeNull();
  });

  it("error 存在时显示错误原因（红色行）", () => {
    render(<StatusBar {...base} error="目录不可读" />);
    expect(screen.getByText("目录不可读")).toBeTruthy();
    expect(screen.queryByText("/mock/home")).toBeNull();
  });

  it("无通知/错误时显示当前路径", () => {
    render(<StatusBar {...base} />);
    expect(screen.getByText("/mock/home")).toBeTruthy();
  });

  it("不再渲染传输进度与停止按钮（能力已迁至任务面板）", () => {
    render(<StatusBar {...base} />);
    expect(screen.queryByText("停止")).toBeNull();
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
