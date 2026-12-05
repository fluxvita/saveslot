// The format 5 sample holding an entity revoked as a whole (packages/test-backend/fixtures/
// storage-format/5/local-revoked, made on v0.1.0), opened and upgraded by this version: every
// keyed table's entity key index answers as the whole-table reading of the creating events
// (docs/zh-CN/process/decisions/table-indexes-format-6.md §5 "怎么验", `entity_keys`). The daemon's
// format-sample test holds the same sample to its values and to a replay.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { physicalDefinitions } from "@fluxvita/saveslot-kernel";
import {
  createKeyCache,
  entitiesByKey,
  entitiesByKeyWhole,
  existingKeys,
  existingKeysWhole,
  keyOf,
  keyOfWhole,
  similarKeys,
  similarKeysWhole,
  tableKeys,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const SAMPLE = resolve(
  import.meta.dirname,
  "../../test-backend/fixtures/storage-format/5/local-revoked/home.tar.gz",
);
const root = mkdtempSync(join(tmpdir(), "saveslot-entity-keys-sample-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// biome-ignore lint/suspicious/noExplicitAny: compiled definitions read as JSON
type Any = any;

describe("the format 5 sample with an entity revoked whole, upgraded", () => {
  it(
    "every keyed table: lookups, keys of entities, existing and similar keys as the whole-table reading",
    async () => {
      const r = spawnSync("tar", ["-xzpf", SAMPLE, "-C", root]);
      expect(r.status, String(r.stderr)).toBe(0);
      const store = await testBackend({ analyze: "stale" }).open({
        kind: "pglite",
        dir: join(root, "data"),
      });
      try {
        const defs = await store.read((tx) => physicalDefinitions(tx));
        // Each keyed table by its latest physical table.
        const keyed = new Map<string, Any>();
        for (const t of defs.values() as Iterable<Any>)
          if (t.time.type === "state" && (t.entity_key ?? []).length > 0) keyed.set(t.id, t);
        expect(keyed.size).toBeGreaterThan(0);
        let entities = 0;
        let revoked = 0;
        await store.read(async (tx) => {
          for (const t of keyed.values()) {
            const stored = await tableKeys(tx, t);
            entities += stored.size;
            for (const [e, k] of stored) {
              expect(await entitiesByKey(tx, t, k)).toEqual(await entitiesByKeyWhole(tx, t, k));
              expect(await keyOf(tx, t, e)).toEqual(await keyOfWhole(tx, t, e));
              expect(await similarKeys(tx, t, k, [], createKeyCache())).toEqual(
                await similarKeysWhole(tx, t, k),
              );
              const valued = await tx.query(
                `SELECT 1 FROM "${t.physical.table}" WHERE entity_id = $1 LIMIT 1`,
                [e],
              );
              if (valued.rows.length === 0) revoked++;
            }
            for (const n of [1, 10, 100])
              expect(await existingKeys(tx, t, n)).toEqual(await existingKeysWhole(tx, t, n));
          }
        });
        // What the sample is for: entities, one of them revoked as a whole.
        expect(entities).toBeGreaterThan(1);
        expect(revoked).toBeGreaterThan(0);
      } finally {
        await store.close();
      }
    },
    T,
  );
});
