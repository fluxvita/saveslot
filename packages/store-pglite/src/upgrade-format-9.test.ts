// The step from storage format 8 to 9 (kernel upgrade/format-9.ts): `base_sources` loses the column
// `corroboration_ends`, and has then the columns, in order, of a store made at this format;
// `external_keys` gains the index by `yielded_row`, and the indexes are those of such a store. With
// the index, neither lookup by `yielded_row` reads the whole table.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STORAGE_FORMAT_VERSION, type TenantStore } from "@fluxvita/saveslot-kernel";
import { toFormat8InTx } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const columns = async (s: TenantStore) =>
  (
    await s.read((tx) =>
      tx.query<{ c: string }>(
        "SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'base_sources' ORDER BY ordinal_position",
      ),
    )
  ).rows.map((r) => r.c);

/** Every index of the kernel's schema, by its definition. */
const indexes = async (s: TenantStore) =>
  (
    await s.read((tx) =>
      tx.query<{ d: string }>(
        "SELECT indexdef AS d FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexdef",
      ),
    )
  ).rows.map((r) => r.d);

let root: string;
let ref: { readonly kind: "pglite"; readonly dir: string };
let fresh: string[];
let freshIndexes: string[];
const formatOf = async (s: TenantStore) =>
  Number(
    (
      await s.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_format'"),
      )
    ).rows[0]?.value,
  );

/** A closed local store of format 8. */
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-format-9-"));
  ref = { kind: "pglite", dir: join(root, "tenant") };
  const made = await testBackend().open(ref, { create: true });
  fresh = await columns(made);
  freshIndexes = await indexes(made);
  await made.write((tx) => toFormat8InTx(tx));
  await made.close();
}, T);
afterEach(() => rmSync(root, { recursive: true, force: true }), T);

const upgraded = async () => {
  const up = await testBackend().open(ref);
  try {
    expect(await formatOf(up)).toBe(STORAGE_FORMAT_VERSION);
    expect(await columns(up)).toEqual(fresh);
    expect(await indexes(up)).toEqual(freshIndexes);
  } finally {
    await up.close();
  }
};

it(
  "drops the column and adds the index, the rest as a new store has them; opened again, nothing to do",
  async () => {
    expect(fresh).not.toContain("corroboration_ends");
    expect(freshIndexes.filter((d) => d.includes("(yielded_row)"))).toHaveLength(1);
    await upgraded();
    await upgraded();
  },
  T,
);

it(
  "stopped after the column is dropped: nothing of the step stays, and the next open does it",
  async () => {
    const stopped = testBackend({
      formatUpgrade: {
        format: STORAGE_FORMAT_VERSION,
        steps: [
          {
            from: 8,
            statements: [
              // Fails unless the column is there: the store is at format 8 as a whole.
              "ALTER TABLE base_sources DROP COLUMN corroboration_ends",
              "SELECT 1 / 0",
            ],
          },
        ],
      },
    });
    // Twice: the second attempt finds the column as the first did.
    for (let i = 0; i < 2; i++)
      await expect(stopped.open(ref)).rejects.toMatchObject({
        code: "upgrade_failed",
        sqlState: "22012",
      });
    await upgraded();
  },
  T,
);

it(
  "a key's lookups by the row that yielded it use the index, not the whole table",
  async () => {
    const up = await testBackend().open(ref);
    try {
      await up.write((tx) =>
        tx.query(
          `INSERT INTO external_keys (table_id, key_values, holder_row, yielded_row, state)
           SELECT 'tb_' || (i % 3), '["' || i || '"]', 'r_' || i,
                  CASE WHEN i % 1000 = 0 THEN 'y_' || i END, 'present'
             FROM generate_series(1, 30000) i`,
        ),
      );
      await up.write((tx) => tx.query("ANALYZE external_keys"));
      // As write/receipt.ts and write/pipeline.ts (`yieldedTo`) ask.
      for (const where of ["(holder_row = $2 OR yielded_row = $2)", "yielded_row = $2"]) {
        const plan = (
          await up.read((tx) =>
            tx.query<Record<string, string>>(
              `EXPLAIN SELECT holder_row FROM external_keys WHERE table_id = $1 AND ${where}`,
              ["tb_1", "y_1000"],
            ),
          )
        ).rows
          .map((r) => Object.values(r)[0])
          .join("\n");
        expect(plan).toContain("external_keys_yielded");
        expect(plan).not.toContain("Seq Scan");
      }
    } finally {
      await up.close();
    }
  },
  T,
);
