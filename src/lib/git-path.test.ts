import { describe, expect, it } from "vitest";
import {
  gitHistoryEntry,
  gitTabTitle,
  gitUrlOf,
  isGitUrl,
  parseGitHistoryEntry,
  parseGitUrl,
  sameRepoPath,
} from "./git-path";

describe("git:// 写法解析（parseGitUrl）", () => {
  it("盘符路径：反斜杠归一、去尾斜杠、盘符大写", () => {
    const p = parseGitUrl("git://f:\\pantheon\\Project\\R-Dir\\");
    expect(p.ok).toBe(true);
    expect(p.path).toBe("F:/pantheon/Project/R-Dir");
    expect(p.view).toBe("changes");
    expect(p.normalized).toBe(true);
  });

  it("原样写法不算归一；POSIX / UNC 绝对路径放行", () => {
    expect(parseGitUrl("git://F:/pantheon/Project/R-Dir").normalized).toBe(false);
    expect(parseGitUrl("git:///home/user/repo").path).toBe("/home/user/repo");
    expect(parseGitUrl("git:////server/share/repo").path).toBe("//server/share/repo");
  });

  it("?view=history 指定子视图；未知值回落 changes；URL 编码解码", () => {
    expect(parseGitUrl("git:///srv/repo?view=history").view).toBe("history");
    expect(parseGitUrl("git:///srv/repo?view=bogus").view).toBe("changes");
    expect(parseGitUrl("git:///srv/my%20repo").path).toBe("/srv/my repo");
    // 非法 % 序列按原文处理，不抛错
    expect(parseGitUrl("git:///srv/100%repo").path).toBe("/srv/100%repo");
  });

  it("失败原因码：不是 git:// / 缺路径 / 相对路径", () => {
    expect(parseGitUrl("https://x.com").error).toBe("unrecognized");
    expect(parseGitUrl("git://").error).toBe("no-path");
    expect(parseGitUrl("git://").ok).toBe(false);
    expect(parseGitUrl("git://src/app").error).toBe("not-absolute");
    expect(parseGitUrl("git://~user/repo").error).toBe("not-absolute");
  });

  it("isGitUrl 大小写不敏感、容忍首尾空白", () => {
    expect(isGitUrl("GIT://F:/x")).toBe(true);
    expect(isGitUrl("  git://F:/x ")).toBe(true);
    expect(isGitUrl("F:/x")).toBe(false);
    expect(isGitUrl("tags://work")).toBe(false);
  });
});

describe("git:// 写法生成与比较", () => {
  it("gitUrlOf：反斜杠归一斜杠，history 带查询串", () => {
    expect(gitUrlOf("F:\\pantheon\\Project\\R-Dir\\")).toBe("git://F:/pantheon/Project/R-Dir");
    expect(gitUrlOf("/srv/repo", "history")).toBe("git:///srv/repo?view=history");
    expect(gitUrlOf("/srv/repo", "changes")).toBe("git:///srv/repo");
  });

  it("sameRepoPath：分隔符 / 尾斜杠 / 盘符大小写无关；POSIX 区分大小写", () => {
    expect(sameRepoPath("F:\\a\\b", "F:/a/b/")).toBe(true);
    expect(sameRepoPath("f:/a/b", "F:\\A\\B")).toBe(true);
    expect(sameRepoPath("/srv/Repo", "/srv/repo")).toBe(false);
    expect(sameRepoPath("/a/b", "/a/b/c")).toBe(false);
  });

  it("gitTabTitle：目录名 · Git", () => {
    expect(gitTabTitle("F:\\pantheon\\Project\\R-Dir")).toBe("R-Dir · Git");
    expect(gitTabTitle("/srv/repo/")).toBe("repo · Git");
  });

  it("导航历史条目：路径原样往返（Windows 反斜杠不混入正斜杠形态）", () => {
    const entry = gitHistoryEntry("F:\\pantheon\\Project\\R-Dir", "history");
    expect(entry).toBe("git://F:\\pantheon\\Project\\R-Dir?view=history");
    expect(isGitUrl(entry)).toBe(true);
    expect(parseGitHistoryEntry(entry)).toEqual({
      path: "F:\\pantheon\\Project\\R-Dir",
      view: "history",
    });
    expect(parseGitHistoryEntry(gitHistoryEntry("/srv/repo"))).toEqual({ path: "/srv/repo", view: "changes" });
    // 历史条目里的写法不归一——与地址栏输入的解析是两套口径
    expect(parseGitUrl(entry).path).toBe("F:/pantheon/Project/R-Dir");
    expect(parseGitHistoryEntry("/srv/repo")).toBeNull();
    expect(parseGitHistoryEntry("tags://work")).toBeNull();
  });
});
