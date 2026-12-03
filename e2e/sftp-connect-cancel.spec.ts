import { test, expect, type Page } from "@playwright/test";
import { disablePreview, installTauriMock } from "./tauri-mock";

/**
 * v0.53 SFTP 建连可取消。
 *
 * 回归背景：连接框在握手期间把「取消」/关闭/点遮罩全部禁用，后端建连又没有任何
 * 取消点与超时——主机不可达（如已漂移的 WSL IP）时只能干等系统 TCP 超时，整个
 * 窗口被模态框占住。现改为：连接在途时关闭类控件照常可用，关框即刻生效，在途
 * 建连由后端掐断；迟到的结果一律作废。
 *
 * 桩：sessionStorage rdir.e2e.sftp-connect-hang=1 → sftp_connect 不落定，直到
 * sftp_cancel_connect 以同 requestId 掐断。
 */

const HOME = "/mock/home";
/** 挂起握手：真实后端 30 秒才超时，用例等不起，用「超过本时长仍未落定」代表一直等 */
const HANG_MS = 1200;

type MockState = {
  sftpConnects: string[];
  sftpConnectRequests: { id: string; requestId: string | null }[];
  sftpConnectCancels: string[];
  servers: { id: string; connected: boolean }[];
};
const mockState = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __RDIR_E2E_MOCK__: MockState }).__RDIR_E2E_MOCK__,
  );

const dialog = (page: Page) => page.getByText("SFTP 连接", { exact: true });
const cancelButton = (page: Page) => page.getByRole("button", { name: "取消", exact: true });
const connectButton = (page: Page) => page.getByRole("button", { name: "连接", exact: true });
/** 对话框标题栏的关闭按钮（仅图标、无 accessible name；限定在对话框容器内，
 *  窗口标题栏自带的关闭按钮也是 X 图标） */
const closeButton = (page: Page) =>
  page.locator(".rounded-lg.border.bg-background > div:first-child button:has(svg.lucide-x)");

/** 侧栏「测试机」（无保存凭据）→ 编辑回填连接框 → 发起一次挂起的连接 */
async function openHangingConnect(page: Page) {
  await page.getByRole("button", { name: "测试机" }).click();
  await expect(dialog(page)).toBeVisible();
  await connectButton(page).click();
  const connecting = page.getByRole("button", { name: /连接中/ });
  await expect(connecting).toBeDisabled();
  await expect(connecting.locator(".animate-spin")).toBeVisible();
  return connecting;
}

test.beforeEach(async ({ page }) => {
  await disablePreview(page);
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
});

test("握手挂起时窗口不被占住：取消/关闭/遮罩保持可用，挂起中仍不落定", async ({ page }) => {
  await page.evaluate(() => sessionStorage.setItem("rdir.e2e.sftp-connect-hang", "1"));
  const connecting = await openHangingConnect(page);
  // 旧实现这三处握手期间全部 disabled
  await expect(cancelButton(page)).toBeEnabled();
  await expect(closeButton(page)).toBeEnabled();
  await page.waitForTimeout(HANG_MS);
  await expect(connecting).toBeVisible();
  await expect(dialog(page)).toBeVisible();
  expect((await mockState(page)).sftpConnectCancels).toEqual([]);
});

for (const [label, close] of [
  ["「取消」", (page: Page) => cancelButton(page).click()],
  ["标题栏关闭", (page: Page) => closeButton(page).click()],
  ["点击遮罩", (page: Page) => page.mouse.click(4, 360)],
] as const) {
  test(`握手挂起时经${label}即刻关框并掐断后端建连`, async ({ page }) => {
    await page.evaluate(() => sessionStorage.setItem("rdir.e2e.sftp-connect-hang", "1"));
    await openHangingConnect(page);

    const t0 = Date.now();
    await close(page);
    await expect(dialog(page)).toBeHidden();
    // 关框不等后端往返，更不等握手落定
    expect(Date.now() - t0).toBeLessThan(HANG_MS);

    // 后端收到同一 requestId 的取消；该服务器未被置为已连接
    await expect
      .poll(async () => (await mockState(page)).sftpConnectCancels)
      .toHaveLength(1);
    const st = await mockState(page);
    expect(st.sftpConnectRequests).toHaveLength(1);
    expect(st.sftpConnectCancels[0]).toBe(st.sftpConnectRequests[0].requestId);
    expect(st.servers.find((s) => s.id === "tester@10.0.0.9:22")?.connected).toBe(false);
    // 未导航离开本地目录
    await expect(page.locator("#rdir-addr-input")).toHaveValue(HOME);

    // 被取消的连接随后以 CANCELLED 落定：不得把错误亮到已关闭的框里
    await page.waitForTimeout(200);
    await expect(dialog(page)).toBeHidden();

    // 窗口可继续操作：模态框已撤，正常连接另一台照常可用
    await page.getByRole("button", { name: "生产机" }).click();
    await expect(page.locator("#rdir-addr-input")).toHaveValue("sftp://u@127.0.0.1:22/remote");
    await expect(page.locator('[data-path="sftp://u@127.0.0.1:22/remote/deploy.sh"]')).toBeVisible();
  });
}

test("取消后重新打开连接框：可再次发起连接，不被上一轮残留状态拖住", async ({ page }) => {
  await page.evaluate(() => sessionStorage.setItem("rdir.e2e.sftp-connect-hang", "1"));
  await openHangingConnect(page);
  await cancelButton(page).click();
  await expect(dialog(page)).toBeHidden();

  // 第二轮：撤掉挂起标志，连接正常完成并导航
  await page.evaluate(() => sessionStorage.removeItem("rdir.e2e.sftp-connect-hang"));
  await page.getByRole("button", { name: "测试机" }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(connectButton(page)).toBeEnabled();
  await connectButton(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator("#rdir-addr-input")).toHaveValue("sftp://tester@10.0.0.9:22/home/tester");
  await expect(
    page.locator('[data-path="sftp://tester@10.0.0.9:22/home/tester/readme.txt"]'),
  ).toBeVisible();

  // 两轮各自独立的 requestId；只有第一轮被取消
  const st = await mockState(page);
  expect(st.sftpConnectRequests.map((r) => r.requestId)).toHaveLength(2);
  expect(new Set(st.sftpConnectRequests.map((r) => r.requestId)).size).toBe(2);
  expect(st.sftpConnectCancels).toEqual([st.sftpConnectRequests[0].requestId]);
});
