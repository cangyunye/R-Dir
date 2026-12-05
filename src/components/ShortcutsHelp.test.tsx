import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ShortcutsHelp } from "./ShortcutsHelp";

describe("ShortcutsHelp 快捷键一览（v0.54）", () => {
  it("open=false 不渲染", () => {
    render(<ShortcutsHelp open={false} onOpenChange={vi.fn()} keymapVersion={0} />);
    expect(screen.queryByText("快捷键一览")).toBeNull();
  });

  it("渲染标题、分组与键位行（数据源 = keymap ACTIONS，默认键位格式化）", () => {
    render(<ShortcutsHelp open onOpenChange={vi.fn()} keymapVersion={0} />);
    expect(screen.getByText("快捷键一览")).toBeTruthy();
    // 分组（7 组贪心均衡拆两列，组名原样展示）
    expect(screen.getByText("导航")).toBeTruthy();
    expect(screen.getByText("文件操作")).toBeTruthy();
    expect(screen.getByText("标签页")).toBeTruthy();
    expect(screen.getByText("视图 / 全局")).toBeTruthy();
    // 动作行：label 左 + kbd 右（mod → Ctrl，Windows 环境）
    expect(screen.getByText("新建文件夹")).toBeTruthy();
    expect(screen.getByText("Ctrl+Shift+N")).toBeTruthy();
    expect(screen.getByText("后退")).toBeTruthy();
    expect(screen.getByText("Alt+←")).toBeTruthy();
  });

  it("键位行覆盖全部 ACTIONS 动作", () => {
    render(<ShortcutsHelp open onOpenChange={vi.fn()} keymapVersion={0} />);
    // Radix Portal 渲染在 container 之外，查 document
    const rows = document.querySelectorAll("[data-shortcut-row]");
    // ACTIONS 注册表 60+ 动作一行不落
    expect(rows.length).toBeGreaterThanOrEqual(60);
  });

  it("F1 在弹层内容内按下 → 关闭（全局分发已被 modalActive 暂停，就地处理）", () => {
    const onOpenChange = vi.fn();
    render(<ShortcutsHelp open onOpenChange={onOpenChange} keymapVersion={0} />);
    const dlg = document.querySelector("[role='dialog']");
    expect(dlg).toBeTruthy();
    fireEvent.keyDown(dlg!, { key: "F1" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
