import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TaskPanel, type TaskPanelTask } from "./TaskPanel";

const task = (over: Partial<TaskPanelTask>): TaskPanelTask => ({
  id: "t1",
  phase: "copy",
  label: "a.zip",
  doneFiles: 0,
  totalFiles: 1,
  bytes: 5 * 1024 * 1024,
  totalBytes: 10 * 1024 * 1024,
  speed: 1024 * 1024,
  pct: 50,
  done: false,
  doneKind: null,
  meta: { src: "a.zip", dest: "备份" },
  ...over,
});

describe("TaskPanel 任务面板（v0.54）", () => {
  it("进行中：元数据标题「复制 a.zip 到 备份」+ 字节/速度行 + 取消按钮回调", () => {
    const onCancel = vi.fn();
    render(<TaskPanel tasks={[task({})]} onCancel={onCancel} />);
    expect(screen.getByText("复制 a.zip 到 备份")).toBeTruthy();
    expect(screen.getByText(/5.0M \/ 10.0M/)).toBeTruthy();
    expect(screen.getByText(/1.0M\/秒/)).toBeTruthy();
    expect(screen.getByText("1 个任务")).toBeTruthy();
    fireEvent.click(screen.getByTitle("停止复制"));
    expect(onCancel).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
  });

  it("无元数据：退化为旧状态栏文案（固定 label 不重复拼接阶段名）", () => {
    render(
      <TaskPanel
        tasks={[task({ meta: null, label: "复制中…" })]}
      />,
    );
    expect(screen.getByText("复制中…")).toBeTruthy();
  });

  it("无元数据且逐文件 label：拼接「下载中：a.md」；字节未知时显示文件计数", () => {
    render(
      <TaskPanel
        tasks={[
          task({
            id: "d1",
            phase: "download",
            label: "a.md",
            meta: null,
            bytes: 0,
            totalBytes: 0,
            totalFiles: 3,
            doneFiles: 1,
          }),
        ]}
      />,
    );
    expect(screen.getByText("下载中：a.md")).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();
  });

  it("完成行：标题保留 + 副文案「复制完成」，无停止按钮，有关闭按钮", () => {
    const onClose = vi.fn();
    render(<TaskPanel tasks={[task({ done: true, doneKind: "done", pct: 100 })]} onClose={onClose} />);
    expect(screen.getByText("复制 a.zip 到 备份")).toBeTruthy();
    expect(screen.getByText("复制完成")).toBeTruthy();
    expect(screen.queryByTitle("停止复制")).toBeNull();
    fireEvent.click(screen.getByTitle("关闭"));
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
  });

  it("失败行：副文案「复制失败」且标题红色（destructive）", () => {
    render(<TaskPanel tasks={[task({ done: true, doneKind: "failed" })]} />);
    expect(screen.getByText("复制失败")).toBeTruthy();
    expect(screen.getByText("复制 a.zip 到 备份").className).toContain("text-destructive");
  });

  it("已取消行：副文案「已取消」", () => {
    render(<TaskPanel tasks={[task({ done: true, doneKind: "cancelled" })]} />);
    expect(screen.getByText("已取消")).toBeTruthy();
  });

  it("多任务：计数正确，逐行独立", () => {
    render(
      <TaskPanel
        tasks={[
          task({ id: "t1" }),
          task({ id: "t2", phase: "upload", meta: { src: "b.png", dest: "server" } }),
        ]}
      />,
    );
    expect(screen.getByText("2 个任务")).toBeTruthy();
    expect(screen.getByText("复制 a.zip 到 备份")).toBeTruthy();
    expect(screen.getByText("上传 b.png 到 server")).toBeTruthy();
  });

  it("折叠：收起为小药丸，点回展开", () => {
    render(<TaskPanel tasks={[task({})]} />);
    fireEvent.click(screen.getByTitle("收起"));
    expect(screen.getByText("任务")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.queryByText("复制 a.zip 到 备份")).toBeNull();
    fireEvent.click(screen.getByTitle("展开"));
    expect(screen.getByText("复制 a.zip 到 备份")).toBeTruthy();
  });

  it("压缩任务：标题用「压缩 {src}」模板", () => {
    render(<TaskPanel tasks={[task({ id: "c1", phase: "compress", meta: { src: "照片 等 3 项", dest: "" } })]} />);
    expect(screen.getByText("压缩 照片 等 3 项")).toBeTruthy();
  });
});
