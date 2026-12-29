import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * fix/search-drag 真机加固：OLE 分支 invoke 失败（探测通过但会话期命令报错）→
 * 不再死在 finishSearchDrag("cancelled")，立即回落页内指针链——鼠标仍按着，
 * 应用内拖拽（拖到窗格=复制）照常可用。
 *
 * 浏览器 e2e 无法驱动真实 DoDragDrop，故用两个旗标构造确定性时序：
 * - rdir.e2e.ole-probe=1：mock drag_out_files 桩生效 → 空列表探测成功 →
 *   canNativeDragOut()=true → startSearchDrag 走 OLE 分支；
 * - rdir.e2e.ole-fail=1：带路径的 invoke 抛错 → catch → beginPointerDrag 接管。
 * dragstart 用合成 DragEvent 派发（Playwright 鼠标序列无法触发 HTML5 dragstart），
 * 随后 window 级 mousemove/mouseup 驱动指针链落点。
 */

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("rdir.e2e.ole-probe", "1");
    sessionStorage.setItem("rdir.e2e.ole-fail", "1");
  });
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  // 等启动 splash（z-9999）消失——否则它吞掉后续鼠标事件
  await expect(page.locator('[class*="z-[9999]"]')).toHaveCount(0);
});

test("OLE 失败回落指针链：本地拖到目录行默认移动成功、会话正常收尾", async ({ page }) => {
  await page.keyboard.press(`${MOD}+KeyF`);
  const input = page.getByPlaceholder("搜索当前层文件名…");
  await expect(input).toBeVisible();
  await input.fill("Notes");
  const src = page.locator(`[data-search-path="${HOME}/Notes.txt"]`);
  await expect(src).toBeVisible();

  // 投放目标 = Documents 目录行（一级投放目标；自复制已由 searchTargetValid 过滤：
  // 目标目录 ≠ 被拖文件父目录 /mock/home，本地左键拖拽默认为移动）
  const target = page.locator(`[data-drop-dir][data-path="${HOME}/Documents"]`).first();
  const tb = (await target.boundingBox())!;

  // 合成 dragstart（React onDragStart 收到；defaultPrevented=false → 进 OLE 分支）
  await src.evaluate((el, pt) => {
    const dt = new DataTransfer();
    const ev = new DragEvent("dragstart", {
      bubbles: true,
      cancelable: true,
      clientX: pt.x,
      clientY: pt.y,
      dataTransfer: dt,
    });
    el.dispatchEvent(ev);
  }, { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 });

  // mock 桩在 invoke 期抛错 → SearchPanel catch → beginPointerDrag 接管；
  // 面板处于拖拽会话态（取消区/垃圾箱 portal 出现）
  await expect(page.locator('[data-search-drop="cancel"]')).toBeVisible();

  // 指针链：window mousemove 拖到目录行中心 → mouseup 投放（本地默认 move）。
  // CI 慢机加固（v0.53.0 tag 首轮两次必现）：会话建立期的重渲染可能让预量坐标
  // 失准/最后一次 mousemove 撞上合成时序——分三拍各带 settle，每拍重新量取行中心，
  // 保证 mouseup 前指针稳定停在 Documents 行上。
  const targetCenter = async () => {
    const b = (await target.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  let pt = await targetCenter();
  await page.mouse.move(pt.x, pt.y, { steps: 8 });
  await page.waitForTimeout(150);
  pt = await targetCenter();
  await page.mouse.move(pt.x, pt.y, { steps: 4 });
  await page.waitForTimeout(120);
  pt = await targetCenter();
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.up();

  // 移动落地：mock FS 的 Documents 目录出现 Notes.txt（移动经 invoke 异步链，
  // 慢机上不能读完立即断言——poll 等落地；耗尽时把页面现场打进错误信息定位环境差）
  let lastNames: string[] = [];
  await expect
    .poll(async () => {
      lastNames = await page.evaluate(
        () =>
          (
            (window as unknown as { __RDIR_E2E_MOCK__: { FS: Record<string, { name: string }[]> } })
              .__RDIR_E2E_MOCK__.FS["/mock/home/Documents"] ?? []
          ).map((f) => f.name),
      );
      return lastNames;
    })
    .toContain("Notes.txt")
    .catch(async () => {
      const diag = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        const panel = document.querySelector("div.fixed.inset-0.z-50") as HTMLElement | null;
        const cancel = document.querySelector('[data-search-drop="cancel"]') as HTMLElement | null;
        const row = document.querySelector('[data-drop-dir][data-path="/mock/home/Documents"]') as HTMLElement | null;
        return {
          point: [x, y],
          viewport: [window.innerWidth, window.innerHeight],
          hit: el ? `${el.tagName}[${(el.getAttribute("data-path") ?? el.className).toString().slice(0, 60)}]` : "null",
          hitDropDir: !!el?.closest("[data-drop-dir]"),
          rowRect: row ? JSON.stringify(row.getBoundingClientRect()) : "no-row",
          panelVisibility: panel ? getComputedStyle(panel).visibility : "no-panel",
          cancelAlive: !!cancel,
          cancelRect: cancel ? JSON.stringify(cancel.getBoundingClientRect()) : null,
          bodyUserSelect: document.body.style.userSelect || "(空=会话已收尾)",
          ghost: !!document.querySelector("[data-search-drag-ghost]"),
        };
      }, [pt.x, pt.y]);
      throw new Error(
        `落地失败现场: Documents=${JSON.stringify(lastNames)} diag=${JSON.stringify(diag)}`,
      );
    });

  // 会话收尾：面板恢复显示，取消区卸载（finishSearchDrag("copied")）
  await expect(page.getByPlaceholder("搜索当前层文件名…")).toBeVisible();
  await expect(page.locator('[data-search-drop="cancel"]')).toHaveCount(0);
  // 本地默认移动：源目录不再保留 Notes.txt
  const homeNames = await page.evaluate(
    () =>
      (
        (window as unknown as { __RDIR_E2E_MOCK__: { FS: Record<string, { name: string }[]> } })
          .__RDIR_E2E_MOCK__.FS["/mock/home"] ?? []
      ).map((f) => f.name),
  );
  expect(homeNames).not.toContain("Notes.txt");
});
