// Writes on a row a deletion touched where judging on the pending deletions' replay cannot answer
// in this version: a row written after a deletion touched it (a second write in the grace period,
// writes after a cancellation), and a row a carried-out deletion touched. The row is read as
// written, as before, and the writes are taken as before: none is refused (07-scope-v1 §3.4 lists
// the grace period's refusals). Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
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
    now: `2026-11-10T${String(8 + Math.floor(++minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-write-pending-fallback-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-pending-fallback-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

/** An event table `rows` with a text field `b`; writes and deletions on it by evidence text. */
async function ledger() {
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "rows",
          kind: "base",
          description: "rows",
          time: { type: "event", field: "day" },
          fields: [
            { name: "day", type: "date", required: true, description: "the day" },
            { name: "b", type: "text", description: "b" },
          ],
        },
      ],
    },
  });
  const w = (ops: unknown[], text: string): Promise<Any> =>
    write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops });
  const del = async (text: string): Promise<string> => {
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          [`%${text}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${text.replaceAll(" ", "_")}`,
    })) as Any;
    return d.deletion.id as string;
  };
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now as never });
  const shown = async () => ((await query(s.store, ctx(), { table: "rows" })) as Any).rows[0];
  /** b set to `b` with the row's current version: the field's result, and b as read after. */
  const correct = async (row: string, b: string, text: string) => {
    const r = await w(
      [{ table: "rows", intent: "correct", row, ver: (await shown()).ver, set: { b } }],
      text,
    );
    return { result: r.ops[0].fields.b.result as string, shown: (await shown()).values.b };
  };
  /** A row with b 2 (S01), then 3 (S02): deleting S02 takes b back to 2. */
  const row = async (): Promise<string> => {
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "2" } }],
      "S01 two",
    );
    const id = r1.ops[0].target.row as string;
    await w(
      [{ table: "rows", intent: "correct", row: id, ver: r1.ops[0].ver, set: { b: "3" } }],
      "S02 three",
    );
    return id;
  };
  return { del, cancel, execute, shown, correct, row };
}

it(
  "two writes in a deletion's grace period, then one after it is carried out: each applied",
  async () => {
    const { del, execute, shown, correct, row } = await ledger();
    const id = await row();
    const d = await del("S02 three");
    expect((await shown()).values.b).toBe("2");
    // The first is judged on the state the deletion leaves; the second, on a row written after the
    // deletion touched it, is judged on the row as written.
    expect(await correct(id, "4", "S03 four")).toEqual({ result: "applied", shown: "4" });
    expect(await correct(id, "5", "S04 five")).toEqual({ result: "applied", shown: "5" });
    await execute(d);
    expect(await correct(id, "6", "S05 six")).toEqual({ result: "applied", shown: "6" });
  },
  T,
);

it(
  "the first write after a deletion is carried out, none in its grace period: applied",
  async () => {
    const { del, execute, shown, correct, row } = await ledger();
    const id = await row();
    await execute(await del("S02 three"));
    expect((await shown()).values.b).toBe("2");
    expect(await correct(id, "4", "S03 four")).toEqual({ result: "applied", shown: "4" });
  },
  T,
);

it(
  "two writes after a deletion is cancelled, then a revoke: each taken",
  async () => {
    const { del, cancel, shown, correct, row } = await ledger();
    const id = await row();
    await cancel(await del("S02 three"));
    expect((await shown()).values.b).toBe("3");
    expect(await correct(id, "4", "S03 four")).toEqual({ result: "applied", shown: "4" });
    expect(await correct(id, "5", "S04 five")).toEqual({ result: "applied", shown: "5" });
    const r = (await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "S05 gone" }],
      ops: [{ table: "rows", intent: "revoke", row: id, ver: (await shown()).ver }],
    })) as Any;
    expect(r.ops[0].fields["*"].result).toBe("applied");
    expect(await shown()).toBeUndefined();
  },
  T,
);
