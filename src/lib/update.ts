/**
 * GitHub 仓库 / 更新检测（v0.12；v0.65 起桌面端走 Tauri 官方 updater）。
 * - 桌面端：插件读取 GitHub Releases latest 上的 latest.json（含平台资产 + minisign 签名），
 *   可在应用内下载、验签、安装并重启；绿色版（便携模式）只引导下载页。
 * - Web / 回退：仍走公开的 GitHub Releases API 比对最新 tag，有新版则打开下载页。
 */

import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke, isTauri } from "./ipc";

export const REPO = "cangyunye/R-Dir";
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases`;
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
/** 使用指南站点（GitHub Pages，v0.34.2 设置 / 菜单 / 命令面板共用入口） */
export const DOCS_URL = "https://cangyunye.github.io/R-Dir-Docs/";

export interface UpdateInfo {
  version: string;
  url: string;
}

/** 语义化版本比较：a>b 正数，a<b 负数，相等 0（忽略 v 前缀与 -pre/+build 后缀） */
export function compareVersions(a: string, b: string): number {
  const parse = (s: string) =>
    s
      .trim()
      .replace(/^v/i, "")
      .split(/[-+]/)[0]
      .split(".")
      .map((x) => parseInt(x, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** 查询最新 release；有新版本返回信息，否则返回 null（含已是最新 / 无 tag） */
export async function fetchLatestRelease(current: string): Promise<UpdateInfo | null> {
  const res = await fetch(LATEST_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const rel = (await res.json()) as { tag_name?: string; html_url?: string };
  const latest = String(rel.tag_name ?? "").replace(/^v/i, "");
  if (!latest) return null;
  if (compareVersions(latest, current) <= 0) return null;
  return { version: latest, url: rel.html_url || RELEASES_URL };
}

/** 指定版本的 Release 页面（清单异常/无平台构建时的兜底下载入口） */
export function releaseTagUrl(version: string): string {
  return `${REPO_URL}/releases/tag/v${version.replace(/^v/i, "")}`;
}

/** 为什么不能一键自动安装（缺省 = 可自动更新） */
export type ManualUpdateReason = "portable" | "unsupported" | "web";

export interface AvailableUpdate extends UpdateInfo {
  /** Tauri updater 句柄；manualReason 存在时为空 */
  handle?: Update;
  /** 绿色版 / 无当前平台构建 / Web 端：只引导去下载页 */
  manualReason?: ManualUpdateReason;
}

export interface UpdateProgress {
  phase: "downloading" | "installing";
  downloaded: number;
  total: number | null;
}

async function isPortableMode(): Promise<boolean> {
  try {
    return await invoke<boolean>("is_portable_mode");
  } catch {
    return false;
  }
}

/**
 * 检查更新（统一入口）。
 * 桌面端优先用 Tauri updater：latest.json 只有两平台都构建成功并转正后才发布，
 * 插件按 semver 只安装比当前新的版本，并按当前平台 key 取对应资产。
 * 绿色版不自动安装（NSIS 会另装一份），关闭句柄后返回下载页引导。
 * 插件检查失败（如 Intel Mac 无对应平台 key）时回退 GitHub API，仍能提示新版并打开下载页。
 */
export async function checkAppUpdate(current: string): Promise<AvailableUpdate | null> {
  if (!isTauri()) {
    const info = await fetchLatestRelease(current);
    return info ? { ...info, manualReason: "web" } : null;
  }
  const portable = await isPortableMode();
  try {
    const update = await check();
    if (!update) return null;
    if (portable) {
      try {
        await update.close();
      } catch {
        /* 释放资源失败无碍 */
      }
      return {
        version: update.version,
        url: releaseTagUrl(update.version),
        manualReason: "portable",
      };
    }
    return {
      version: update.version,
      url: releaseTagUrl(update.version),
      handle: update,
    };
  } catch (pluginErr) {
    try {
      const info = await fetchLatestRelease(current);
      if (!info) return null;
      return {
        ...info,
        manualReason: portable ? "portable" : "unsupported",
      };
    } catch {
      throw pluginErr;
    }
  }
}

/**
 * 下载并安装更新，完成后重启应用。
 * 事件：Started(总大小) → Progress(分片) → Finished(下载完，进入安装阶段)。
 * Windows NSIS 安装成功后插件会退出当前进程；macOS 返回后由 relaunch 重启到新版。
 */
export async function downloadAndInstallUpdate(
  update: Update,
  onProgress?: (p: UpdateProgress) => void,
): Promise<void> {
  let downloaded = 0;
  let total: number | null = null;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      downloaded = 0;
      total = event.data.contentLength ?? null;
      onProgress?.({ phase: "downloading", downloaded, total });
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onProgress?.({ phase: "downloading", downloaded, total });
    } else if (event.event === "Finished") {
      onProgress?.({ phase: "installing", downloaded, total });
    }
  });
  await relaunch();
}
