import { describe, it, expect } from "vitest";
import { mapWithConcurrency } from "./concurrency";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("mapWithConcurrency", () => {
  it("并发峰值不超过 limit，结果按输入顺序返回", async () => {
    let active = 0;
    let maxActive = 0;
    const gates: (() => void)[] = [];
    const p = mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 5, async (n) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((r) => gates.push(r));
      active--;
      return n * 2;
    });
    await tick();
    expect(active).toBe(5);
    expect(gates.length).toBe(5);
    while (gates.length > 0) {
      gates.shift()!();
      await tick();
    }
    const results = await p;
    expect(maxActive).toBe(5);
    expect(results.map((r) => (r.status === "fulfilled" ? r.value : null))).toEqual([
      2, 4, 6, 8, 10, 12, 14,
    ]);
  });

  it("单项失败不打断其它项，均已结算", async () => {
    const ran: number[] = [];
    const results = await mapWithConcurrency([1, 2, 3], 2, async (n) => {
      ran.push(n);
      if (n === 2) throw new Error("boom");
      return n * 10;
    });
    expect(ran.sort()).toEqual([1, 2, 3]);
    expect(results[0]).toEqual({ status: "fulfilled", value: 10 });
    expect(results[1].status).toBe("rejected");
    expect(results[2]).toEqual({ status: "fulfilled", value: 30 });
  });

  it("空列表与 limit 大于条目数", async () => {
    expect(await mapWithConcurrency([], 5, async () => 1)).toEqual([]);
    const results = await mapWithConcurrency(["a", "b"], 5, async (s) => s.toUpperCase());
    expect(results).toEqual([
      { status: "fulfilled", value: "A" },
      { status: "fulfilled", value: "B" },
    ]);
  });
});
