/**
 * 粘贴来源裁决（v0.64.1）：应用内剪贴板与系统剪贴板，谁更新用谁。
 *
 * 两份剪贴板是两份数据：资源管理器 / Finder 里复制、剪切只改系统剪贴板，应用内
 * 那份（App.tsx clipboard state）毫不知情。旧逻辑「应用内非空就不看系统剪贴板」，
 * 外部刚复制的文件粘不进来，粘出来的是应用内上次记录的旧内容。
 *
 * 靠「快照指纹」判断谁更新，不清空、不改写用户的系统剪贴板：
 * - 应用内每次复制/剪切后，给当时的系统剪贴板文件列表拍快照（systemClipboardKey），
 *   随状态存进 sysKey；
 * - 粘贴时重读系统剪贴板并比对——一致 = 期间没有别的应用动过文件列表，应用内状态
 *   就是最新的（远程路径的复制只占应用内剪贴板，不会被系统里更早的本地文件列表顶掉）；
 *   不一致且系统里有文件列表 = 别的应用复制/剪切过，以系统为准。
 */
import type { ClipOp, ClipboardState } from "./types";
import type { ClipboardFiles } from "./api";

/** 两批路径是否同一份（逐项、按序相等） */
export function samePathList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((p, i) => p === b[i]);
}

/**
 * 系统剪贴板文件列表的指纹（剪切语义 + 路径序列）。null = 读不到（web 模式 /
 * 不支持的平台 / 被其它进程占用），与「读到了但为空」区分开。
 */
export function systemClipboardKey(sys: ClipboardFiles | null | undefined): string | null {
  if (!sys || !Array.isArray(sys.paths)) return null;
  return `${sys.cut ? "cut" : "copy"}|${JSON.stringify(sys.paths)}`;
}

export interface PasteFiles {
  kind: "files";
  op: ClipOp;
  paths: string[];
  /** 内容来自系统剪贴板而非应用内状态的镜像：应用内状态需对齐过去 */
  fresh: boolean;
}

export type PasteSource = PasteFiles | { kind: "none" };

/**
 * 粘贴该用哪份剪贴板。
 * @param app   应用内剪贴板状态（可为空）
 * @param sys   粘贴瞬间读到的系统剪贴板；null = 读取失败
 */
export function resolvePasteSource(
  app: ClipboardState | null | undefined,
  sys: ClipboardFiles | null | undefined,
): PasteSource {
  const appPaths = app?.paths ?? [];
  const hasApp = appPaths.length > 0;
  const useApp = (): PasteFiles => ({ kind: "files", op: app!.op, paths: appPaths, fresh: false });

  const key = systemClipboardKey(sys);
  // 读不到系统剪贴板：退回应用内（web 模式、Linux 等只有应用内剪贴板可用）
  if (key === null) return hasApp ? useApp() : { kind: "none" };
  // 与复制/剪切时的快照一致：期间没有别的应用动过文件列表
  if (hasApp && app!.sysKey != null && app!.sysKey === key) return useApp();

  const sysPaths = sys!.paths;
  // 系统里没有文件列表（被文本等覆盖）：沿用应用内剪贴板——应用内复制不受
  // 之后复制一段文本的影响
  if (sysPaths.length === 0) return hasApp ? useApp() : { kind: "none" };

  // 别的应用复制/剪切过：以系统为准。剪切语义——Windows 的系统剪贴板带标志
  // （cut 为布尔），以它为准；macOS 放不下剪切（cut 为 null），同一批路径时沿用
  // 应用内 op，否则按复制
  let cut = sys!.cut === true;
  if (sys!.cut == null && hasApp && app!.op === "cut" && samePathList(appPaths, sysPaths)) {
    cut = true;
  }
  return { kind: "files", op: cut ? "cut" : "copy", paths: sysPaths, fresh: true };
}
