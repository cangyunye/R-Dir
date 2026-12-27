import { act } from "@testing-library/react";

/**
 * 等「不在 act 内的异步更新」提交后的 passive effect 执行完，再继续操作。
 *
 * 组件在 Promise 回调里 setState（如 read_text_file 读完后建树）时，waitFor 一看到新 DOM
 * 就让用例继续，而这次提交的 passive effect 要到下一个宏任务才执行；用例若此时 fireEvent，
 * 这次同步提交会先把上一轮的 passive effect 冲出来——JsonTreePanel 的重置效应
 * （setQuery('')、重算展开集…）于是把刚输入的搜索词 / 刚点的折叠清掉
 * （实测 3 个并行 worker 下约 0.9%/次：8/900）。调度器排的 flushPassiveEffects 一定先于
 * 之后排入的 setImmediate 执行，让出一次即可（同一压测 0/900）。
 */
export async function settleEffects(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
}
