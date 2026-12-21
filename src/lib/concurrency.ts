/**
 * 通用并发调度：最多 limit 个 worker 同时处理 items，结果按输入顺序返回。
 * worker 抛错时记录为 rejected 条目而不中断其它任务（由调用方汇总报错）。
 */
export type SettledResult<T> =
  | { status: "fulfilled"; value: T }
  | { status: "rejected"; reason: unknown };

export async function mapWithConcurrency<I, O>(
  items: readonly I[],
  limit: number,
  worker: (item: I, index: number) => Promise<O>,
): Promise<SettledResult<O>[]> {
  const results: SettledResult<O>[] = new Array(items.length);
  if (items.length === 0) return results;
  const width = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let next = 0;
  const run = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      try {
        results[i] = { status: "fulfilled", value: await worker(items[i], i) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: width }, () => run()));
  return results;
}
