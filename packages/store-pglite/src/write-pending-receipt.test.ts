// A write in a deletion's grace period on a row the deletion affects: its receipt is read from the
// state the pending deletions leave, so the content they delete appears nowhere in it, nor in the
// receipt sent again (03-deletion: content pending deletion does not take part in comparison; the
// write is carried out on the state after the deletion). Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
/** The value the deletion takes away: it must not come back in any receipt. */
const DELETED = "the deleted value";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-write-pending-receipt-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-pending-receipt-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

async function setup(table: Any) {
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "ledger", base_version: null, timezone: "UTC", tables: [table] },
  });
  const w = (ops: unknown[], text: string, key?: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops,
      ...(key !== undefined ? { idempotency_key: key } : {}),
    });
  const del = async (text: string) => {
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          [`%${text}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${text.replaceAll(" ", "_")}`,
    });
  };
  const shown = async () => ((await query(s.store, ctx(), { table: table.name })) as Any).rows;
  return { w, del, shown };
}

it(
  "an event row: a write with a version from before the deleted change gets a candidate whose receipt and receipt sent again leave the deleted value out",
  async () => {
    const { w, del, shown } = await setup({
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "b", type: "text", description: "b" },
      ],
    });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "R01 one",
    );
    const row = r1.ops[0].target.row as string;
    const r2 = await w(
      [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: DELETED } }],
      "R02 secret",
    );
    await w(
      [{ table: "rows", intent: "correct", row, ver: r2.ops[0].ver, set: { b: "3" } }],
      "R03 three",
    );
    await del("R02 secret");
    expect((await shown()).map((x: Any) => x.values.b)).toEqual(["3"]);
    // Seen at R01's version: R03 changed b after it, so the write is a candidate against 3.
    const ops = [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: "5" } }];
    const r = await w(ops, "R04 five", "receipt-1");
    expect(r.ops[0].fields.b.result).toBe("candidate");
    expect(JSON.stringify(r)).not.toContain(DELETED);
    const again = await w(ops, "R04 five", "receipt-1");
    expect(again.replayed).toBe(true);
    expect(JSON.stringify(again)).not.toContain(DELETED);
  },
  T,
);

it(
  "a state entity: a write over the deleted stretch with a version from before it gets a candidate whose receipt leaves the deleted value out",
  async () => {
    const { w, del, shown } = await setup({
      name: "plans",
      kind: "base",
      description: "plans",
      time: { type: "state", granularity: "date" },
      fields: [{ name: "b", type: "text", description: "b" }],
    });
    const r1 = await w(
      [{ table: "plans", intent: "insert", set: { b: "1" }, valid_from: "2026-10-01" }],
      "R01 one",
    );
    const entity = r1.ops[0].target.entity as string;
    const r2 = await w(
      [
        {
          table: "plans",
          intent: "update",
          entity,
          ver: r1.ops[0].ver,
          set: { b: DELETED },
          valid_from: "2026-10-10",
        },
      ],
      "R02 secret",
    );
    await w(
      [
        {
          table: "plans",
          intent: "update",
          entity,
          ver: r2.ops[0].ver,
          set: { b: "3" },
          valid_from: "2026-10-20",
        },
      ],
      "R03 three",
    );
    await del("R02 secret");
    expect(JSON.stringify(await shown())).not.toContain(DELETED);
    const r = await w(
      [
        {
          table: "plans",
          intent: "update",
          entity,
          ver: r1.ops[0].ver,
          set: { b: "5" },
          valid_from: "2026-10-05",
        },
      ],
      "R04 five",
    );
    const results = [r.ops[0].fields.b].flat().map((x: Any) => x.result);
    expect(results).toContain("candidate");
    expect(JSON.stringify(r)).not.toContain(DELETED);
  },
  T,
);
