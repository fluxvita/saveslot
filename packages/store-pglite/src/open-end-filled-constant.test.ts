// The open end of a stretch, on a row a schema switch filled a constant `backfill` into, while a
// deletion is in its grace period (03-data-model/03-deletion «Version table»). The end is given
// because a request that is kept states it: the first write gave `amount` no end. The constant
// states nothing, and has no part in it; it is only what the stretch still shows once the deleted
// `amount` is not given. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  history,
  previewDeletion,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { takeFilledRows } from "./testing/filled-rows-taken.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;

takeFilledRows();

let s: ReusableStore;
let dir: string;
let minute = 0;
let n = 0;
let sv = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"7".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString(),
    confirmation: null,
  });
const rows = <R = Any>(sql: string, p: readonly unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, p as never)).rows);
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });

async function draft(owner: Op) {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version: sv === 0 ? null : sv,
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "a budget",
          time: { type: "state", granularity: "date" },
          fields: [text("amount", { required: true }), text("owner", owner)],
        },
      ],
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
  sv = Number((await rows("SELECT current_sv FROM slots"))[0].current_sv);
}
const fill = () => draft({ required: true, backfill: { const: "unset" } });
const say = async (words: string, op: Op): Promise<Any> => {
  const r: Any = await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops: [{ table: "budget", ...op }],
  } as never);
  return r.ops[0];
};

beforeAll(async () => {
  s = await openReusable("saveslot-open-end-filled-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-open-end-filled-"));
  minute = 0;
  sv = 0;
  await createTenant(s.store, ctx());
  return () => rmSync(dir, { recursive: true, force: true });
}, T);

it.each(["before the switch", "after the switch"] as const)(
  "the request written %s: the open end is given",
  async (when) => {
    await draft({});
    const made = await say("we said one", {
      intent: "insert",
      valid_from: "2026-01-01",
      set: { amount: "1" },
    });
    const { entity } = made.target;
    if (when === "after the switch") await fill();
    await say("we said secretword", {
      entity,
      intent: "update",
      ver: made.ver,
      valid_from: "2026-03-03",
      set: { amount: "2" },
    });
    if (when === "before the switch") await fill();
    const [{ op }] = await rows("SELECT max(op) AS op FROM log_events");

    const [{ id }] = await rows(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE '%secretword%'`,
    );
    const p: Any = await previewDeletion(s.store, { sources: [id] });
    await confirmDeletion(s.store, openFileAnchorStore(join(dir, "anchor.json")), ctx(), {
      binding: p.binding,
      handle: "dc_1",
    } as never);

    const r: Any = await history(s.store, ctx(), {
      table: "budget",
      entity,
      mode: "as_of",
      as_of: Number(op),
    } as never);
    expect(r.rows).toHaveLength(2);
    // The day only the removed request states is not given; the open end, which the first request
    // states too, is.
    expect(r.rows[1]).toMatchObject({ values: { owner: "unset" }, valid_to: null });
    expect(r.rows[1]).not.toHaveProperty("valid_from");
    expect(r.rows[1].values).not.toHaveProperty("amount");
  },
  T,
);
