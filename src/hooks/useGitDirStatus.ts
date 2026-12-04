import { useEffect, useState } from "react";
import { gitStatusDir } from "@/lib/api";
import { buildGitStatusMap, type GitRowStatus } from "@/lib/git-status";

const EMPTY = new Map<string, GitRowStatus>();

/** 目录级 git 状态探测（详情列表角标数据源）。
 *  - `dir = null`（非本地路径/插件停用）→ null，不探测；
 *  - 400ms 防抖：fs_watch/连续刷新（entries 引用变化）合并成一次 git 子进程；
 *  - 探测失败（非仓库/无 git）→ null，调用方不渲染角标。 */
export function useGitDirStatus(
  dir: string | null,
  bump?: unknown,
): Map<string, GitRowStatus> | null {
  const [map, setMap] = useState<Map<string, GitRowStatus> | null>(null);
  // 切目录即清（bump 重探不触发）：上一目录的 map 不许带到新目录——
  // 否则从仓库切进非仓库目录时，旧状态列/角标会残留到新探测完成（400ms 防抖 + 子进程耗时）
  useEffect(() => {
    setMap(null);
  }, [dir]);
  useEffect(() => {
    if (!dir) {
      setMap(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      gitStatusDir(dir)
        .then((entries) => {
          if (alive) setMap(entries.length ? buildGitStatusMap(entries) : EMPTY);
        })
        .catch(() => {
          if (alive) setMap(null);
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [dir, bump]);
  return map;
}
