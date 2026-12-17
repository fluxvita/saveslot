// A write to a row the pending deletions left revoked whole, and that is there with them taken
// out: `not_found` naming them (03-deletion «Cancelling a deletion and the grace period»: refused where the row exists without the
// pending deletions but not with them; 04-contract-types `not_found` `deletions`), also where the
// row's first creation is still there and the revoke the deletion's replay puts in effect is why
// it is gone. Fictional names and values.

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
    now: `2026-11-10T08:${String(++minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-write-pending-items-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-pending-items-anchor-"));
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
    const d = (await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${text.replaceAll(" ", "_")}`,
    })) as Any;
    return d.deletion.id as string;
  };
  const shown = async () => ((await query(s.store, ctx(), { table: table.name })) as Any).rows;
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-12T09:00:00.000Z" as never,
    });
  return { w, del, execute, shown };
}

const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    return e;
  }
  return undefined;
};

it(
  "an event row: a stale revoke a candidate, its rival's source deleted: the revoke in effect, a write with an earlier version is not_found naming the deletion",
  async () => {
    const { w, del, execute, shown } = await setup({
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
      "G01 one",
    );
    const row = r1.ops[0].target.row as string;
    const r2 = await w(
      [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: "3" } }],
      "G02 three",
    );
    // Seen at G01's version after G02 changed the row: the revoke is a candidate.
    const rv = await w([{ table: "rows", intent: "revoke", row, ver: r1.ops[0].ver }], "G03 gone");
    expect(rv.ops[0].fields["*"].result).toBe("candidate");
    await w(
      [
        {
          table: "rows",
          intent: "correct",
          row,
          ver: r2.ops[0].ver,
          set: { b: "1" },
          acknowledge: ["overwrite"],
        },
      ],
      "G04 one again",
    );
    // Deleting G02's source judges the revoke again with nothing it conflicts with: in effect, and
    // the row is gone while the deletion is pending, its first creation (G01) still there.
    const d = await del("G02 three");
    expect(await shown()).toEqual([]);
    const e = await thrown(() =>
      w(
        [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: "1" } }],
        "G05 one",
      ),
    );
    expect({ code: e?.code, ...e?.detail }).toEqual({
      code: "not_found",
      reason: "row",
      param: "ops/0",
      deletions: [d],
    });
    // Carried out, the row is read as written again (07-scope-v1 §3.4), where the revoke is still
    // a candidate; the source table holds it in effect, as the deletion's replay left it. A write
    // at the current version meets the row as stored: revoked, as an ordinary write to a revoked
    // row is (04-contract `revoked`), no wider than the answer while the deletion was pending.
    await execute(d);
    expect(await shown()).toEqual([]);
    // The row's current version: the latest version-table entry (the version table is the
    // business table's `__ver`).
    const now = await s.store.read(async (tx) => {
      const t = (
        await tx.query<{ table_name: string }>(
          "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
        )
      ).rows[0]?.table_name as string;
      return Number(
        (await tx.query<{ v: unknown }>(`SELECT max(rec_from) AS v FROM "${t}"`)).rows[0]?.v,
      );
    });
    const late = await thrown(() =>
      w([{ table: "rows", intent: "correct", row, ver: `v${now}.0`, set: { b: "9" } }], "G06 nine"),
    );
    expect({ code: late?.code, revoked_by: late?.detail?.revoked_by }).toEqual({
      code: "revoked",
      revoked_by: rv.seq,
    });
  },
  T,
);
