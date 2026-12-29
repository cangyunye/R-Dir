import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { clearTextPreviewCache } from "@/lib/preview-cache";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

import { JsonView } from "./JsonView";
import { readTextFile } from "@/lib/api";
import type { FileEntry } from "@/lib/types";
import { settleEffects } from "@/test/settle";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readTextFile: vi.fn(),
}));

const mockRead = vi.mocked(readTextFile);
const writeText = vi.fn().mockResolvedValue(undefined);

const SAMPLE = JSON.stringify({
  name: "r-dir",
  theme: { mode: "dark", accent: "#4f8cff" },
  server: {
    host: "127.0.0.1",
    port: 8080,
    users: [
      { name: "r-dir", role: "admin", active: true, quota: null },
      { name: "guest", role: "viewer", active: false, quota: 268435456 },
      { name: "deploy", role: "editor", active: true, quota: 1073741824 },
    ],
  },
});

function entry(over: Partial<FileEntry> = {}): FileEntry {
  return {
    name: "settings.json",
    path: "/mock/home/settings.json",
    is_dir: false,
    is_symlink: false,
    size: 1024,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: "json",
    ...over,
  };
}

function rowTexts(): string[] {
  return Array.from(document.querySelectorAll('[role="treeitem"]')).map((element) => element.textContent ?? '');
}

/** 等树渲染出来，并等挂载期 passive effect（面板的重置效应）执行完——之后才可靠地操作 */
async function awaitTree() {
  await waitFor(() => expect(screen.getByText("users")).toBeTruthy());
  await settleEffects();
}

function content(text: string) {
  return {
    path: "/mock/home/settings.json",
    localPath: "/mock/home/settings.json",
    isTemp: false,
    lossy: false,
    text,
    encoding: "UTF-8",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRead.mockResolvedValue(content(SAMPLE));
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => clearTextPreviewCache());

describe("JsonView 树形预览（v0.58）", () => {
  it("加载后默认全展开：用户对象不再折叠，深层的键值直接可见", async () => {
    render(<JsonView entry={entry()} />);
    await awaitTree();
    // name：顶层一个 + 三个用户对象各一个（旧的分层策略下用户对象收着，只有顶层那行）
    expect(screen.getAllByText("name").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText("server")).toBeTruthy();
    expect(rowTexts().some((text) => text.includes("[0]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("[2]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("guest"))).toBe(true);
    expect(screen.getByText(/共 .* 项/)).toBeTruthy();
  });

  it("空对象/空数组显示 { } / [ ]，不生成展开按钮", async () => {
    mockRead.mockResolvedValueOnce(content('{"empty":{},"none":[]}'));
    render(<JsonView entry={entry()} />);
    await waitFor(() => expect(rowTexts().some((text) => text.includes("empty"))).toBe(true));
    const texts = rowTexts();
    expect(texts.some((text) => text.includes("empty:{ }"))).toBe(true);
    expect(texts.some((text) => text.includes("none:[ ]"))).toBe(true);
    expect(screen.queryByRole("button", { name: /展开 empty/ })).toBeNull();
  });

  it("折叠/展开 server：users 随父节点隐藏与恢复", async () => {
    render(<JsonView entry={entry()} />);
    await waitFor(() => expect(screen.getByText("server")).toBeTruthy());
    await settleEffects();
    const serverRow = screen.getByText("server").closest('[role="treeitem"]') as HTMLElement;
    fireEvent.click(within(serverRow).getByRole("button", { name: /折叠 server/ }));
    await waitFor(() => expect(screen.queryByText("users")).toBeNull());
    fireEvent.click(within(serverRow).getByRole("button", { name: /展开 server/ }));
    await awaitTree();
  });

  it("搜索值为多命中：过滤只保留命中 + 祖先链，命中计数与 Enter 跳转", async () => {
    render(<JsonView entry={entry()} />);
    await awaitTree();
    const input = screen.getByLabelText("搜索键或值");
    fireEvent.change(input, { target: { value: "r-dir" } });

    await waitFor(() => expect(screen.getByText(/命中 1\/2/)).toBeTruthy());
    expect(screen.getAllByText("r-dir").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("users")).toBeTruthy();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText(/命中 2\/2/)).toBeTruthy());
  });

  it("搜索 deploy：祖先链完整显示，非命中的兄弟分支隐藏", async () => {
    render(<JsonView entry={entry()} />);
    await awaitTree();
    fireEvent.change(screen.getByLabelText("搜索键或值"), { target: { value: "deploy" } });

    await waitFor(() => expect(screen.getByText("deploy")).toBeTruthy());
    expect(screen.getByText("users")).toBeTruthy();
    expect(rowTexts().some((text) => text.includes("[2]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("guest"))).toBe(false);
    expect(rowTexts().some((text) => text.includes("[0]"))).toBe(false);
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
  });

  it("切到全树高亮：保留兄弟分支，命中仍高亮", async () => {
    render(<JsonView entry={entry()} />);
    await awaitTree();
    fireEvent.change(screen.getByLabelText("搜索键或值"), { target: { value: "deploy" } });
    await waitFor(() => expect(rowTexts().some((text) => text.includes("[0]"))).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "全树高亮" }));
    await waitFor(() => expect(rowTexts().some((text) => text.includes("[0]"))).toBe(true));
    expect(screen.getByText("deploy")).toBeTruthy();
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
  });

  it("原文态展示格式化 JSON，并带语法高亮 span", async () => {
    render(<JsonView entry={entry()} />);
    await awaitTree();
    fireEvent.click(screen.getByRole("button", { name: "原文" }));

    await waitFor(() => expect(document.querySelector("[data-json-source]")).toBeTruthy());
    const source = document.querySelector("[data-json-source]") as HTMLElement;
    expect(source.textContent).toContain('"name": "r-dir"');
    expect(source.querySelector(".jv-key")).toBeTruthy();
    expect(source.querySelector(".jv-string")).toBeTruthy();
  });

  it("JSON 解析失败：显示错误条并回退原文，树形按钮禁用", async () => {
    mockRead.mockResolvedValueOnce(content('{\n  "a": 1,\n  "b": }\n'));
    render(<JsonView entry={entry()} />);
    await waitFor(() => expect(screen.getByText(/JSON 解析失败/)).toBeTruthy());
    expect(document.querySelector("[data-json-source]")).toBeTruthy();
    expect((screen.getByRole("button", { name: "树形" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("复制路径 / 复制值走剪贴板并反馈", async () => {
    const onToast = vi.fn();
    render(<JsonView entry={entry()} onToast={onToast} />);
    await awaitTree();
    fireEvent.click(screen.getByRole("button", { name: "复制路径" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("$"));
    expect(onToast).toHaveBeenCalledWith("路径已复制");

    // 选中 server 行后复制路径
    fireEvent.click(screen.getByText("server"));
    fireEvent.click(screen.getByRole("button", { name: "复制路径" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("$.server"));
  });
});
