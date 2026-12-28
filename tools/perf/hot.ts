/**
 * Deterministic CPU workloads for fast-anything (see fast.toml).
 *
 *   bun run tools/perf/hot.ts <fuzzy|sort|json-preview|diff|search-sort|batch-rename|git-view|all> [rounds]
 *
 * Each scenario exercises one frontend hot path on fixtures close to real R-Dir payloads:
 * 10k-entry directory, ~180 KB package-lock JSON, 6000-line diff, 500 search rows, 68 KB patch.
 * Output is a single stable line per scenario so fast-anything can compare stdout byte for byte.
 */
import { rank } from "@/lib/fuzzy";
import { sortEntries } from "@/lib/entry-sort";
import {
  buildJsonTree,
  defaultExpandedJson,
  flattenJson,
  parseJsonDocument,
  searchJson,
} from "@/lib/json-tree";
import { buildDisplayItems, rowsFromSegments } from "@/lib/text-diff";
import { groupSearchRows, sortSearchRows } from "@/lib/search-sort";
import { matchesSearchFilter } from "@/lib/search-filter";
import { applyRules, matchEntries, validateRows, summarize } from "@/lib/batch-rename";
import { parsePatch, tokenizeCode } from "@/lib/git-diff";
import { readFileSync } from "node:fs";
import {
  makeDiffSegments,
  makeEntries,
  makePackageLockJson,
  makePatch,
  makeSearchRows,
} from "./data";

const FUZZY_QUERIES = ["a", "ap", "app", "main", "src", "tsx", "config", "read", "lib", "idx"];

let entriesCache: ReturnType<typeof makeEntries> | null = null;
const entries = () => (entriesCache ??= makeEntries(10_000));

interface Scenario {
  /** Default rounds chosen so the command runs roughly 0.3–1.5 s under the profiler. */
  rounds: number;
  run: (rounds: number) => number;
}

export const scenarios: Record<string, Scenario> = {
  fuzzy: {
    rounds: 60,
    run(rounds) {
      const names = entries().map((e) => e.name);
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        for (const q of FUZZY_QUERIES) {
          const res = rank(names, q, (s) => s);
          sink += res.length;
          for (let k = 0; k < Math.min(res.length, 5); k++) sink += res[k].score;
        }
      }
      return sink;
    },
  },
  sort: {
    rounds: 40,
    run(rounds) {
      const list = entries();
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        for (const key of ["name", "type", "size", "modified"] as const) {
          for (const dir of ["asc", "desc"] as const) {
            const sorted = sortEntries(list, key, dir, false);
            sink += sorted.length + sorted[0].name.length;
          }
        }
      }
      return sink;
    },
  },
  "json-preview": {
    rounds: 120,
    run(rounds) {
      const source = makePackageLockJson(550);
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        const parsed = parseJsonDocument(source);
        if (!parsed.ok) throw new Error("parse failed");
        const tree = buildJsonTree(parsed.value);
        const expanded = defaultExpandedJson(tree.root);
        const rows = flattenJson(tree.root, { expanded, query: "", mode: "highlight" });
        sink += rows.length;
        const search = searchJson(tree.root, "lodash");
        sink += search.hits.length;
        const filtered = flattenJson(
          tree.root,
          { expanded, query: "lodash", mode: "filter" },
          search.visible,
        );
        sink += filtered.length + tree.count;
      }
      return sink;
    },
  },
  diff: {
    rounds: 2000,
    run(rounds) {
      const segments = makeDiffSegments(6000, 60);
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        const rows = rowsFromSegments(segments);
        sink += rows.length;
        const items = buildDisplayItems(rows, { ctx: 3, expanded: new Set<string>(), onlyDiff: false });
        sink += items.length;
        const onlyDiff = buildDisplayItems(rows, { ctx: 3, expanded: new Set<string>(), onlyDiff: true });
        sink += onlyDiff.length;
      }
      return sink;
    },
  },
  "search-sort": {
    rounds: 200,
    run(rounds) {
      const list = entries();
      const rows = makeSearchRows(500);
      const re = new RegExp("app|config|main", "i");
      const filter = { size: "small", time: "any" } as const;
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        const matched = list
          .filter((e) => !e.name.startsWith("."))
          .filter((e) => matchesSearchFilter(e, filter as any))
          .filter((e) => re.test(e.name));
        const sorted = sortSearchRows(matched, { key: "name", dir: "asc" }, (e) => ({
          path: e.path,
          name: e.name,
          isDir: e.is_dir,
          size: e.size,
          mtime: e.modified,
        })).slice(0, 200);
        sink += sorted.length;
        const flat = sortSearchRows(rows, { key: r % 2 ? "size" : "path", dir: "desc" }, (x) => x);
        sink += flat.length;
        const grouped = groupSearchRows(
          rows,
          { key: "modified", dir: "desc" },
          (x) => x,
          (x) => {
            const name = x.path.split(/[\\/]/).pop() ?? x.path;
            return x.path.slice(0, x.path.length - name.length);
          },
        );
        sink += grouped.length;
      }
      return sink;
    },
  },
  "batch-rename": {
    rounds: 30,
    run(rounds) {
      const list = entries();
      const disk = new Set(list.map((e) => e.name));
      const rules = {
        find: "e",
        replace: "E",
        prefix: "pre_",
        suffix: "",
        numbering: true,
        numberStart: 1,
        numberMinDigits: 3,
        keepExt: true,
        keepStem: true,
      } as any;
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        for (const mode of ["glob", "regex", "substr"] as const) {
          const cand = matchEntries(list, {
            mode,
            pattern: mode === "glob" ? "*.ts" : mode === "regex" ? "^[a-z].*\\.(ts|tsx)$" : "app",
            includeHidden: false,
          });
          sink += cand.length;
        }
        const cand = matchEntries(list, { mode: "glob", pattern: "*.ts", includeHidden: false });
        const pairs = applyRules(cand, rules);
        const rows = validateRows(pairs, "windows", disk);
        const sum = summarize(rows);
        sink += sum.ready + rows.length;
      }
      return sink;
    },
  },
  "git-view": {
    rounds: 1500,
    run(rounds) {
      const patch = makePatch(4, 20);
      const source = readFileSync(new URL("../../src/lib/persist.ts", import.meta.url), "utf8");
      let sink = 0;
      for (let r = 0; r < rounds; r++) {
        const rows = parsePatch(patch);
        sink += rows.length;
        const toks = tokenizeCode(source);
        sink += toks.length;
      }
      return sink;
    },
  },
};

if (import.meta.main) {
  const which = process.argv[2] ?? "all";
  const names = which === "all" ? Object.keys(scenarios) : [which];
  for (const name of names) {
    const scenario = scenarios[name];
    if (!scenario) {
      console.error(`unknown scenario: ${name} (choose ${Object.keys(scenarios).join(", ")})`);
      process.exit(2);
    }
    const rounds = process.argv[3] ? Number(process.argv[3]) : scenario.rounds;
    const sink = scenario.run(rounds);
    console.log(`${name} rounds=${rounds} sink=${sink}`);
  }
}
