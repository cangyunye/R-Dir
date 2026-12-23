import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, ChevronDown, ChevronUp, Loader2, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { formatSize } from "@/lib/format";
import type { TransferProgress } from "@/lib/types";

/** Git 命令任务行数据（pull/push 流式输出，App 侧聚合） */
export interface GitTaskState {
  id: string;
  title: string;
  dir: string;
  /** 实时输出行（随 git-output 事件追加） */
  lines: string[];
  done: boolean;
  failed: boolean;
}

/** 任务面板行数据：App 侧把 transfer-progress 事件流按 id 聚合出的单任务快照 */
export interface TaskPanelTask {
  /** 事件帧 id（无 id 的帧按 phase 并入 anon: 槽位，如压缩） */
  id: string;
  phase: TransferProgress["phase"];
  /** 当前文件名 / 后端固定文案（「复制中…」等，帧契约原文） */
  label: string;
  doneFiles: number;
  totalFiles: number;
  /** 已传字节累计（已完成文件 + 当前文件进度，前端逐帧累积） */
  bytes: number;
  /** 已发现总字节（已完成 + 当前文件大小；多文件场景随进度增长） */
  totalBytes: number;
  /** 速度 B/s（前端 EMA 估算，仅进行中展示） */
  speed: number;
  /** 总进度百分比 0-100（文件数 + 当前文件字节折算；完全未知为 null） */
  pct: number | null;
  done: boolean;
  /** 结束态（label 是后端帧契约原文：已取消 / 传输失败 / 其余=完成） */
  doneKind: "done" | "failed" | "cancelled" | null;
  /** 发起时登记的源/目标展示名（配对失败为 null，退化为阶段文案） */
  meta: { src: string; dest: string } | null;
  /** 完成详情（如解压「已解压到 sample（3 项）」）：有则替代通用完成副文案 */
  detail?: string;
}

// { id, label } 数组声明（label: 字面量可被 LITERAL_PROP_FILES 提取），还原查找表；
// label 经 t() 翻译后拼进各阶段文案（自 StatusBar 迁来，键名/参数名与既有翻译包一致）
const PHASE_LABEL = Object.fromEntries(
  (
    [
      { id: "copy", label: "复制" },
      { id: "move", label: "移动" },
      { id: "upload", label: "上传" },
      { id: "download", label: "下载" },
      { id: "compress", label: "压缩" },
      { id: "extract", label: "解压" },
    ] as { id: TransferProgress["phase"]; label: string }[]
  ).map((s) => [s.id, s.label]),
);

/** 部分后端任务以固定文案作 label（复制/移动/压缩不逐文件改名）；
 *  此时不再拼接阶段名，避免渲染成「复制中：复制中…」（v0.18.1） */
const GENERIC_LABELS = new Set(["下载中…", "上传中…", "复制中…", "移动中…", "压缩中…", "解压中…"]);

/** 可停止的传输阶段：HTTP/SFTP 下载 + 本地复制/移动 + SFTP 上传 + 解压（v0.23 递归传输按任务 id 取消） */
const CANCELLABLE = new Set<TransferProgress["phase"]>(["download", "copy", "move", "upload", "extract"]);

/**
 * 任务面板（v0.54）：左下角浮动卡片，取代旧状态栏单槽传输指示。
 * 支持多任务并发行、进度条、字节/速度行与逐任务取消；本期仅取消，
 * 暂停/继续留待后端补暂停标志后接入。非 modal 浮层（不注册弹层栈、
 * 不拦全局快捷键），z 低于一切 modal 层。
 */
export function TaskPanel({
  tasks,
  gitTasks = [],
  onOpenGitTask,
  onDismissGitTask,
  onCancel,
  onClose,
  /** 面板高度变化上报（App 用它把中央气泡改为左下角且自适应堆叠在其上方） */
  onHeightChange,
}: {
  tasks: TaskPanelTask[];
  /** Git 命令任务行（pull/push 流式），点击行重开输出窗口 */
  gitTasks?: GitTaskState[];
  onOpenGitTask?: (id: string) => void;
  onDismissGitTask?: (id: string) => void;
  /** 取消进行中的任务（App 侧按 id 前缀路由 cancel_transfer / cancel_http_download） */
  onCancel?: (task: TaskPanelTask) => void;
  /** 关闭已结束的任务行（未等到自动清除时手动关） */
  onClose?: (task: TaskPanelTask) => void;
  onHeightChange?: (height: number) => void;
}) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(false);
  const rootRef = useRef<HTMLElement | null>(null);
  // 折叠态是 <button>、展开态是 <div>：回调 ref 双态通用（React 19 ref 型变不收宽引用）
  const setRoot = (el: HTMLElement | null) => {
    rootRef.current = el;
  };

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !onHeightChange) return;
    const ro = new ResizeObserver(() => onHeightChange(el.offsetHeight));
    ro.observe(el);
    onHeightChange(el.offsetHeight);
    return () => {
      ro.disconnect();
      onHeightChange(0);
    };
  }, [onHeightChange]);

  if (collapsed) {
    return (
      <button
        ref={setRoot}
        type="button"
        data-task-panel=""
        data-task-collapsed="true"
        onClick={() => setCollapsed(false)}
        className="fixed bottom-7 left-2 z-[45] flex h-7 items-center gap-1.5 rounded-full border bg-popover px-3 text-xs text-popover-foreground shadow-elevate"
        title={t("展开")}
      >
        <span className="font-medium">{t("任务")}</span>
        <span className="tabular-nums text-muted-foreground">{tasks.length + gitTasks.length}</span>
        <ChevronUp className="h-3 w-3 text-muted-foreground" />
      </button>
    );
  }

  return (
    <div
      ref={setRoot}
      data-task-panel=""
      className="fixed bottom-7 left-2 z-[45] flex max-h-[46vh] w-[360px] max-w-[92vw] flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-elevate"
    >
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-2">
        <span className="text-xs font-semibold">{t("任务")}</span>
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
          {t("{n} 个任务", { n: tasks.length + gitTasks.length })}
        </span>
        <button
          type="button"
          data-task-collapse=""
          onClick={() => setCollapsed(true)}
          title={t("收起")}
          className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {tasks.map((task) => (
          <TaskRow key={task.id} task={task} onCancel={onCancel} onClose={onClose} />
        ))}
        {gitTasks.map((g) => (
          <div
            key={g.id}
            data-git-task-row=""
            data-git-task-id={g.id}
            onClick={() => onOpenGitTask?.(g.id)}
            className={cn(
              "mt-1 cursor-pointer rounded-md bg-muted/40 px-2 py-1.5",
              g.done && "opacity-70",
            )}
            title={g.lines.length > 0 ? g.lines[g.lines.length - 1] : undefined}
          >
            <div className="flex items-center gap-1.5">
              {!g.done && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />}
              {g.done && !g.failed && <Check className="h-3.5 w-3.5 shrink-0 text-ok" />}
              {g.failed && <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />}
              <span className={cn("min-w-0 flex-1 truncate text-xs", g.failed && "text-destructive")}>
                {g.title}
              </span>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {g.done ? (g.failed ? t("失败") : t("完成")) : t("进行中…")}
              </span>
              <button
                type="button"
                data-git-task-close=""
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissGitTask?.(g.id);
                }}
                title={t("关闭")}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TaskRow({
  task,
  onCancel,
  onClose,
}: {
  task: TaskPanelTask;
  onCancel?: (task: TaskPanelTask) => void;
  onClose?: (task: TaskPanelTask) => void;
}) {
  const t = useT();
  // 阶段名经翻译后参与拼接（GENERIC_LABELS / 「已取消」「传输失败」是后端帧 label 契约，按原文比较）
  const phaseLabel = t(PHASE_LABEL[task.phase]);
  const cancellable = !task.done && CANCELLABLE.has(task.phase);
  const failed = task.doneKind === "failed";
  const succeeded = task.done && task.doneKind === "done";
  const cancelled = task.doneKind === "cancelled";
  const state = succeeded ? "success" : failed ? "failed" : cancelled ? "cancelled" : "running";
  const statusLabel = succeeded
    ? t("成功")
    : failed
      ? t("失败")
      : cancelled
        ? t("已取消")
        : t("进行中…");
  const pctText = succeeded ? "100%" : !task.done && task.pct != null ? `${task.pct}%` : null;

  // 行标题：优先用发起时登记的「{阶段} {源} 到 {目标}」；配对失败退化为旧状态栏文案
  let title: string;
  if (task.meta) {
    title =
      task.phase === "compress"
        ? t("压缩 {src}", { src: task.meta.src })
        : t("{phase} {src} 到 {dest}", {
            phase: phaseLabel,
            src: task.meta.src,
            dest: task.meta.dest,
          });
  } else if (!task.done) {
    title = GENERIC_LABELS.has(task.label)
      ? t("{phase}中…", { phase: phaseLabel })
      : t("{phase}中：{label}", { phase: phaseLabel, label: task.label });
  } else {
    title =
      task.doneKind === "cancelled"
        ? t("已取消")
        : task.doneKind === "failed"
          ? t("{phase}失败", { phase: phaseLabel })
          : t("{phase}完成", { phase: phaseLabel });
  }

  // 结束态副文案（有元数据时标题保留「复制 X 到 Y」，完成/失败信息落在这里；
  // 已取消已由左侧状态列表达，不再重复；带 detail 时优先展示具体结果）
  const statusText =
    !task.meta || !task.done || cancelled
      ? null
      : task.doneKind === "failed"
        ? t("{phase}失败", { phase: phaseLabel })
        : t("{phase}完成", { phase: phaseLabel });
  const footerText = task.done && task.detail ? task.detail : statusText;

  // 字节行：有已知字节才展示；速度仅进行中且有字节时展示
  const hasBytes = task.bytes > 0;
  const bytesText = !hasBytes
    ? null
    : task.totalBytes > 0
      ? `${formatSize(task.bytes)} / ${formatSize(task.totalBytes)}`
      : formatSize(task.bytes);
  const speedText =
    !task.done && hasBytes && task.speed > 0
      ? t("{size}/秒", { size: formatSize(task.speed) })
      : null;

  return (
    <div
      data-task-row=""
      data-task-state={state}
      className={cn(
        "flex overflow-hidden rounded-md",
        !task.done && "bg-muted/40",
        succeeded && "bg-ok/10",
        failed && "bg-destructive/10",
        cancelled && "bg-muted/30 opacity-70",
      )}
    >
      {/* 状态列（左上角）：进行中/成功/失败/已取消；成功态用绿色荧光字体，
          100% 时由 CSS 触发一次性刷新动画，替代额外弹出的「已粘贴」气泡 */}
      <div
        data-task-status={state}
        className={cn(
          "flex w-[64px] shrink-0 flex-col items-center justify-center gap-0.5 border-r px-1 py-1.5 text-center",
          !task.done && "border-border/60 text-muted-foreground",
          succeeded && "border-ok/30 text-ok",
          failed && "border-destructive/30 text-destructive",
          cancelled && "border-border/60 text-muted-foreground",
        )}
      >
        <span className="flex items-center gap-0.5 text-[11px] font-semibold leading-none">
          {!task.done && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
          {succeeded && <Check className="h-3 w-3 shrink-0" />}
          {failed && <AlertCircle className="h-3 w-3 shrink-0" />}
          {cancelled && <Minus className="h-3 w-3 shrink-0" />}
          {statusLabel}
        </span>
        {pctText && (
          <span className="text-[10px] tabular-nums leading-none opacity-85">{pctText}</span>
        )}
      </div>
      <div className="min-w-0 flex-1 px-2 py-1.5">
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs",
              failed && "text-destructive",
            )}
            title={title}
          >
            {title}
          </span>
          {cancellable && onCancel && (
            <button
              type="button"
              data-task-cancel=""
              onClick={() => onCancel(task)}
              title={t("停止{phase}", { phase: phaseLabel })}
              className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {task.done && onClose && (
            <button
              type="button"
              data-task-close=""
              onClick={() => onClose(task)}
              title={t("关闭")}
              className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {(!task.done || succeeded) && (
          <div
            data-task-progress=""
            className={cn(
              "mt-1.5 h-1 overflow-hidden rounded-full",
              succeeded ? "bg-ok/20" : "bg-muted",
            )}
          >
            <div
              data-task-progress-fill=""
              className={cn(
                "h-full rounded-full transition-[width] duration-150",
                succeeded ? "bg-ok" : "bg-primary",
              )}
              style={{ width: `${succeeded ? 100 : task.pct ?? 0}%` }}
            />
          </div>
        )}
        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
          <span
            className={cn(
              "min-w-0 truncate",
              failed && "text-destructive",
              task.done && task.detail && "text-foreground/85",
            )}
            title={task.detail}
          >
            {footerText}
          </span>
          {(bytesText || speedText) && (
            <span className="ml-auto shrink-0 tabular-nums">
              {bytesText}
              {bytesText && speedText ? " · " : ""}
              {speedText}
            </span>
          )}
          {!task.done && !bytesText && task.totalFiles > 1 && (
            <span className="ml-auto shrink-0 tabular-nums">
              {task.doneFiles}/{task.totalFiles}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
