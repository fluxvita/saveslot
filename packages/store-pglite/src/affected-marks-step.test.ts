// The step from storage format 8 to 9 (kernel upgrade/format-9.ts; 02-architecture §8 «The current
// state»): a store of format 8 opened by this version gets the impact query's marks table
// `affected_marks`, empty, with the columns and indexes a store made at format 9 has, and loses the
// old `possibly_affected` it replaces (0.7.0 is a stop-all upgrade; 0.6 never wrote to it).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { META_KEYS, type TenantStore } from "@fluxvita/saveslot-kernel";
import { toFormat8InTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const roots: string[] = [];
const tenantDir = (): string => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-affected-marks-step-"));
  roots.push(root);
  return join(root, "tenant");
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, 120_000);
const ref = (dir: string) => ({ kind: "pglite", dir }) as const;

/** The marks tables' columns and indexes, and the store's format. */
const shape = (s: TenantStore) =>
  s.read(async (tx) => ({
    columns: (
      await tx.query(
        `SELECT table_name, column_name, data_type, is_nullable, collation_name
         FROM information_schema.columns
         WHERE table_name IN ('affected_marks', 'possibly_affected')
         ORDER BY table_name, ordinal_position`,
      )
    ).rows,
    indexes: (
      await tx.query(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE tablename IN ('affected_marks', 'possibly_affected') ORDER BY indexname`,
      )
    ).rows,
    rows: (await tx.query("SELECT count(*)::int AS n FROM affected_marks")).rows,
    format: (await tx.query("SELECT value FROM meta WHERE key = $1", [META_KEYS.storageFormat]))
      .rows,
  }));

describe("the step from format 8 to 9", () => {
  it(
    "adds affected_marks, empty, as a store made at format 9 has it, and drops possibly_affected",
    async () => {
      const dir = tenantDir();
      const made = await testBackend().open(ref(dir), { create: true });
      const want = await shape(made);
      expect(want.format).toEqual([{ value: "9" }]);
      expect(want.columns.some((c) => c["table_name"] === "possibly_affected")).toBe(false);
      expect(want.columns.map((c) => c["column_name"])).toEqual([
        "id",
        "read_id",
        "table_id",
        "target",
        "reason",
        "since_op",
        "valid_from",
        "valid_to",
        "lifted_by",
        "actor",
        "read_at",
      ]);
      // Listed in the transaction that steps back: the PostgreSQL backend refuses a later
      // transaction on a store whose format is no longer the one it opened.
      const tables = await made.write(async (tx) => {
        await toFormat8InTx(tx);
        return (
          await tx.query<{ t: string }>(
            `SELECT tablename AS t FROM pg_tables
             WHERE tablename IN ('affected_marks', 'possibly_affected') ORDER BY tablename`,
          )
        ).rows.map((x) => x.t);
      });
      expect(tables).toEqual(["possibly_affected"]);
      await made.close();
      const up = await testBackend().open(ref(dir));
      try {
        expect(await shape(up)).toEqual(want);
      } finally {
        await up.close();
      }
    },
    T,
  );
});
