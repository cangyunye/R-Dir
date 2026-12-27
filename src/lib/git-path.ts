/**
 * Git 虚拟视图路径（v0.66）：`git://<本地仓库路径>[?view=changes|history]`
 *
 * 纯函数（便于单测）。窗格的 `pane.path` 始终存**真实**仓库目录——`git://` 只是
 * 地址栏 / 导航历史 / 会话快照里的虚拟写法，由这里与 App 的 navigate 互转；
 * 这样刷新、终端、新建等文件系统命令拿到的永远是真实路径，不会串进 scheme。
 */

export type GitView = "changes" | "history";

/** 只认 scheme；路径部分可空（`git://` 单独输入归为「缺路径」而非「不是 git://」） */
const GIT_URL_RE = /^git:\/\/(.*)$/i;
/** Windows 盘符开头（c:/… 或 c:\…） */
const DRIVE_RE = /^[a-zA-Z]:[\\/]/;

export function isGitUrl(s: string): boolean {
  return GIT_URL_RE.test(s.trim());
}

/** 解析失败原因码（文案由渲染端按码查表过 t()，保证 L10n extract 能扫到字面量） */
export type GitUrlError = "unrecognized" | "no-path" | "not-absolute";

export interface GitUrlParse {
  ok: boolean;
  /** 仓库路径（反斜杠归一为 /、去尾斜杠、盘符大写）；失败为空串 */
  path: string;
  view: GitView;
  /** 写法被归一过（斜杠 / 尾斜杠 / URL 编码 / 盘符大小写） */
  normalized: boolean;
  /** 失败原因码 */
  error?: GitUrlError;
}

/** 解析地址栏 / 历史记录里的 git:// 写法。只做写法归一，不碰文件系统——
 *  子目录 → 仓库根的归一由后端 rev-parse 完成。 */
export function parseGitUrl(input: string): GitUrlParse {
  const raw = input.trim();
  const m = raw.match(GIT_URL_RE);
  if (!m) {
    return { ok: false, path: "", view: "changes", normalized: false, error: "unrecognized" };
  }
  let rest = m[1];
  let view: GitView = "changes";
  const q = rest.indexOf("?");
  if (q >= 0) {
    const v = new URLSearchParams(rest.slice(q + 1)).get("view");
    if (v === "history" || v === "changes") view = v;
    rest = rest.slice(0, q);
  }
  let decoded = rest;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    // 非法 % 序列按原文处理
  }
  let path = decoded.replace(/\\/g, "/").replace(/\/+$/, "");
  if (DRIVE_RE.test(path)) path = path[0].toUpperCase() + path.slice(1);
  if (!path) {
    return { ok: false, path: "", view, normalized: false, error: "no-path" };
  }
  if (!(path.startsWith("/") || DRIVE_RE.test(path))) {
    return { ok: false, path: "", view, normalized: false, error: "not-absolute" };
  }
  return { ok: true, path, view, normalized: path !== rest };
}

/** 真实仓库路径 → git:// 写法（反斜杠归一斜杠、去尾斜杠；view 省略 / changes 不带查询串） */
export function gitUrlOf(path: string, view?: GitView): string {
  const p = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const v = view && view !== "changes" ? `?view=${view}` : "";
  return `git://${p}${v}`;
}

/** 两路径是否同一仓库（斜杠 / 尾斜杠归一；Windows 盘符路径忽略大小写） */
export function sameRepoPath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const na = norm(a);
  const nb = norm(b);
  if (na === nb) return true;
  return DRIVE_RE.test(na) && DRIVE_RE.test(nb) && na.toLowerCase() === nb.toLowerCase();
}

/** Git 页签标题：`<目录名> · Git` */
export function gitTabTitle(repoPath: string): string {
  const name = repoPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || repoPath;
  return `${name} · Git`;
}

/** Git 页签识别色（琥珀；十六进制是为了让 TabBar 的 fgOnTagColor 按亮度选深色前景） */
export const GIT_TAB_COLOR = "#e8962b";

/** 导航历史里的写法：路径**原样**保留（Windows 反斜杠路径原样存取——后退 / 前进恢复时
 *  pane.path 与当初逐字符一致，不混入正斜杠形态）；显示用 {@link gitUrlOf}。 */
export function gitHistoryEntry(path: string, view?: GitView): string {
  const v = view && view !== "changes" ? `?view=${view}` : "";
  return `git://${path}${v}`;
}

/** 导航历史条目 → 原样路径与子视图（非 git:// 返回 null；不做任何归一） */
export function parseGitHistoryEntry(entry: string): { path: string; view: GitView } | null {
  if (!/^git:\/\//i.test(entry)) return null;
  const rest = entry.slice("git://".length);
  const q = rest.indexOf("?");
  const path = q >= 0 ? rest.slice(0, q) : rest;
  const view = q >= 0 && rest.slice(q + 1) === "view=history" ? "history" : "changes";
  return { path, view };
}
