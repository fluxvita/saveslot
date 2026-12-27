// The step from storage format 8 to 9 (kernel upgrade/format-9.ts): `base_sources` loses the column
// `corroboration_ends`, and has then the columns, in order, of a store made at this format.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STORAGE_FORMAT_VERSION, type TenantStore } from "@fluxvita/saveslot-kernel";
import { toFormat8InTx } from "@fluxvita/saveslot-kernel/testing";
import { expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const columns = async (s: TenantStore) =>
  (
    await s.read((tx) =>
      tx.query<{ c: string }>(
        "SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'base_sources' ORDER BY ordinal_position",
      ),
    )
  ).rows.map((r) => r.c);

it("drops the column, the others as a new store has them", async () => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-format-9-"));
  const ref = { kind: "pglite", dir: join(root, "tenant") } as const;
  try {
    const made = await testBackend().open(ref, { create: true });
    const fresh = await columns(made);
    expect(fresh).not.toContain("corroboration_ends");
    let old: string[] = [];
    await made.write(async (tx) => {
      await toFormat8InTx(tx);
      old = (
        await tx.query<{ c: string }>(
          "SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'base_sources'",
        )
      ).rows.map((r) => r.c);
    });
    expect(old).toContain("corroboration_ends");
    await made.close();
    const up = await testBackend().open(ref);
    try {
      const format = await up.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_format'"),
      );
      expect(Number(format.rows[0]?.value)).toBe(STORAGE_FORMAT_VERSION);
      expect(await columns(up)).toEqual(fresh);
    } finally {
      await up.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
