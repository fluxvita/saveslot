// A conflict settled with take_previous whose candidate went on repeating the value past the line a
// write deleted later had stated (03-data-model/03-deletion.md «The authoritative definition of
// reverting» step 2). While that deletion is pending, and after it, the entity takes writes and other
// deletions, and the value the person chose stays. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
let n = 0;
let entity: string | undefined;
/** The entity's version after the last write or decision. */
let ver: string;

const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-20T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-previous-line-anchor-"));
  s = await openReusable("saveslot-previous-line-");
  scratch = await openReusable("saveslot-previous-line-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
async function say(
  words: string,
  set: Record<string, string>,
  [from, to]: readonly [string, string?],
  o: { saw?: string; own?: true; candidate?: true } = {},
) {
  const r = (await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `${words}-WORDS` }],
    idempotency_key: `k-${++n}`,
    ops: [
      {
        table: "budget",
        ...(entity === undefined
          ? { intent: "insert" }
          : { entity, intent: "update", ver: o.saw ?? ver }),
        valid_from: from,
        ...(to === undefined ? {} : { valid_to: to }),
        set,
        ...(o.own ? { evidence_by_field: { amount: [0] } } : {}),
        ...(entity === undefined || o.candidate ? {} : { acknowledge: ["overwrite"] }),
      },
    ],
  } as never)) as Any;
  entity ??= r.ops[0].target.entity;
  ver = r.ops[0].ver;
}
async function confirm(words: string): Promise<string> {
  const [x] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%"${words}-WORDS%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [x.source_id] } as never);
  return (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` })).deletion
    .id;
}
/** From which day which amount, cells saying the same joined. */
async function amounts(): Promise<string[]> {
  const [t] = await rowsOf(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
  );
  const out: string[] = [];
  for (const c of await rowsOf(
    `SELECT valid_from::text AS a, f_f1 AS v FROM "${t.t}"
     WHERE rec_to IS NULL AND field_id = 'f1' ORDER BY valid_from NULLS FIRST`,
  ))
    if (out.at(-1)?.split(": ")[1] !== c.v) out.push(`${c.a}: ${c.v}`);
  return out;
}

/** B alone says 11-05; C says part of it again, up to 11-03. D, who saw A only, says A's 9 again from 11-01: a candidate until 11-05. */
async function history() {
  await s.reset();
  second = 0;
  entity = undefined;
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "a budget over time",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "amount", type: "text", description: "how much" },
            { name: "note", type: "text", description: "a remark" },
          ],
        },
      ],
    },
  } as never);
  await say("A", { amount: "9" }, ["2026-10-01"]);
  const first = ver;
  await say("B", { amount: "1" }, ["2026-11-01", "2026-11-05"]);
  await say("C", { amount: "1" }, ["2026-11-01", "2026-11-03"], { own: true });
  const seen = ver;
  await say("D", { amount: "9" }, ["2026-11-01"], { saw: first, own: true, candidate: true });
  await say("E", { amount: "1" }, ["2026-11-03"], { saw: seen, own: true });
  const [open] = await rowsOf("SELECT id FROM pending_items WHERE state = 'open'");
  const item = (await pending(s.store, ctx(), { id: open.id })) as Any;
  const r = (await resolve(s.store, ctx(), {
    id: open.id,
    item_ver: item.item_ver,
    decision: "take_previous",
  } as never)) as Any;
  ver = r.write.ops[0].ver;
  await say("N", { note: "x" }, ["2026-10-01"]);
}
const STATES = ["none", "pending", "carried out", "cancelled"] as const;
async function deleted(state: (typeof STATES)[number]) {
  await history();
  if (state === "none") return;
  const id = await confirm("B");
  if (state === "carried out")
    await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
  if (state === "cancelled")
    await cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
}
async function sound() {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
}

it.each(STATES)(
  "the deletion %s: the value chosen stays, and the entity takes a write on either field",
  async (state) => {
    await deleted(state);
    expect(await amounts()).toEqual(["2026-10-01: 9"]);
    await say("Y", { note: "z" }, ["2026-12-01"]);
    await say("Z", { amount: "7" }, ["2026-12-01"]);
    expect(await amounts()).toEqual(["2026-10-01: 9", "2026-12-01: 7"]);
    await sound();
  },
  T,
);

it.each(STATES)(
  "the deletion %s: deleting another field's words goes ahead, but for a row one was carried out on",
  async (state) => {
    await deleted(state);
    if (state === "carried out") {
      // What D's record says of 11-05 is cleared by then: a further deletion would replay the
      // decision without that line. Whoever lifts this refusal has to say where it then stops.
      await expect(confirm("N")).rejects.toMatchObject({
        detail: { reason: "not_implemented", kind: "executed_deletion_on_row" },
      });
    } else {
      await confirm("N");
      expect(await amounts()).toEqual(["2026-10-01: 9"]);
    }
    await sound();
  },
  T,
);

it(
  "the other field's words deleted first: the same values",
  async () => {
    await history();
    await confirm("N");
    await confirm("B");
    expect(await amounts()).toEqual(["2026-10-01: 9"]);
    await sound();
  },
  T,
);
