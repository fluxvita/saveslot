// Writes scripts/test-times.json, what the shards of CI are divided by (scripts/shards.ts), from the
// logs of runs of `ci` that passed.
//
// Usage: node scripts/test-times.ts <run id>…   (needs `gh`, signed in)
//
// A runner can take twice as long as another over the same files, so give three runs or more: a
// file's time is the median of what it took in them. The tests on PostgreSQL run on `main`, on a
// release branch, nightly and by hand, not on a pull request: one of the runs at least is one of
// those. A file none of the runs has keeps its time; one that is gone from the repository is left out.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { TIMES_FILE, type Times } from "./shards.ts";

type Backend = keyof Times;

/** The seconds each test file took, in the log of a job. A file run twice (READS_OFF) has its first time. */
export function timesIn(log: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const line of stripVTControlCharacters(log).split("\n")) {
    const m =
      /\s[✓❯↓] ((?:packages|scripts|evals)\/\S+\.test\.ts) \(\d+ tests?[^)]*\)(?: (\d+)\s?ms)?/.exec(
        line,
      );
    if (m && !found.has(m[1] as string)) found.set(m[1] as string, Number(m[2] ?? 0) / 1000);
  }
  return found;
}

const median = (values: readonly number[]): number => {
  const v = values.toSorted((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1
    ? (v[mid] as number)
    : ((v[mid - 1] as number) + (v[mid] as number)) / 2;
};

/** `old` with the medians of `seen`, whole seconds, in the order of the paths, without the files not `there`. */
export function merged(
  old: Readonly<Record<string, number>>,
  seen: readonly ReadonlyMap<string, number>[],
  there: (file: string) => boolean,
): Record<string, number> {
  const all = new Map<string, number[]>();
  for (const times of seen) {
    for (const [file, t] of times) all.set(file, [...(all.get(file) ?? []), t]);
  }
  const files = [...new Set([...Object.keys(old), ...all.keys()])].filter(there).sort();
  return Object.fromEntries(
    files.map((f) => {
      const t = all.get(f);
      return [f, t === undefined ? (old[f] as number) : Math.round(median(t))];
    }),
  );
}

function main(runs: readonly string[]): void {
  const root = join(import.meta.dirname, "..");
  const gh = (path: string, ...args: string[]) =>
    execFileSync("gh", ["api", `repos/{owner}/{repo}/actions/${path}`, ...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 1 << 28,
    });
  const seen: Record<Backend, Map<string, number>[]> = { pglite: [], postgres: [] };
  for (const run of runs) {
    const jobs = gh(
      `runs/${run}/jobs?per_page=100`,
      "--jq",
      '.jobs[] | select(.conclusion == "success" and (.name | test("shard \\\\d"))) | "\\(.id) \\(.name)"',
    );
    for (const job of jobs.split("\n").filter((l) => l !== "")) {
      const [id, name] = [job.slice(0, job.indexOf(" ")), job.slice(job.indexOf(" ") + 1)];
      const times = timesIn(gh(`jobs/${id}/logs`));
      seen[name.startsWith("test-postgres") ? "postgres" : "pglite"].push(times);
      console.log(`${run} ${name}: ${times.size} files`);
    }
  }
  const old: Times = existsSync(TIMES_FILE)
    ? JSON.parse(readFileSync(TIMES_FILE, "utf8"))
    : { pglite: {}, postgres: {} };
  const there = (f: string) => existsSync(join(root, f));
  const times: Times = {
    pglite: merged(old.pglite, seen.pglite, there),
    postgres: merged(old.postgres, seen.postgres, there),
  };
  writeFileSync(TIMES_FILE, `${JSON.stringify(times, null, 2)}\n`);
}

if (import.meta.main) {
  const runs = process.argv.slice(2);
  if (runs.length === 0 || !runs.every((r) => /^\d+$/.test(r))) {
    console.error("usage: node scripts/test-times.ts <run id>…");
    process.exit(2);
  }
  main(runs);
}
