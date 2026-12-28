// Deterministic fixtures shaped like real R-Dir payloads, for tools/perf/hot.ts.
import type { FileEntry } from "@/lib/types";
import type { SearchSortable } from "@/lib/search-sort";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "src", "lib", "components", "hooks", "utils", "assets", "node_modules", "docs", "tests", "dist",
  "build", "target", "scripts", "public", "config", "locale", "pack", "index", "main", "app",
  "panel", "dialog", "view", "list", "grid", "tree", "search", "preview", "settings", "theme",
  "archive", "clipboard", "git", "sftp", "nfs", "remote", "upload", "download", "snapshot", "session",
  "alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet",
  "readme", "changelog", "license", "makefile", "dockerfile", "tsconfig", "package", "vite", "cargo",
];
const EXTS = [
  "ts", "tsx", "js", "mjs", "json", "md", "rs", "toml", "yaml", "yml", "css", "html", "png", "svg",
  "lock", "txt", "sh", "ps1", "py", "log", "csv", "xml", "zip", "exe", "dll",
];

export function makeEntries(count: number): FileEntry[] {
  const rnd = mulberry32(20261228);
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
  const entries: FileEntry[] = [];
  const now = 1798000000000;
  for (let i = 0; i < count; i++) {
    const isDir = rnd() < 0.12;
    const hidden = rnd() < 0.03;
    let name: string;
    if (isDir) {
      name = (hidden ? "." : "") + pick(WORDS) + (rnd() < 0.4 ? `-${pick(WORDS)}` : "");
    } else {
      const base = (hidden ? "." : "") + pick(WORDS) + (rnd() < 0.5 ? `-${pick(WORDS)}` : "");
      name = `${base}.${pick(EXTS)}`;
    }
    entries.push({
      name,
      path: `C:\\Users\\Admin\\Project\\demo\\${name}`,
      is_dir: isDir,
      size: isDir ? 0 : Math.floor(rnd() * 50_000_000),
      modified: rnd() < 0.05 ? null : now - Math.floor(rnd() * 300) * 86400000,
      mode: 0,
    } as FileEntry);
  }
  return entries;
}

export function makeSearchRows(count: number): SearchSortable[] {
  const rnd = mulberry32(77001);
  const rows: SearchSortable[] = [];
  const pick = () => WORDS[Math.floor(rnd() * WORDS.length)];
  for (let i = 0; i < count; i++) {
    const depth = 1 + Math.floor(rnd() * 4);
    const parts: string[] = [];
    for (let d = 0; d < depth; d++) parts.push(pick());
    const isDir = rnd() < 0.1;
    const name = pick() + "." + EXTS[Math.floor(rnd() * EXTS.length)];
    rows.push({
      path: `C:\\Users\\Admin\\Project\\${parts.join("\\")}\\${name}`,
      name,
      isDir,
      size: isDir ? null : Math.floor(rnd() * 20_000_000),
      mtime: rnd() < 0.08 ? 0 : 1798000000000 - Math.floor(rnd() * 600) * 3600000,
    });
  }
  return rows;
}

/** package-lock-ish JSON, roughly 180 KB */
export function makePackageLockJson(packages: number): string {
  const rnd = mulberry32(4242);
  const deps: Record<string, unknown> = {};
  const names = ["lodash", "react", "react-dom", "vite", "typescript", "esbuild", "rollup", "zod", "yaml", "axios", "debug", "chalk", "commander", "fast-glob", "minimatch", "semver", "picocolors", "postcss", "nanoid", "source-map-js"];
  for (let i = 0; i < packages; i++) {
    const n = names[i % names.length] + (i >= names.length ? `-${i}` : "");
    deps[`node_modules/${n}`] = {
      version: `${1 + Math.floor(rnd() * 9)}.${Math.floor(rnd() * 20)}.${Math.floor(rnd() * 30)}`,
      resolved: `https://registry.npmjs.org/${n}/-/${n}-1.0.0.tgz`,
      integrity: "sha512-" + "A".repeat(64) + "==",
      dev: rnd() < 0.4,
      license: rnd() < 0.5 ? "MIT" : "Apache-2.0",
      engines: rnd() < 0.3 ? { node: ">=18" } : undefined,
      dependencies: rnd() < 0.35 ? { [names[Math.floor(rnd() * names.length)]]: "^1.0.0" } : undefined,
    };
  }
  return JSON.stringify(
    {
      name: "demo-app",
      version: "1.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name: "demo-app", version: "1.0.0", dependencies: { react: "^19.0.0" } }, ...deps },
    },
    null,
    2,
  );
}

/** A realistic text-diff output: ~`lines` lines with `regions` change hunks. */
export function makeDiffSegments(lines: number, regions: number): any[] {
  const rnd = mulberry32(9911);
  const out: any[] = [];
  const makeLine = (n: number) =>
    `  const value${n} = computeSomething(entry${n % 97}, options, ${Math.floor(rnd() * 1000)}); // ${WORDS[n % WORDS.length]}`;
  const regionEvery = Math.max(1, Math.floor(lines / regions));
  let no = 0;
  let i = 0;
  while (i < lines) {
    if (i > 0 && i % regionEvery === 0) {
      const delCount = 1 + Math.floor(rnd() * 4);
      const addCount = 1 + Math.floor(rnd() * 4);
      const dels: string[] = [];
      const adds: string[] = [];
      for (let k = 0; k < delCount; k++) dels.push(makeLine(no++));
      for (let k = 0; k < addCount; k++) adds.push(`  const patched${k} = refactor(entry${k}, next);`);
      out.push({ kind: "del", lines: dels });
      out.push({ kind: "add", lines: adds });
      i += Math.max(delCount, addCount);
    } else {
      const run = Math.min(regionEvery - 1, lines - i, 20);
      const eqLines: string[] = [];
      for (let k = 0; k < run; k++) eqLines.push(makeLine(no++));
      out.push({ kind: "eq", lines: eqLines });
      i += run;
    }
  }
  return out;
}

/** unified diff text for the git view */
export function makePatch(files: number, hunksPerFile: number): string {
  const rnd = mulberry32(1313);
  const parts: string[] = [];
  for (let f = 0; f < files; f++) {
    const path = `${WORDS[f % WORDS.length]}/file${f}.ts`;
    parts.push(`diff --git a/${path} b/${path}`, `index 1234567..89abcde 100644`, `--- a/${path}`, `+++ b/${path}`);
    let oldNo = 1;
    let newNo = 1;
    for (let h = 0; h < hunksPerFile; h++) {
      const oldStart = oldNo + h * 40;
      const newStart = newNo + h * 40;
      parts.push(`@@ -${oldStart},25 +${newStart},28 @@ function fn${f}_${h}() {`);
      for (let k = 0; k < 25; k++) {
        const r = rnd();
        if (r < 0.12) parts.push(`-  const removed${k} = oldValue(${k});`);
        else if (r < 0.24) parts.push(`+  const added${k} = newValue(${k}, "${WORDS[k % WORDS.length]}");`);
        else parts.push(`   const kept${k} = context(${k});`);
      }
    }
  }
  return parts.join("\n");
}
