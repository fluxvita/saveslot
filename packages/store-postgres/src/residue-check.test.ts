// The check after the residue clean-up (02-architecture §7 «成功判据»): every report of
// `VACUUM (VERBOSE) pg_statistic` counts, the heap's and its TOAST table's.

import { describe, expect, it } from "vitest";
import { deadNotRemovable } from "./residue-check.ts";

/** One report of VACUUM (VERBOSE), as PostgreSQL 18 words it, for `rel` with `n` rows kept. */
const report = (rel: string, n: number) =>
  `finished vacuuming "postgres.${rel}": index scans: 0\ntuples: 0 removed, 412 remain, ${n} are dead but not yet removable`;

describe("deadNotRemovable", () => {
  it("adds the heap's and the TOAST table's counts", () => {
    expect(
      deadNotRemovable([report("pg_catalog.pg_statistic", 0), report("pg_toast.pg_toast_2619", 3)]),
    ).toBe(3);
    expect(
      deadNotRemovable([report("pg_catalog.pg_statistic", 2), report("pg_toast.pg_toast_2619", 0)]),
    ).toBe(2);
    expect(
      deadNotRemovable([report("pg_catalog.pg_statistic", 0), report("pg_toast.pg_toast_2619", 0)]),
    ).toBe(0);
  });

  it("no report: undefined, not 0", () => {
    expect(
      deadNotRemovable(['WARNING:  permission denied to vacuum "pg_statistic", skipping it']),
    ).toBe(undefined);
    expect(deadNotRemovable([])).toBe(undefined);
  });
});
