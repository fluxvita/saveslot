// The step from storage format 8 to 9 (kernel upgrade/format-9.ts): `base_sources` loses the column
// `corroboration_ends`, and has then the columns, in order, of a store made at this format.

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

let root: string;
let ref: { readonly kind: "pglite"; readonly dir: string };
let fresh: string[];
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
  await made.write((tx) => toFormat8InTx(tx));
  await made.close();
}, T);
afterEach(() => rmSync(root, { recursive: true, force: true }), T);

const upgraded = async () => {
  const up = await testBackend().open(ref);
  try {
    expect(await formatOf(up)).toBe(STORAGE_FORMAT_VERSION);
    expect(await columns(up)).toEqual(fresh);
  } finally {
    await up.close();
  }
};

it(
  "drops the column, the others as a new store has them; opened again, nothing to do",
  async () => {
    expect(fresh).not.toContain("corroboration_ends");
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
