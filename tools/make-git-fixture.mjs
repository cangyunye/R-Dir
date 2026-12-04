#!/usr/bin/env node
// 生成一次性假 git 仓库（Git 插件面板真机冒烟夹具）：本地提交、本地 bare origin，全程不走网络、不推送远端。
//   <tmp>/rdir-git-fixture/origin.git   本地裸仓库（work 的上游，fetch/文件级拉取走本地盘）
//   <tmp>/rdir-git-fixture/work         工作仓库：3 个提交 + 副分支 + 预置脏状态
// 预置脏状态：src/staged.txt 已暂存新增 / docs.md 未暂存修改 / untracked.txt 未跟踪。
// 用法：node tools/make-git-fixture.mjs [输出目录]（缺省 <tmp>/rdir-git-fixture，重复执行先清空重建）
import { spawnSync } from "node:child_process";
import { rmSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const out = process.argv[2] || path.join(tmpdir(), "rdir-git-fixture");

const git = (...args) => {
  const r = spawnSync("git", args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} 失败:\n${r.stderr}`);
  return r.stdout;
};

const work = path.join(out, "work");
const origin = path.join(out, "origin.git");

rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(work, "src"), { recursive: true });

git("init", "--bare", "-b", "main", origin);
git("init", "-b", "main", work);
git("-C", work, "config", "user.email", "fixture@example.com");
git("-C", work, "config", "user.name", "Git Fixture");

// c1：初始提交（多文件）
writeFileSync(path.join(work, "README.md"), "# 假仓库夹具\n\nGit 插件面板真机冒烟用，一次性目录，可整删。\n");
writeFileSync(path.join(work, "src", "app.txt"), "line1\nline2\nline3\n");
git("-C", work, "add", "-A");
git("-C", work, "commit", "-m", "c1: 初始提交");

// c2：重命名 + 追加（提交详情列表有 R 条目可验）
git("-C", work, "mv", path.join("src", "app.txt"), path.join("src", "main.txt"));
appendFileSync(path.join(work, "src", "main.txt"), "line4\n");
writeFileSync(path.join(work, "docs.md"), "docs v1\n");
git("-C", work, "add", "-A");
git("-C", work, "commit", "-m", "c2: 重命名 app.txt→main.txt 并追加一行");

git("-C", work, "branch", "feature/x");

// 关联本地 bare 上游并推上去（本地盘复制，非网络推送）→ main 有上游，文件级拉取可用
git("-C", work, "remote", "add", "origin", origin);
git("-C", work, "push", "-u", "origin", "main");

// c3：推送后再提交一次 → 芯片 ahead=1（「领先上游 1 个提交」）
writeFileSync(path.join(work, "src", "new.txt"), "new file after push\n");
git("-C", work, "add", "-A");
git("-C", work, "commit", "-m", "c3: 领先上游一个提交");

// 预置脏状态：1 已暂存新增 + 1 未暂存修改 + 1 未跟踪（提交面板三组各一条）
writeFileSync(path.join(work, "docs.md"), "docs v1\nmodified but unstaged\n");
writeFileSync(path.join(work, "src", "staged.txt"), "staged addition\n");
git("-C", work, "add", path.join("src", "staged.txt"));
writeFileSync(path.join(work, "untracked.txt"), "untracked\n");

console.log(`fixture ready:\n  work(打开这个目录): ${work}\n  origin(bare 上游):  ${origin}`);
