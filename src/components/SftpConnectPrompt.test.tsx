import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SftpConnectPromptView } from "./SftpConnectPrompt";

describe("SftpConnectPromptView", () => {
  it("初始状态询问是否连接：连接 / 取消并关闭分别回调", () => {
    const onConnect = vi.fn();
    const onDismiss = vi.fn();
    render(
      <SftpConnectPromptView
        prompt={{ serverId: "kube@172.20.214.44:2222" }}
        loading={false}
        onConnect={onConnect}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByText("连接 SFTP 服务器")).toBeTruthy();
    expect(screen.getByText("kube@172.20.214.44:2222", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "连接" }));
    fireEvent.click(screen.getByRole("button", { name: "取消并关闭" }));
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("失败后显示原因并把主按钮切换为重新连接", () => {
    const onConnect = vi.fn();
    render(
      <SftpConnectPromptView
        prompt={{ serverId: "u@h:22", error: "连接失败：connection refused" }}
        loading={false}
        onConnect={onConnect}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByText("SFTP 连接失败")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("connection refused");
    const retry = screen.getByRole("button", { name: "重新连接" });
    fireEvent.click(retry);
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it("连接中显示进度并禁用主按钮", () => {
    render(
      <SftpConnectPromptView
        prompt={{ serverId: "u@h:22" }}
        loading
        onConnect={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByText("正在连接…", { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: "连接" })).toBeDisabled();
  });
});
