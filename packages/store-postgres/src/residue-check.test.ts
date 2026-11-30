// The check after the residue clean-up (02-architecture §7 «成功判据»): every report of
// `VACUUM (VERBOSE) pg_statistic` counts, the heap's and its TOAST table's; and the warning of a
// relation skipped for want of a grant. The texts are PostgreSQL 18.7's, as the server sent them.

import { describe, expect, it } from "vitest";
import { deadNotRemovable, skipWarning } from "./residue-check.ts";

/** One report, as PostgreSQL 18.7 sent it, for `rel` with `n` rows dead but not yet removable. */
const report = (rel: string, n: number) =>
  `finished vacuuming "probe3.${rel}": index scans: 0
pages: 0 removed, 27 remain, 27 scanned (100.00% of total), 0 eagerly scanned
tuples: 1 removed, 421 remain, ${n} are dead but not yet removable
removable cutoff: 1817, which was 2 XIDs old when operation ended
frozen: 0 pages from table (0.00% of total) had 0 tuples frozen
visibility map: 0 pages set all-visible, 0 pages set all-frozen (0 were all-visible)
index scan not needed: 0 pages from table (0.00% of total) had 0 dead item identifiers removed
avg read rate: 0.000 MB/s, avg write rate: 0.000 MB/s
buffer usage: 67 hits, 0 reads, 0 dirtied
WAL usage: 1 records, 0 full page images, 58 bytes, 0 buffers full
system usage: CPU: user: 0.00 s, system: 0.00 s, elapsed: 0.00 s`;
const verbose = (heap: number, toast: number) => [
  'vacuuming "probe3.pg_catalog.pg_statistic"',
  report("pg_catalog.pg_statistic", heap),
  'vacuuming "probe3.pg_toast.pg_toast_2619"',
  report("pg_toast.pg_toast_2619", toast),
];

describe("deadNotRemovable", () => {
  it("adds the heap's and the TOAST table's counts", () => {
    // As sent with another session's snapshot held: 1 on the heap, 0 on the TOAST table.
    expect(deadNotRemovable(verbose(1, 0))).toBe(1);
    expect(deadNotRemovable(verbose(0, 3))).toBe(3);
    expect(deadNotRemovable(verbose(0, 0))).toBe(0);
  });

  it("no report: undefined, not 0", () => {
    expect(
      deadNotRemovable(['permission denied to vacuum "pg_statistic", skipping it']),
    ).toBeUndefined();
    expect(deadNotRemovable([])).toBeUndefined();
  });
});

describe("skipWarning", () => {
  it("PostgreSQL 18's words for a VACUUM and an ANALYZE skipped, and earlier versions'", () => {
    for (const w of [
      'permission denied to vacuum "pg_statistic", skipping it',
      'permission denied to analyze "pg_authid", skipping it',
      'skipping "notes" --- only table or database owner can vacuum it',
      'skipping vacuum of "notes" --- lock not available',
    ])
      expect(skipWarning(["some other notice", w])).toBe(w);
    expect(skipWarning(verbose(0, 0))).toBeUndefined();
  });
});
