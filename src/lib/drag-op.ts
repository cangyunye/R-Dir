import { hasScheme } from "@/lib/cmdline";
import { isSftpPath } from "@/lib/sftp-path";

export type DragOp = "copy" | "move";

/** 本地文件系统路径（没有 URL scheme，Windows 盘符不算 scheme） */
function isLocalPath(path: string): boolean {
  return !hasScheme(path);
}

/**
 * 解析拖拽投放操作：
 * - 本地 → 本地：默认剪切/移动（Alt/Option = 复制）
 * - SFTP → SFTP：默认复制（Alt/Option = 同服务器移动，保留既有能力）
 * - 本地 ↔ SFTP、NFS、HTTP：统一下载/上传语义，固定 copy，绝不删除源文件
 */
export function resolveDragOp(
  paths: readonly string[],
  destPath: string | null | undefined,
  modifierActive: boolean,
): DragOp {
  if (destPath && isLocalPath(destPath)) {
    const allLocal = paths.length > 0 && paths.every(isLocalPath);
    return allLocal ? (modifierActive ? "copy" : "move") : "copy";
  }
  if (destPath && isSftpPath(destPath)) {
    const allSftp = paths.length > 0 && paths.every(isSftpPath);
    return allSftp ? (modifierActive ? "move" : "copy") : "copy";
  }
  if (destPath) return "copy";
  // 尚未命中落点：按拖拽源类型给拖影一个稳定的临时操作（本地起拖即移动，远程即上传/下载）
  if (paths.length > 0 && paths.every(isLocalPath)) return modifierActive ? "copy" : "move";
  return "copy";
}
