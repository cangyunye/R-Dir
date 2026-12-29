import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseChangelog } from "./changelog";
import {
  CHANGELOG_RAW_URL,
  downloadChangelog,
  loadChangelogCache,
  loadFullChangelog,
  olderChangelogVersions,
  saveChangelogCache,
} from "./changelogRemote";

const REMOTE_MD = `# 更新日志

## v0.71.0 (2026-12-29)

> 远程最新。

- **修复：示例问题**：已修复。

## v0.66.0 (2026-12-27)

> 老版本。

- **新增：示例功能**：可用。

## v0.60.0 (2026-12-01)

> 更老。

- **优化：示例优化**：更快。
`;

const VERSIONS = parseChangelog(REMOTE_MD);

describe("olderChangelogVersions", () => {
  it("排除内置版本、排除高于当前版本、按版本倒序", () => {
    const full = parseChangelog(`${REMOTE_MD}\n## v0.99.0 (2027-01-01)\n\n- **新增：未来**：x\n`);
    const older = olderChangelogVersions(full, ["0.71.0", "0.66.0"], "0.71.0");
    expect(older.map((v) => v.version)).toEqual(["0.60.0"]);
  });

  it("当前版本缺失时不过滤高版本", () => {
    const older = olderChangelogVersions(VERSIONS, ["0.71.0"], "");
    expect(older.map((v) => v.version)).toEqual(["0.66.0", "0.60.0"]);
  });
});

describe("缓存优先加载", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("有缓存时直接解析，不发网络请求", async () => {
    saveChangelogCache(REMOTE_MD);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const full = await loadFullChangelog();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(full.map((v) => v.version)).toEqual(["0.71.0", "0.66.0", "0.60.0"]);
  });

  it("无缓存时下载一次并写入本地缓存，下次命中缓存", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => REMOTE_MD,
    });
    vi.stubGlobal("fetch", fetchMock);
    const full = await loadFullChangelog();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(CHANGELOG_RAW_URL);
    expect(full[0].version).toBe("0.71.0");
    expect(loadChangelogCache()?.raw).toBe(REMOTE_MD);

    await loadFullChangelog();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("下载失败（HTTP 非 2xx）抛错且不写缓存", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => "" }),
    );
    await expect(downloadChangelog()).rejects.toThrow("HTTP 500");
    expect(loadChangelogCache()).toBeNull();
  });

  it("缓存内容损坏时回退到下载", async () => {
    localStorage.setItem("rfm.changelog-remote-v1", "{bad json");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => REMOTE_MD,
    });
    vi.stubGlobal("fetch", fetchMock);
    const full = await loadFullChangelog();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(full.length).toBe(3);
  });
});
