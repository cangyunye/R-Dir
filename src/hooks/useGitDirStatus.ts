import { useEffect, useState } from "react";
import { gitStatusDir } from "@/lib/api";
import { buildGitStatusMap, type GitRowStatus } from "@/lib/git-status";

const EMPTY = new Map<string, GitRowStatus>();

/** 会话级缓存：dir → 探测结果（含 null = 探测失败/非仓库）。
 *  重挂载/切标签（Activity LRU 淘汰后重建）时同步命中——git 状态列不再
 *  「消失 → 400ms 防抖 + 子进程 → 重现」地重放展开；bump/fs_watch 仍走防抖
 *  重探并回写缓存，数据新鲜度语义不变。缓存随会话存活（无上限：目录数有限）。 */
const cache = new Map<string, Map<string, GitRowStatus> | null>();

/** 测试用：清空会话缓存（模块级状态跨用例残留） */
export function clearGitDirStatusCache() {
  cache.clear();
}

/** 目录级 git 状态探测（详情列表角标数据源）。
 *  - `dir = null`（非本地路径/插件停用）→ null，不探测；
 *  - 400ms 防抖：fs_watch/连续刷新（entries 引用变化）合并成一次 git 子进程；
 *  - 探测失败（非仓库/无 git）→ null，调用方不渲染角标。 */
export function useGitDirStatus(
  dir: string | null,
  bump?: unknown,
): Map<string, GitRowStatus> | null {
  const [map, setMap] = useState<Map<string, GitRowStatus> | null>(() =>
    dir ? cache.get(dir) ?? null : null,
  );
  // 切目录即同步切到目标目录的缓存态（未探过 = null）：旧目录的 map 不许带到
  // 新目录；缓存命中的目录瞬间就有列（bump 重探不触发本效果）
  useEffect(() => {
    setMap(dir ? cache.get(dir) ?? null : null);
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
          if (!alive) return;
          const m = entries.length ? buildGitStatusMap(entries) : EMPTY;
          cache.set(dir, m);
          setMap(m);
        })
        .catch(() => {
          if (alive) {
            cache.set(dir, null);
            setMap(null);
          }
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [dir, bump]);
  return map;
}
