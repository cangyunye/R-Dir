import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { clearTextPreviewCache } from "@/lib/preview-cache";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

import { TomlView, YamlView } from "./StructuredView";
import { readTextFile } from "@/lib/api";
import { pushModalLayer, resetModalLayers } from "@/lib/modal-stack";
import type { FileEntry } from "@/lib/types";
import { settleEffects } from "@/test/settle";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readTextFile: vi.fn(),
}));

const mockRead = vi.mocked(readTextFile);
const writeText = vi.fn().mockResolvedValue(undefined);

const YAML_SAMPLE = [
  "app:",
  "  name: r-dir",
  "  server:",
  "    port: 8080",
  "    users:",
  "      - name: guest",
  "      - name: deploy",
  "  flag: true",
  "",
].join("\n");

const TOML_SAMPLE = [
  'title = "r-dir"',
  "[server]",
  'host = "127.0.0.1"',
  "port = 8080",
  "",
  "[[users]]",
  'name = "guest"',
  "[[users]]",
  'name = "deploy"',
  "",
].join("\n");

function entry(format: "yaml" | "toml", over: Partial<FileEntry> = {}): FileEntry {
  const ext = format === "yaml" ? "yaml" : "toml";
  return {
    name: `settings.${ext}`,
    path: `/mock/home/settings.${ext}`,
    is_dir: false,
    is_symlink: false,
    size: 1024,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: ext,
    ...over,
  };
}

function content(text: string) {
  return {
    path: "/mock/home/settings",
    localPath: "/mock/home/settings",
    isTemp: false,
    lossy: false,
    text,
    encoding: "UTF-8",
  };
}

function rowTexts(): string[] {
  return Array.from(document.querySelectorAll('[role="treeitem"]')).map((element) => element.textContent ?? "");
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => clearTextPreviewCache());

describe("YAML 树形预览（v0.61）", () => {
  it("解析 YAML 后默认全展开：users 数组里的元素不再折叠", async () => {
    mockRead.mockResolvedValueOnce(content(YAML_SAMPLE));
    render(<YamlView entry={entry("yaml")} />);
    await waitFor(() => expect(screen.getByText("app")).toBeTruthy());
    expect(screen.getByTestId("preview-yaml")).toBeTruthy();
    expect(screen.getByText("server")).toBeTruthy();
    expect(screen.getByText("users")).toBeTruthy();
    expect(screen.getByText(/共 .* 项/)).toBeTruthy();
    expect(rowTexts().some((text) => text.includes("[0]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("[1]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("guest"))).toBe(true);
  });

  it("折叠 / 展开父节点", async () => {
    mockRead.mockResolvedValueOnce(content(YAML_SAMPLE));
    render(<YamlView entry={entry("yaml")} />);
    await waitFor(() => expect(screen.getByText("app")).toBeTruthy());
    await settleEffects();
    const appRow = screen.getByText("app").closest('[role="treeitem"]') as HTMLElement;
    fireEvent.click(appRow.querySelector('button[aria-label*="折叠 app"]') as HTMLElement);
    await waitFor(() => expect(screen.queryByText("server")).toBeNull());
    fireEvent.click(appRow.querySelector('button[aria-label*="展开 app"]') as HTMLElement);
    await waitFor(() => expect(screen.getByText("server")).toBeTruthy());
  });

  it("搜索值：过滤只保留命中与祖先链，并高亮命中", async () => {
    mockRead.mockResolvedValueOnce(content(YAML_SAMPLE));
    render(<YamlView entry={entry("yaml")} />);
    await waitFor(() => expect(screen.getByText("users")).toBeTruthy());
    await settleEffects();

    fireEvent.change(screen.getByLabelText("搜索键或值"), { target: { value: "deploy" } });
    await waitFor(() => expect(screen.getByText("deploy")).toBeTruthy());
    expect(screen.getByText("users")).toBeTruthy();
    expect(screen.queryByText("guest")).toBeNull();
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
    expect(screen.getByText(/命中 1\/1/)).toBeTruthy();
  });

  it("原文态展示 YAML 源文本，复制原文按钮复制源文本", async () => {
    const onToast = vi.fn();
    mockRead.mockResolvedValueOnce(content(YAML_SAMPLE));
    render(<YamlView entry={entry("yaml")} onToast={onToast} />);
    await waitFor(() => expect(screen.getByText("app")).toBeTruthy());
    await settleEffects();

    fireEvent.click(screen.getByRole("button", { name: "原文" }));
    await waitFor(() => expect(document.querySelector('[data-source-lang="yaml"]')).toBeTruthy());
    const source = document.querySelector('[data-source-lang="yaml"]') as HTMLElement;
    expect(source.textContent).toContain("name: r-dir");

    fireEvent.click(screen.getByRole("button", { name: "复制原文" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(YAML_SAMPLE));
    expect(onToast).toHaveBeenCalledWith("原文已复制");
  });

  it("解析失败：错误条 + 回退原文 + 树形按钮禁用", async () => {
    mockRead.mockResolvedValueOnce(content("app: [1, 2\n"));
    render(<YamlView entry={entry("yaml")} />);
    await waitFor(() => expect(screen.getByText(/YAML 解析失败/)).toBeTruthy());
    expect(document.querySelector('[data-source-lang="yaml"]')).toBeTruthy();
    expect((screen.getByRole("button", { name: "树形" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("多文档 YAML：根节点为数组，子文档可展开", async () => {
    mockRead.mockResolvedValueOnce(content("a: 1\n---\nb: 2\n"));
    render(<YamlView entry={entry("yaml")} />);
    await waitFor(() => expect(screen.getByText("a")).toBeTruthy());
    expect(rowTexts().some((text) => text.includes("[0]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("[1]"))).toBe(true);
  });
});

describe("TOML 树形预览（v0.61）", () => {
  it("解析 TOML 后渲染表与数组表，默认全展开", async () => {
    mockRead.mockResolvedValueOnce(content(TOML_SAMPLE));
    render(<TomlView entry={entry("toml")} />);
    await waitFor(() => expect(screen.getByText("server")).toBeTruthy());
    expect(screen.getByTestId("preview-toml")).toBeTruthy();
    expect(screen.getByText("users")).toBeTruthy();
    expect(screen.getByText("title")).toBeTruthy();
    expect(rowTexts().some((text) => text.includes("[0]"))).toBe(true);
    expect(rowTexts().some((text) => text.includes("guest"))).toBe(true);
  });

  it("搜索键命中并跳转", async () => {
    mockRead.mockResolvedValueOnce(content(TOML_SAMPLE));
    render(<TomlView entry={entry("toml")} />);
    await waitFor(() => expect(screen.getByText("server")).toBeTruthy());
    await settleEffects();
    const input = screen.getByLabelText("搜索键或值");
    fireEvent.change(input, { target: { value: "host" } });
    await waitFor(() => expect(screen.getByText(/命中 1\/1/)).toBeTruthy());
    expect(screen.getByText("host")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText(/命中 1\/1/)).toBeTruthy());
  });

  it("TOML 日期展示为 ISO 字符串", async () => {
    mockRead.mockResolvedValueOnce(content('date = 1979-05-27T07:32:00Z\n'));
    render(<TomlView entry={entry("toml")} />);
    await waitFor(() => expect(screen.getByText("date")).toBeTruthy());
    expect(screen.getByText(/1979-05-27T07:32:00\.000Z/)).toBeTruthy();
  });

  it("语法错误：错误条含行列号并回退原文", async () => {
    mockRead.mockResolvedValueOnce(content("[server]\nhost =\n"));
    render(<TomlView entry={entry("toml")} />);
    await waitFor(() => expect(screen.getByText(/TOML 解析失败/)).toBeTruthy());
    expect(screen.getByText(/第 2 行/)).toBeTruthy();
    expect(document.querySelector('[data-source-lang="toml"]')).toBeTruthy();
  });
});

// ---- v0.63 全屏模式：工具条按钮 / mod+Enter / Esc 退出 ----
describe("结构化预览全屏（v0.63）", () => {
  it("工具条全屏按钮与 Ctrl+Enter 回调；Esc 请求退出；未传回调时无按钮", async () => {
    mockRead.mockResolvedValueOnce(content(YAML_SAMPLE));
    const onToggle = vi.fn();
    const { rerender, unmount } = render(
      <YamlView entry={entry("yaml")} onToggleFullscreen={onToggle} />,
    );
    await waitFor(() => expect(screen.getByTestId("preview-yaml")).toBeTruthy());
    await settleEffects();
    const toggle = screen.getByRole("button", { name: /全屏/ });
    expect(toggle.textContent).toContain("全屏");
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
    // section 上的 mod+Enter（事件从树/搜索框冒泡）
    fireEvent.keyDown(screen.getByTestId("preview-yaml"), { key: "Enter", ctrlKey: true });
    expect(onToggle).toHaveBeenCalledTimes(2);
    // 全屏态 Esc → 退出（document 冒泡；搜索框 Esc 已 defaultPrevented 则让位）
    rerender(<YamlView entry={entry("yaml")} fullscreen onToggleFullscreen={onToggle} />);
    expect(screen.getByRole("button", { name: /退出全屏/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onToggle).toHaveBeenCalledTimes(3);
    unmount();
    // 未传回调 → 不出全屏按钮
    mockRead.mockResolvedValueOnce(content(TOML_SAMPLE));
    render(<TomlView entry={entry("toml")} />);
    await waitFor(() => expect(screen.getByTestId("preview-toml")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /全屏/ })).toBeNull();
  });
});

// ---- v0.63 全屏快捷键全局生效（焦点不在面板内） ----
describe("结构化预览全屏快捷键（v0.63）", () => {
  it("面板外 mod+Enter 也可切换；其他输入框与已打开弹层让位", async () => {
    mockRead.mockResolvedValueOnce(content(YAML_SAMPLE));
    const onToggle = vi.fn();
    render(<YamlView entry={entry("yaml")} onToggleFullscreen={onToggle} />);
    await waitFor(() => expect(screen.getByTestId("preview-yaml").textContent).toContain("server"));
    await settleEffects();

    // 焦点在 body（浏览列表/网格）→ 仍可切换
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true });
    expect(onToggle).toHaveBeenCalledTimes(1);
    // 其他输入框（地址栏/重命名）里的 mod+Enter 不抢键
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onToggle).toHaveBeenCalledTimes(1);
    input.remove();
    // 弹层打开（对话框/搜索面板）时让位
    pushModalLayer("test-modal", 50);
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true });
    expect(onToggle).toHaveBeenCalledTimes(1);
    resetModalLayers();
    // 关闭弹层后恢复
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true });
    expect(onToggle).toHaveBeenCalledTimes(2);
  });
});
