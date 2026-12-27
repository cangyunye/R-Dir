#!/usr/bin/env node
/**
 * 本地构建辅助（Taskfile.yml 的后端；纯 Node stdlib，不依赖 Git Bash 工具）：
 *
 *   node tools/pack-release.mjs info
 *       打印版本 / cargo target 目录（尊重 CARGO_TARGET_DIR），每行 KEY=VALUE
 *   node tools/pack-release.mjs version | release-dir
 *       各打印一个值（Taskfile 的 sh 变量各取一个）
 *   node tools/pack-release.mjs check-tools
 *       检查 node / pnpm / rustc / cargo / git 是否都在 PATH 上，并打印版本
 *   node tools/pack-release.mjs keyfile
 *       检查 updater 签名钥匙是否就位；就位则打印私钥路径，缺失则 exit 1 并说明
 *   node tools/pack-release.mjs sign -- <命令> [参数…]
 *       带 updater 签名环境变量（TAURI_SIGNING_PRIVATE_KEY / _PASSWORD）执行命令；
 *       钥匙与密码只进子进程环境，不回显、不落盘
 *   node tools/pack-release.mjs check-running <releaseDir>
 *       编译产物 R-Dir.exe 正在运行时 exit 1（链接阶段会因 exe 被占用失败）
 *   node tools/pack-release.mjs portable <releaseDir> <outDir> <version>
 *       绿色版 zip：单 exe + R-Dir.portable 便携标记 + README（对齐 release.yml 的 Pack portable zip）
 *   node tools/pack-release.mjs web <releaseDir> <outDir> <version>
 *       Web 版 zip：rdir-web.exe + README（对齐 release.yml 的 Pack web zip）
 *   node tools/pack-release.mjs plugin <releaseDir> <outDir> <version> <target>
 *       NFS 伴生进程插件 .rdplugin + 校验清单（复用 pack-nfs-plugin.mjs）
 *   node tools/pack-release.mjs open <dir>
 *       在资源管理器里打开目录（目录不存在则先建）
 *   node tools/pack-release.mjs show <releaseDir> <outDir> <version>
 *       列出本次产物
 *
 * CI 不走这里（release.yml 用 pwsh 的 Compress-Archive）；本地与 CI 产物内容一致、zip 字节不要求一致。
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeZip } from "./lib/zip.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KEY_DIR = join(homedir(), ".tauri");
const KEY_FILE = join(KEY_DIR, "rdir-updater.key");
const KEY_PASSWORD_FILE = join(KEY_DIR, "rdir-updater.password.txt");

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** cargo 的 target 目录：直接问 cargo（与编译用的同一个来源） */
function targetDir() {
  try {
    const meta = JSON.parse(
      execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps"], {
        cwd: join(ROOT, "src-tauri"),
        maxBuffer: 64 << 20,
        stdio: ["ignore", "pipe", "ignore"],
      }).toString(),
    );
    return meta.target_directory;
  } catch {
    return process.env.CARGO_TARGET_DIR || join(ROOT, "src-tauri", "target");
  }
}

function appVersion() {
  return JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).version;
}

/** exe 是否正在运行（按路径比对；安装版 Program Files 下的那份不受影响） */
function isRunning(exePath) {
  if (!existsSync(exePath)) return false;
  const ps = `$p = Get-Process -Name '${basename(exePath, ".exe")}' -ErrorAction SilentlyContinue | Where-Object { $_.Path -ieq '${exePath.replace(/'/g, "''")}' }; if ($p) { $p | Select-Object -First 1 -ExpandProperty Path }`;
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out.length > 0;
  } catch {
    return false;
  }
}

/** zip 里按固定顺序放文件；可执行文件放最前，资源管理器里排在上面 */
function writeZip(zipPath, files) {
  mkdirSync(dirname(zipPath), { recursive: true });
  let marker;
  const entries = files.map(({ name, path }) => {
    // 便携标记是 zip 内的空文件，不落盘
    if (path === null) {
      return { name, data: Buffer.alloc(0) };
    }
    return { name, data: readFileSync(path) };
  });
  const buf = makeZip(entries);
  writeFileSync(zipPath, buf);
  return { path: zipPath, size: buf.length };
}

function fmtSize(n) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function requireFile(path, hint) {
  if (!existsSync(path)) fail(`找不到 ${path}\n${hint}`);
  return path;
}

function listDir(dir) {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

/** PATH 上能否找到可执行文件（Windows 按 PATHEXT 逐个扩展名试） */
function which(name) {
  const exts = process.platform === "win32" ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (process.env.PATH || "").split(process.platform === "win32" ? ";" : ":")) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, name + ext.toLowerCase());
      if (existsSync(p)) return p;
    }
  }
  return null;
}

/**
 * Windows 上把「命令 + 参数」包成可直接 spawn 的形式（参数不经 shell 二次解析）：
 *   .exe              → 直接执行
 *   .cmd / .bat 垫片  → cmd.exe /d /s /c "<垫片> <参数…>"（Node 文档推荐的批处理写法；
 *                       /s 让 cmd 保留内层引号，整条命令最外层再包一对引号）
 *   PATH 上的裸命令   → 按 PATHEXT 找到实际文件后按上面两条处理
 * 返回 [file, args, verbatim]；verbatim 为 true 时调用方要传 windowsVerbatimArguments。
 * 不使用 shell:true（Node ≥24 对「shell + args」报 DEP0190 弃用警告，且引号会被二次处理）。
 */
function wrapCmd(file, args) {
  const resolved = /\.(exe|cmd|bat)$/i.test(file) ? file : which(file);
  if (!resolved) return [file, args, false];
  if (!/\.(cmd|bat)$/i.test(resolved)) return [resolved, args, false];
  const line = [resolved, ...args].map(cmdQuote).join(" ");
  return [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${line}"`], true];
}

/** cmd.exe 的参数引号规则：含空白或 cmd 元字符就包起来，内部的双引号翻倍 */
function cmdQuote(s) {
  return /[\s"^&|<>()%!]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 取某个命令的 --version 输出（不回显到终端；失败抛错） */
function execFileVersion(t) {
  const [file, a, verbatim] = wrapCmd(t, ["--version"]);
  return execFileSync(file, a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsVerbatimArguments: verbatim });
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "info":
    console.log(`VERSION=${appVersion()}`);
    console.log(`TARGET_DIR=${targetDir()}`);
    console.log(`RELEASE_DIR=${join(targetDir(), "release")}`);
    break;

  // 单值形式（Taskfile 的 sh 变量各取一个值）
  case "version":
    console.log(appVersion());
    break;

  case "release-dir":
    console.log(join(targetDir(), "release").replace(/\\/g, "/"));
    break;

  case "keyfile":
    if (!existsSync(KEY_FILE) || !existsSync(KEY_PASSWORD_FILE)) {
      fail(
        `缺少 updater 签名钥匙：${KEY_FILE} 或 ${KEY_PASSWORD_FILE}\n` +
          "没有它 tauri build 会编译成功、结尾 exit 1 且没有 .sig。",
      );
    }
    console.log(KEY_FILE);
    break;

  case "sign": {
    // 带 updater 签名环境执行后面的命令：node tools/pack-release.mjs sign -- pnpm tauri build
    // 钥匙与密码只进子进程环境变量，不回显、不落盘
    if (!existsSync(KEY_FILE) || !existsSync(KEY_PASSWORD_FILE)) {
      fail(
        `缺少 updater 签名钥匙：${KEY_FILE} 或 ${KEY_PASSWORD_FILE}\n` +
          "没有它 tauri build 会编译成功、结尾 exit 1 且没有 .sig。",
      );
    }
    const sep = args.indexOf("--");
    const argv = sep >= 0 ? args.slice(sep + 1) : args;
    if (argv.length === 0) fail("用法: node tools/pack-release.mjs sign -- <命令> [参数…]");
    // 参数数组原样传给子进程（不经 shell 二次解析）；Windows 上 pnpm / npx 是 .cmd 垫片，
    // Node 无法直接 exec，按 Node 文档的做法包一层 cmd.exe /d /s /c。命令由 Taskfile 给定，无外部输入。
    const [file, cmdArgs, verbatim] =
      process.platform === "win32" ? wrapCmd(argv[0], argv.slice(1)) : [argv[0], argv.slice(1), false];
    const result = spawnSync(file, cmdArgs, {
      cwd: ROOT,
      stdio: "inherit",
      windowsVerbatimArguments: verbatim,
      env: {
        ...process.env,
        TAURI_SIGNING_PRIVATE_KEY: KEY_FILE,
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD: readFileSync(KEY_PASSWORD_FILE, "utf8").replace(/[\r\n]+$/, ""),
      },
    });
    if (result.error) fail(`无法启动 ${argv[0]}：${result.error.message}`);
    process.exit(result.status ?? 1);
    break;
  }

  case "check-tools": {
    // Node 自带 git 吗？没有——逐个用 PATH 解析（Windows 上 pnpm 是 .cmd 垫片，按 PATHEXT 找）
    const missing = ["node", "pnpm", "rustc", "cargo", "git"].filter((t) => !which(t));
    if (missing.length > 0) {
      fail(`缺少工具：${missing.join("、")}（装好后重开终端再试）`);
    }
    const ver = (t) => {
      try {
        return execFileVersion(t).trim().split("\n")[0];
      } catch {
        return "?";
      }
    };
    console.log(`${ver("node")} · pnpm ${ver("pnpm")} · ${ver("rustc")} · ${ver("cargo")}`);
    break;
  }

  case "check-running": {
    const exe = join(args[0] ?? join(targetDir(), "release"), "R-Dir.exe");
    if (isRunning(exe)) {
      fail(
        `R-Dir 正在从编译输出目录运行：${exe}\n` +
          "关掉它再编译（链接阶段会因 exe 被占用而失败）。安装版（Program Files）不受影响。",
      );
    }
    break;
  }

  case "portable": {
    const [releaseDir, outDir, version] = args;
    const exe = requireFile(
      join(releaseDir, "R-Dir.exe"),
      "先跑 task build（需要 tauri build 产出的 R-Dir.exe）",
    );
    const zip = writeZip(join(outDir, `R-Dir_${version}_windows_x64_portable.zip`), [
      { name: "R-Dir.exe", path: exe },
      // 便携模式标记：存在且为文件即启用（见 src-tauri/src/paths.rs）
      { name: "R-Dir.portable", path: null },
      { name: "README.txt", path: join(ROOT, "tools", "portable-README.txt") },
    ]);
    console.log(`绿色版：${zip.path}（${fmtSize(zip.size)}）`);
    break;
  }

  case "web": {
    const [releaseDir, outDir, version] = args;
    const exe = requireFile(join(releaseDir, "rdir-web.exe"), "先跑 task web（cargo build --features web）");
    const zip = writeZip(join(outDir, `rdir-web_${version}_windows_x64.zip`), [
      { name: "rdir-web.exe", path: exe },
      { name: "README.txt", path: join(ROOT, "tools", "web-README.txt") },
    ]);
    console.log(`Web 版：${zip.path}（${fmtSize(zip.size)}）`);
    break;
  }

  case "plugin": {
    // 带 --target 编译时 cargo 把产物放在 <target-dir>/<triple>/release/（不是 release/<triple>/）
    const [releaseDir, outDir, version, target = "x86_64-pc-windows-msvc"] = args;
    const bin = requireFile(
      join(dirname(releaseDir), target, "release", "rdir-nfs.exe"),
      "先跑 task plugin（cargo build --target <triple> -p rdir-nfs）",
    );
    mkdirSync(outDir, { recursive: true });
    const pkg = join(outDir, `rdir-nfs-plugin-v${version}-${target}.rdplugin`);
    const manifest = join(outDir, `rdir-nfs-manifest-${target}.json`);
    execFileSync(process.execPath, [join(ROOT, "tools", "pack-nfs-plugin.mjs"), bin, version, target, pkg, manifest], {
      stdio: "inherit",
    });
    break;
  }

  case "open": {
    // 在资源管理器里打开目录（explorer 需要反斜杠路径；目录不存在时先建，避免打开「文档」）
    const dir = resolve(args[0] ?? join(targetDir(), "release", "bundle"));
    mkdirSync(dir, { recursive: true });
    spawnSync("explorer.exe", [dir], { stdio: "ignore", detached: true });
    break;
  }

  case "show": {
    const [releaseDir, outDir, version] = args;
    const rows = [];
    // 目录里堆着历代版本的包（可能还有别的项目的），只列当前版本的
    for (const sub of ["bundle/nsis", "bundle/msi"]) {
      for (const name of listDir(join(releaseDir, sub))) {
        if (!name.includes(version) || !/\.(exe|msi)$/i.test(name)) continue;
        const p = join(releaseDir, sub, name);
        const signed = existsSync(`${p}.sig`);
        rows.push(`  ${p}  (${fmtSize(statSync(p).size)}${signed ? "，带 updater 签名" : ""})`);
      }
    }
    // dist-release 里可能留着旧版本的包，只列当前版本的
    for (const name of listDir(outDir)) {
      if (!name.includes(version)) continue;
      const p = join(outDir, name);
      rows.push(`  ${p}  (${fmtSize(statSync(p).size)})`);
    }
    console.log("");
    console.log(`================ 产物（v${version}）================`);
    if (rows.length === 0) console.log("  （还没有产物——先跑 task build）");
    for (const row of rows) console.log(row);
    console.log("==================================================");
    break;
  }

  default:
    fail("用法: node tools/pack-release.mjs <info|version|release-dir|keyfile|sign|check-tools|check-running|portable|web|plugin|show|open> [...参数]");
}
