// How the test files are shared out among the shards of a CI job (.github/workflows/ci.yml): by the
// time each took before (scripts/test-times.json), not by number as Vitest does, whose shards of
// the same number of files take from 16 to 27 minutes. vitest.config.ts gives this to Vitest.
//
// The table is a file of the repository and not a cache or an artifact of an earlier run: the
// shards of one run each work out the whole division for themselves, so all of them must read the
// same table, or a file would be in no shard and nobody would know. `scripts/test-times.ts` writes it.

import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/** Seconds by test file, from the repository's root, on each backend. */
export interface Times {
  readonly pglite: Readonly<Record<string, number>>;
  readonly postgres: Readonly<Record<string, number>>;
}

export const TIMES_FILE = join(import.meta.dirname, "test-times.json");

/**
 * What a file not in the table counts for (seconds): about the mean of the files added lately. The
 * median of all, about 1 s, would put several new slow ones in one shard.
 */
export const UNKNOWN = 60;

/** What a file takes besides its tests, so that none counts for nothing (seconds). */
const LEAST = 0.5;

const weight = (file: string, times: Readonly<Record<string, number>>) =>
  Math.max(times[file] ?? UNKNOWN, LEAST);

/** `files`, the longest first; the order does not depend on the one given. */
export function longestFirst(
  files: readonly string[],
  times: Readonly<Record<string, number>>,
): string[] {
  return files.toSorted((a, b) => weight(b, times) - weight(a, times) || (a < b ? -1 : 1));
}

/** `files` in `count` shards of about the same time: the longest first, each to the shard with the least. */
export function shardsByTime(
  files: readonly string[],
  times: Readonly<Record<string, number>>,
  count: number,
): string[][] {
  const shards = Array.from({ length: count }, () => ({ time: 0, files: [] as string[] }));
  for (const file of longestFirst(files, times)) {
    const least = shards.reduce((a, b) => (b.time < a.time ? b : a));
    least.time += weight(file, times);
    least.files.push(file);
  }
  return shards.map((s) => s.files);
}

function timesHere(): Readonly<Record<string, number>> {
  const times: Times = JSON.parse(readFileSync(TIMES_FILE, "utf8"));
  return process.env["SAVESLOT_TEST_BACKEND"] === "postgres" ? times.postgres : times.pglite;
}

/** Vitest's sequencer with the shards above, and in a shard the longest file first. Without `--shard`, Vitest's own. */
export class ByTime extends BaseSequencer {
  #path(spec: TestSpecification): string {
    return relative(this.ctx.config.root, spec.moduleId).split(sep).join("/");
  }

  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const shard = this.ctx.config.shard;
    if (shard === undefined) return files;
    const paths = files.map((f) => this.#path(f));
    const mine = new Set(shardsByTime(paths, timesHere(), shard.count)[shard.index - 1]);
    return files.filter((_, i) => mine.has(paths[i] as string));
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    if (this.ctx.config.shard === undefined) return super.sort(files);
    const order = longestFirst(
      files.map((f) => this.#path(f)),
      timesHere(),
    );
    const at = new Map(order.map((path, i) => [path, i]));
    return files.toSorted(
      (a, b) => (at.get(this.#path(a)) as number) - (at.get(this.#path(b)) as number),
    );
  }
}
