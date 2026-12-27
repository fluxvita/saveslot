// Cancelling a deletion gives the entity's stored rows back as they were in every column, not only
// in the values read from them (03-deletion «Cancelling a deletion and the grace period»): the
// source table, the business table and the current cells. A corroboration whose own evidence was
// deleted is the case that once came back otherwise. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let live: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString(),
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-cancel-rows-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-rows-anchor-"));
}, T);
afterAll(async () => {
  await live?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  await live.reset();
  minute = 0;
  anchor = openFileAnchorStore(join(dir, `${++n}.json`));
  await createTenant(live.store, ctx());
  await schemaDraft(live.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budgets",
          kind: "base",
          description: "a budget over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "amount", type: "text", description: "amount" }],
        },
      ],
    },
  } as never);
}, T);

const rows = (sql: string, params: unknown[] = []): Promise<Any[]> =>
  live.store.read(async (tx) => [...(await tx.query<Any>(sql, params as never)).rows]);

/**
 * What the stored rows of `entity` hold, every column but those that say where the rows came from:
 * `given_seq` and `given_path` of an item the cancellation restated name its event (09 §5.9).
 */
async function stored(entity: string) {
  const [t] = await rows(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_v1' AND table_schema = 'public'",
  );
  const sources = await rows(
    'SELECT * FROM base_sources WHERE row_id = $1 ORDER BY event_seq, field_id COLLATE "C", k, n',
    [entity],
  );
  const business = await rows(`SELECT * FROM ${t.name} WHERE entity_id = $1`, [entity]);
  expect(business.length).toBeGreaterThan(0);
  return {
    sources: sources.map(({ given_seq: _, given_path: __, ...x }) => x),
    business: business.map((x) => JSON.stringify(x)).sort(),
  };
}

describe("a corroboration's evidence deleted, and the deletion cancelled", () => {
  it.each([
    ["from the start of what it corroborates", { valid_from: "2026-11-01" }],
    ["over a part, its end given", { valid_from: "2026-11-05", valid_to: "2026-11-20" }],
    ["no interval given", {}],
  ])(
    "%s: every column as before",
    async (_, interval) => {
      const a: Any = await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "the budget is 300 since November" }],
        ops: [
          { intent: "insert", table: "budgets", valid_from: "2026-11-01", set: { amount: "300" } },
        ],
      } as never);
      const { entity } = a.ops[0].target;
      const b: Any = await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "yes, 300" }],
        ops: [
          {
            intent: "update",
            table: "budgets",
            entity,
            ver: a.ops[0].ver,
            set: { amount: "300" },
            evidence_by_field: { amount: [0] },
            ...interval,
          },
        ],
      } as never);
      const before = await stored(entity);
      expect(before.sources.some((x) => x.corroborated)).toBe(true);

      const [source] = await rows("SELECT source_id AS id FROM sources WHERE seq = $1", [
        b.seq + 1,
      ]);
      const { binding } = await previewDeletion(live.store, { sources: [source.id] });
      await confirmDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${n}` });
      expect((await stored(entity)).sources.some((x) => x.corroborated)).toBe(false);
      await cancelDeletion(live.store, anchor, ctx(), {
        id: binding.deletion,
        request: { content: "keep it" },
      } as never);
      expect(await stored(entity)).toEqual(before);
    },
    T,
  );
});
