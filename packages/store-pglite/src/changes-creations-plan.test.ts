// The rows `changes` lists as created in its window (kernel read/changes.ts `CREATIONS_SQL`) are
// found from the window's base events of the table, each looking up its row's origin by
// `row_origins`' key: on a store with many rows outside the window, the read does not scan
// `row_origins`. A join on the origin's event alone, filtered by table, has no index to use and
// reads every origin of the tenant's tables; it is planned here too, to show what is avoided, and
// the two reads compared: the same rows.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CREATIONS_SQL } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const EVENTS = 50_000;
const TABLES = 7;

let root: string;
let s: PgliteTenantStore;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-changes-creations-"));
  s = await testBackend({ analyze: "stale" }).open(
    { kind: "pglite", dir: join(root, "tenant") },
    { create: true },
  );
  await s.write(async (tx) => {
    // Stand-in base writes (only the index columns are read here), each creating a row of one of
    // seven tables, and every fifth followed by a write that only updates it.
    await tx.query(
      `INSERT INTO events (seq, header, header_hash, type, actor, at, op, target_table, target_row)
       SELECT g, '{}', 'h', 'write.base', 'u', '2026-11-12T08:00:00.000Z', g,
         't' || (g % $2::int), 'r' || (CASE WHEN g % 5 = 0 THEN g - 1 ELSE g END)
       FROM generate_series(1, $1::int) g`,
      [EVENTS, TABLES] as never,
    );
    await tx.query(
      `INSERT INTO row_origins (row_id, table_id, origin_seq)
       SELECT 'r' || g, 't' || (g % $2::int), g FROM generate_series(1, $1::int) g WHERE g % 5 <> 0`,
      [EVENTS, TABLES] as never,
    );
    await tx.query("ANALYZE events");
    await tx.query("ANALYZE row_origins");
  });
}, T);

afterAll(async () => {
  await s?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

/** The plan of `sql` with `params`, as text, with a cache smaller than the tables (a large store). */
const plan = (sql: string, params: unknown[]) =>
  s.read(async (tx) => {
    await tx.query("SET LOCAL effective_cache_size = '64kB'");
    const r = await tx.query<Record<string, string>>(`EXPLAIN ${sql}`, params as never);
    return r.rows.map((x) => Object.values(x)[0]).join("\n");
  });

const rows = (sql: string, params: unknown[]) =>
  s.read(
    async (tx) =>
      (await tx.query(`${sql} ORDER BY 2, 1`, params as never)).rows as Record<string, unknown>[],
  );

/** The join on the origin's event alone: no index of `row_origins` serves it. */
const BY_ORIGIN = `SELECT o.row_id, e.op, e.seq FROM events e JOIN row_origins o ON o.origin_seq = e.seq
  WHERE e.op > $2 AND e.op <= $3 AND e.type = 'write.base' AND o.table_id = $1`;

/** A window of 200 operations near the end of the log, on one of the tables. */
const WINDOW = ["t1", EVENTS - 300, EVENTS - 100];

describe("the rows created in a changes window", () => {
  it(
    "the join on the origin's event alone scans row_origins (what the read by key avoids)",
    async () => {
      expect(await plan(BY_ORIGIN, WINDOW)).toMatch(/Seq Scan on row_origins/);
    },
    T,
  );

  it(
    "CREATIONS_SQL looks up each window event's row by row_origins' key, with the same rows",
    async () => {
      const p = await plan(CREATIONS_SQL, WINDOW);
      expect(p).not.toMatch(/Seq Scan on row_origins/);
      expect(p).not.toMatch(/Seq Scan on events/);
      expect(p).toMatch(/row_origins_pkey/);
      const made = await rows(CREATIONS_SQL, WINDOW);
      // The window's events on t1 that created a row (every fifth only updated one).
      const expected = Array.from({ length: 200 }, (_, i) => EVENTS - 299 + i).filter(
        (g) => g % TABLES === 1 && g % 5 !== 0,
      );
      expect(made.map((x) => Number(x["seq"]))).toEqual(expected);
      expect(expected.length).toBeGreaterThan(20);
      expect(made).toEqual(await rows(BY_ORIGIN, WINDOW));
    },
    T,
  );

  it(
    "narrowed to one row: the same lookup, and that row's creation alone",
    async () => {
      const one = `${CREATIONS_SQL} AND e.target_row = $4`;
      const g = Array.from({ length: 200 }, (_, i) => EVENTS - 299 + i).find(
        (x) => x % TABLES === 1 && x % 5 !== 0,
      ) as number;
      const params = [...WINDOW, `r${g}`];
      expect(await plan(one, params)).not.toMatch(/Seq Scan/);
      expect(await rows(one, params)).toEqual([{ row_id: `r${g}`, op: g, seq: g }]);
    },
    T,
  );
});
