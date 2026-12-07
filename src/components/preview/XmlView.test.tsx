import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

import { XmlView } from "./XmlView";
import { readTextFile, xmlOutline } from "@/lib/api";
import type { FileEntry, XmlOutline } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  xmlOutline: vi.fn(),
  readTextFile: vi.fn(),
}));

const mockOutline = vi.mocked(xmlOutline);
const mockRead = vi.mocked(readTextFile);

function entry(over: Partial<FileEntry> = {}): FileEntry {
  return {
    name: "AndroidManifest.xml",
    path: "/mock/xml/AndroidManifest.xml",
    is_dir: false,
    is_symlink: false,
    size: 512,
    modified: 1700000000000,
    created: 1700000000000,
    permissions: "-rw-r--r--",
    extension: "xml",
    ...over,
  };
}

const outline: XmlOutline = {
  root: {
    tag: "manifest",
    attrs: [{ name: "package", value: "com.example.mewmew" }],
    text: "",
    line: 2,
    children: [
      {
        tag: "uses-permission",
        attrs: [{ name: "android:name", value: "android.permission.INTERNET" }],
        text: "",
        line: 3,
        children: [],
      },
      {
        tag: "application",
        attrs: [{ name: "android:name", value: ".App" }],
        text: "",
        line: 4,
        children: [
          {
            tag: "activity",
            attrs: [{ name: "android:name", value: ".MainActivity" }],
            text: "",
            line: 5,
            children: [],
          },
        ],
      },
    ],
  },
  nodeCount: 4,
  truncated: false,
  encoding: "UTF-8",
  lossy: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockOutline.mockResolvedValue(outline);
  mockRead.mockResolvedValue({
    path: "/mock/xml/AndroidManifest.xml",
    localPath: "/mock/xml/AndroidManifest.xml",
    isTemp: false,
    lossy: false,
    text: '<manifest package="com.example.mewmew">\n  <application android:name=".App">\n    <activity android:name=".MainActivity" />\n  </application>\n</manifest>',
    encoding: "UTF-8",
  });
});

describe("XmlView 树形预览（v0.57）", () => {
  it("加载后渲染元素/属性；默认展开 root + 一级（application 子项可见）", async () => {
    render(<XmlView entry={entry()} />);
    await waitFor(() => expect(screen.getByTestId("preview-xml")).toBeTruthy());
    // outline 到达后还有一次 defaultExpanded effect；先等 application 出现再断言属性行。
    await waitFor(() => expect(screen.getByText("application")).toBeTruthy());
    expect(screen.getByText("manifest")).toBeTruthy();
    expect(screen.getByText("package")).toBeTruthy();
    expect(screen.getByText(/com\.example\.mewmew/)).toBeTruthy();
    expect(screen.getByText("activity")).toBeTruthy();
    // 折叠 application 后 activity 消失，再展开恢复
    const appRow = screen.getByText("application").closest('[role="treeitem"]') as HTMLElement;
    const toggle = within(appRow).getByRole("button", { name: /折叠 application/ });
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByText("activity")).toBeNull());
    fireEvent.click(within(appRow).getByRole("button", { name: /展开 application/ }));
    await waitFor(() => expect(screen.getByText("activity")).toBeTruthy());
  });

  it("搜索 activity：自动展开祖先、命中计数与高亮", async () => {
    render(<XmlView entry={entry()} />);
    await waitFor(() => expect(screen.getByText("manifest")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("搜索标签、属性或文本"), {
      target: { value: "activity" },
    });
    await waitFor(() => expect(screen.getByText("activity")).toBeTruthy());
    expect(screen.getByText(/1 \/ 2/)).toBeTruthy();
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
  });

  it("切到源码：懒读 readTextFile 并渲染行号", async () => {
    render(<XmlView entry={entry()} />);
    await waitFor(() => expect(screen.getByText("manifest")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "源码" }));
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/mock/xml/AndroidManifest.xml"));
    await waitFor(() => expect(document.querySelector("[data-xml-source]")).toBeTruthy());
    expect(document.querySelector("[data-xml-source]")?.textContent).toContain("manifest");
  });

  it("二进制/无根节点回退：不伪造树，给两个出口", async () => {
    mockOutline.mockResolvedValueOnce({
      root: null,
      nodeCount: 0,
      truncated: false,
      encoding: "二进制",
      lossy: false,
      issue: { kind: "binary", message: "疑似二进制文件，不支持按文本读取" },
    });
    render(<XmlView entry={entry({ name: "resources.arsc", extension: "arsc" })} />);
    await waitFor(() => expect(screen.getByText("无法以树形预览")).toBeTruthy());
    expect(screen.getByText("以文本方式打开")).toBeTruthy();
    expect(screen.getByText("复制文件路径")).toBeTruthy();
  });

  it("畸形 XML：部分树 + 行号提示 + 查看源码", async () => {
    mockOutline.mockResolvedValueOnce({
      ...outline,
      issue: { kind: "parse", line: 3, message: "XML 提前结束（缺少闭合标签）" },
    });
    render(<XmlView entry={entry()} />);
    await waitFor(() => expect(screen.getByText("XML 不完整 · 第 3 行")).toBeTruthy());
    expect(screen.getByText("manifest")).toBeTruthy();
    expect(screen.getByText("查看源码")).toBeTruthy();
  });
});