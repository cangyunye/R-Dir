import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  relaunch: vi.fn(),
  isTauri: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("./ipc", () => ({ isTauri: mocks.isTauri, invoke: mocks.invoke }));

import {
  checkAppUpdate,
  compareVersions,
  downloadAndInstallUpdate,
  fetchLatestRelease,
  releaseTagUrl,
} from "./update";

describe("compareVersions", () => {
  it("比较数值段而非字符串", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("0.9.0", "0.10.0")).toBeLessThan(0);
  });

  it("忽略 v 前缀与预发布后缀", () => {
    expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
    expect(compareVersions("1.2.3-beta.1", "1.2.3")).toBe(0);
  });

  it("补齐缺失段", () => {
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("1.2.1", "1.2")).toBeGreaterThan(0);
  });
});

describe("fetchLatestRelease", () => {
  afterEach(() => vi.unstubAllGlobals());

  const mockFetch = (body: unknown, ok = true, status = 200) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok, status, json: async () => body })),
    );
  };

  it("有新版本时返回版本与下载地址", async () => {
    mockFetch({ tag_name: "v9.9.9", html_url: "https://example.com/dl" });
    expect(await fetchLatestRelease("0.11.0")).toEqual({
      version: "9.9.9",
      url: "https://example.com/dl",
    });
  });

  it("已是最新返回 null", async () => {
    mockFetch({ tag_name: "v0.11.0" });
    expect(await fetchLatestRelease("0.11.0")).toBeNull();
  });

  it("HTTP 非 2xx 抛错", async () => {
    mockFetch({}, false, 403);
    await expect(fetchLatestRelease("0.11.0")).rejects.toThrow("403");
  });
});

describe("checkAppUpdate", () => {
  const mockLatestRelease = (tag = "v9.9.9") => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: tag,
          html_url: `https://github.com/cangyunye/R-Dir/releases/tag/${tag}`,
        }),
      })),
    );
  };

  beforeEach(() => {
    mocks.check.mockReset();
    mocks.relaunch.mockReset();
    mocks.isTauri.mockReset();
    mocks.invoke.mockReset();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("Web 端回退 GitHub API，仅引导下载页", async () => {
    mocks.isTauri.mockReturnValue(false);
    mockLatestRelease();
    const info = await checkAppUpdate("0.64.2");
    expect(info).toMatchObject({
      version: "9.9.9",
      url: "https://github.com/cangyunye/R-Dir/releases/tag/v9.9.9",
      manualReason: "web",
    });
    expect(info?.handle).toBeUndefined();
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("桌面端用 Tauri updater 返回可安装句柄", async () => {
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(false);
    const update = { version: "9.9.9", close: vi.fn() };
    mocks.check.mockResolvedValue(update);
    const info = await checkAppUpdate("0.64.2");
    expect(mocks.invoke).toHaveBeenCalledWith("is_portable_mode");
    expect(info).toEqual({
      version: "9.9.9",
      url: releaseTagUrl("9.9.9"),
      handle: update,
    });
  });

  it("绿色版不自动安装：关闭句柄并引导下载页", async () => {
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(true);
    const update = { version: "9.9.9", close: vi.fn(async () => {}) };
    mocks.check.mockResolvedValue(update);
    const info = await checkAppUpdate("0.64.2");
    expect(info).toEqual({
      version: "9.9.9",
      url: releaseTagUrl("9.9.9"),
      manualReason: "portable",
    });
    expect(update.close).toHaveBeenCalled();
  });

  it("已是最新返回 null", async () => {
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(false);
    mocks.check.mockResolvedValue(null);
    expect(await checkAppUpdate("0.64.2")).toBeNull();
  });

  it("插件检查失败时回退 API（如当前平台无构建），只提示下载页", async () => {
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(false);
    mocks.check.mockRejectedValue(new Error("no platform key"));
    mockLatestRelease();
    const info = await checkAppUpdate("0.64.2");
    expect(info).toMatchObject({
      version: "9.9.9",
      manualReason: "unsupported",
    });
    expect(info?.handle).toBeUndefined();
  });

  it("插件与 API 均失败时抛出插件错误", async () => {
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(false);
    mocks.check.mockRejectedValue(new Error("updater down"));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(checkAppUpdate("0.64.2")).rejects.toThrow("updater down");
  });
});

describe("downloadAndInstallUpdate", () => {
  beforeEach(() => {
    mocks.relaunch.mockReset();
    mocks.relaunch.mockResolvedValue(undefined);
  });

  it("汇总下载进度并在安装后重启", async () => {
    const progress: unknown[] = [];
    const downloadAndInstall = vi.fn(async (onEvent: (e: unknown) => void) => {
      onEvent({ event: "Started", data: { contentLength: 100 } });
      onEvent({ event: "Progress", data: { chunkLength: 40 } });
      onEvent({ event: "Progress", data: { chunkLength: 60 } });
      onEvent({ event: "Finished" });
    });
    await downloadAndInstallUpdate(
      { downloadAndInstall } as unknown as Parameters<typeof downloadAndInstallUpdate>[0],
      (p) => progress.push(p),
    );
    expect(progress).toEqual([
      { phase: "downloading", downloaded: 0, total: 100 },
      { phase: "downloading", downloaded: 40, total: 100 },
      { phase: "downloading", downloaded: 100, total: 100 },
      { phase: "installing", downloaded: 100, total: 100 },
    ]);
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });
});
