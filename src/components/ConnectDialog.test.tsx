import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConnectDialog } from "./ConnectDialog";
import type { SftpServerConfig, SftpServerView } from "../lib/types";

// 连接/取消桩：用例自行决定何时落定（模拟握手挂起与迟到结果）
vi.mock("../lib/api", () => ({
  sftpConnect: vi.fn(),
  sftpCancelConnect: vi.fn(async () => undefined),
  getHomeDir: vi.fn(async () => "/home"),
}));
vi.mock("../lib/fileDialog", () => ({
  dialogOpen: vi.fn(async () => null),
  dialogConfirm: vi.fn(async () => true),
  dialogSave: vi.fn(async () => null),
}));

import { sftpCancelConnect, sftpConnect } from "../lib/api";

type Props = Partial<React.ComponentProps<typeof ConnectDialog>>;

/** 挂起中的连接：用例稍后手动落定 */
function pendingConnect() {
  let resolve!: (view: SftpServerView) => void;
  let reject!: (reason: string) => void;
  vi.mocked(sftpConnect).mockImplementation(
    () =>
      new Promise<SftpServerView>((res, rej) => {
        resolve = res;
        reject = rej;
      }),
  );
  return {
    resolve: (view: SftpServerView) => act(async () => resolve(view)),
    reject: (reason: string) => act(async () => reject(reason)),
  };
}

const INITIAL = { host: "10.0.0.9", port: 22, user: "tester" };
const MASTER_KEY = { configured: false, active: false };
const VIEW: SftpServerView = {
  id: "tester@10.0.0.9:22",
  name: "tester@10.0.0.9:22",
  host: "10.0.0.9",
  port: 22,
  user: "tester",
  root: null,
  defaultRemote: "/home/tester",
  group: "",
  auth: "password",
  hasSecret: false,
  connected: true,
};

/** 受控宿主：onClose 真正关框（open=false），另留「不经 onClose 的外部关框」与重开入口 */
function renderDialog(extra: Props = {}) {
  const onClose = vi.fn();
  const onConnected = vi.fn();
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <ConnectDialog
          open={open}
          initial={INITIAL}
          masterKey={MASTER_KEY}
          onNeedMasterKey={vi.fn()}
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          onConnected={onConnected}
          {...extra}
        />
        <button onClick={() => setOpen(true)}>reopen</button>
        <button onClick={() => setOpen(false)}>external-close</button>
      </>
    );
  }
  render(<Harness />);
  return {
    onClose,
    onConnected,
    reopen: () => fireEvent.click(screen.getByText("reopen")),
    externalClose: () => fireEvent.click(screen.getByText("external-close")),
  };
}

const connectBtn = () => screen.getByRole("button", { name: "连接" });
const connectingBtn = () => screen.getByRole("button", { name: "连接中…" });
const cancelBtn = () => screen.getByRole("button", { name: "取消" });
/** 标题栏关闭按钮（仅图标，无 accessible name） */
const titleCloseBtn = () => screen.getByText("SFTP 连接").parentElement!.querySelector("button")!;

/** 发起连接并等进入「连接中」 */
async function startConnecting() {
  fireEvent.click(connectBtn());
  await screen.findByRole("button", { name: "连接中…" });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ConnectDialog 连接可取消", () => {
  it("连接中：取消/关闭保持可用（旧实现全部禁用），连接按钮转圈禁用", async () => {
    pendingConnect();
    renderDialog();
    await startConnecting();
    expect(cancelBtn()).toBeEnabled();
    expect(titleCloseBtn()).toBeEnabled();
    expect(connectingBtn()).toBeDisabled();
    expect(connectingBtn().querySelector(".animate-spin")).toBeTruthy();
    // 未取消前不打扰后端
    expect(sftpCancelConnect).not.toHaveBeenCalled();
  });

  it("点「取消」即刻关框，并以同一 requestId 掐断后端建连", async () => {
    const conn = pendingConnect();
    const { onClose, onConnected } = renderDialog();
    await startConnecting();
    const requestId = vi.mocked(sftpConnect).mock.calls[0][1]?.requestId;
    expect(requestId).toBeTruthy();

    fireEvent.click(cancelBtn());
    // 关框不依赖连接落定（此处 promise 仍挂着）
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("SFTP 连接")).toBeNull();
    expect(sftpCancelConnect).toHaveBeenCalledWith(requestId);

    // 迟到的成功作废：不导航、不再关一次框
    await conn.resolve(VIEW);
    expect(onConnected).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点标题栏关闭同样掐断在途连接", async () => {
    pendingConnect();
    const { onClose } = renderDialog();
    await startConnecting();
    fireEvent.click(titleCloseBtn());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sftpCancelConnect).toHaveBeenCalledTimes(1);
  });

  it("外部直接关框（不经 onClose）= 放弃在途连接", async () => {
    const conn = pendingConnect();
    const { onClose, onConnected, externalClose } = renderDialog();
    await startConnecting();
    externalClose();
    expect(onClose).not.toHaveBeenCalled();
    expect(sftpCancelConnect).toHaveBeenCalledTimes(1);
    await conn.resolve(VIEW);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("取消后重开：第一轮迟到的失败不亮错、不打断第二轮连接", async () => {
    const first = pendingConnect();
    const { reopen, onConnected } = renderDialog();
    await startConnecting();
    fireEvent.click(cancelBtn());

    reopen();
    // 重开后表单干净、可再次连接
    expect(connectBtn()).toBeEnabled();
    expect(screen.queryByText(/timed out/)).toBeNull();

    const second = pendingConnect();
    await startConnecting();
    // 第二轮连接在途时，第一轮的迟到失败才到
    await first.reject("连接 10.0.0.9:22 失败：timed out");
    expect(screen.queryByText(/timed out/)).toBeNull();
    expect(connectingBtn()).toBeDisabled();

    // 第二轮照常落定 → 导航
    await second.resolve(VIEW);
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  it("后端判定被取消（CANCELLED）：静默收尾，不当作错误、框保持可用", async () => {
    const conn = pendingConnect();
    const { onClose } = renderDialog();
    await startConnecting();
    await conn.reject("CANCELLED");
    await waitFor(() => expect(connectBtn()).toBeEnabled());
    expect(screen.getByText("SFTP 连接")).toBeTruthy();
    expect(document.body.textContent).not.toContain("CANCELLED");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("真实失败照常亮错并解锁表单", async () => {
    const conn = pendingConnect();
    renderDialog();
    await startConnecting();
    await conn.reject("连接 10.0.0.9:22 失败：connection refused");
    await waitFor(() => expect(connectBtn()).toBeEnabled());
    expect(screen.getByText(/connection refused/)).toBeTruthy();
    expect(sftpCancelConnect).not.toHaveBeenCalled();
  });

  it("仅保存进行中仍整框锁定（本地短操作，无在途连接可掐）", async () => {
    const onSaveOnly = vi.fn(() => new Promise<void>(() => {}));
    renderDialog({ onSaveOnly });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSaveOnly).toHaveBeenCalledTimes(1));
    expect(cancelBtn()).toBeDisabled();
    expect(titleCloseBtn()).toBeDisabled();
    expect(connectBtn()).toBeDisabled();
  });

  it("sftpConnect 带上 requestId（后端据此定位取消令牌）", async () => {
    vi.mocked(sftpConnect).mockResolvedValue(VIEW);
    renderDialog();
    fireEvent.click(connectBtn());
    // 覆盖检查 await 一拍后才发起连接
    await waitFor(() => expect(vi.mocked(sftpConnect)).toHaveBeenCalledTimes(1));
    const [cfg, opts] = vi.mocked(sftpConnect).mock.calls[0];
    expect((cfg as SftpServerConfig).host).toBe("10.0.0.9");
    expect(opts?.requestId).toMatch(/^sftp-conn-/);
  });
});
