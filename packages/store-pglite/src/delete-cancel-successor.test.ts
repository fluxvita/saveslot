// A later deletion cancelled while an earlier one, which turned a conflict's candidate awaiting in a
// successor item, is still pending (03-deletion «Corollaries», «Cancelling a deletion and the grace
// period»). The history, on one state entity: "three" inserts it over [11-05, 11-11); "five" sets
// 5 over [11-05, 11-09); "nine early" sets 9 over [11-03, 11-05); "nine wide" (W) sets 9 over
// [11-01, 11-07) at the insert's version, a candidate against "five"; with two candidates, "nine
// narrow" (W2) sets 9 over [11-05, 11-07) at the insert's version too, in the same conflict item.
// D1 deletes "five": the conflict is cleared, W is still of high impact and goes awaiting in a
// successor S (`conflict_cleared_by_deletion`); W2, awaiting too, in a successor S2 of its own, or,
// in a log 0.5.x wrote (one successor for the earliest write), in no item. D2, confirmed after it,
// deletes another source of the entity. Cancelling D2 brings the writes back as they were with D1
// alone: each back awaiting in its successor (restored when D2 superseded it), or W2 in no item as
// 0.5.x left it, nothing opened. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  planDeletionOf,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"8".repeat(26)}`;
const AGENT = `ci_${"2".repeat(26)}`;

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = (actor = `u_${"1".repeat(26)}`) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const rows = async (sql: string, p: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(sql, p as never))).rows as Any[];

beforeAll(async () => {
  s = await openReusable("saveslot-cancel-successor-");
  scratch = await openReusable("saveslot-cancel-successor-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-successor-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "note", type: "text", description: "a note" }],
        },
      ],
    },
  });
}, T);

/** Each write's `write.base` seq, by the words it was said with. */
const writes = new Map<number, string>();
const said = (seq: unknown) => writes.get(Number(seq)) ?? `#${seq}`;

/** The history above; "nine narrow" with `two`. */
async function history(two: boolean) {
  writes.clear();
  deletions.clear();
  const say = async (op: Any, text: string): Promise<Any> => {
    const r: Any = await write(s.store, ctx(AGENT), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
    const base = await rows("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [
      r.seq,
    ]);
    writes.set(Number(base[0].seq), text);
    return r;
  };
  const first = await say(
    {
      intent: "insert",
      table: "plans",
      valid_from: "2026-11-05",
      valid_to: "2026-11-11",
      set: { note: "3" },
    },
    "three",
  );
  const entity = first.ops[0].target.entity as string;
  const seen = first.ops[0].ver as string;
  const update = (from: string, to: string, note: string, ver?: string) => ({
    intent: "update",
    table: "plans",
    entity,
    ...(ver !== undefined ? { ver } : {}),
    valid_from: from,
    valid_to: to,
    set: { note },
  });
  await say(update("2026-11-05", "2026-11-09", "5"), "five");
  await say(update("2026-11-03", "2026-11-05", "9"), "nine early");
  const wide = await say(update("2026-11-01", "2026-11-07", "9", seen), "nine wide");
  expect(wide.pending?.map((x: Any) => x.type)).toEqual(["conflict"]);
  if (two) await say(update("2026-11-05", "2026-11-07", "9", seen), "nine narrow");
}

let handle = 0;
/** The deletions confirmed, by their `deletion.confirmed` seq: D1, D2 and so on, in turn. */
const deletions = new Map<number, string>();
/** Confirms the deletion of the source said with `text`, named `name`. */
async function deleteSaid(text: string, name: string): Promise<{ id: string; seq: number }> {
  const source = (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.source_id as string;
  const { binding } = (await previewDeletion(s.store, { sources: [source] })) as Any;
  const r: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++handle}`,
  });
  deletions.set(Number(r.seq), name);
  return { id: r.deletion.id as string, seq: Number(r.seq) };
}

/**
 * D1, the deletion of "five", as 0.5.x wrote it (one successor for the original item, for its
 * earliest write): both candidates restated awaiting, the one item opened for "nine wide" only
 * ("nine narrow"'s `item.created` left out), with its registry entry as a confirmation leaves it
 * (pending). As deletion-awaiting-successors.test.ts builds it.
 */
async function oldDeleteFive(): Promise<{ id: string; seq: number }> {
  const id = `pi_${"7".repeat(16)}`;
  const narrow = [...writes].find(([, t]) => t === "nine narrow")?.[0] as number;
  const wide = [...writes].find(([, t]) => t === "nine wide")?.[0] as number;
  const five = Number(
    (
      await rows(
        `SELECT s.seq FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE '%"five"%'`,
      )
    )[0]?.seq,
  );
  const due = "2026-11-11T09:00:00.000Z";
  const now = ctx().now;
  const entry = await s.store.write(async (tx) => {
    const slot = (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'home'"))
      .rows[0]?.id as string;
    const plan = await planDeletionOf(tx, { slot, sources: [five as never] });
    const old = {
      ...plan,
      itemEvents: (newId: () => string) =>
        plan.itemEvents(newId).map((x) => ({
          ...x,
          events: x.events.filter(
            (e: Any) => e.type !== "item.created" || e.blocks.target.origin_event !== narrow,
          ),
          opened: x.opened.filter((o) => o.origin !== narrow),
        })),
    };
    const { seq } = await appendDeletion(
      tx,
      old as never,
      {
        id,
        dueAt: due,
        actor: `u_${"1".repeat(26)}` as never,
        now,
        newId: (() => {
          let n = 0;
          return () => `pi_${String(++n).padStart(16, "0")}`;
        })(),
      } as never,
    );
    return {
      deletion: id as never,
      kind: "privacy" as const,
      state: "pending" as const,
      dueAt: due as never,
      confirmedSeq: seq,
      sources: [...plan.sources],
      positions: plan.positions.map((x) => ({ seq: x.seq, path: x.path })) as never,
    };
  });
  await anchor.putDeletion(TENANT as never, entry as never);
  deletions.set(Number(entry.confirmedSeq), "D1");
  const created = await rows(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'item.created' AND c.path = 'target' AND e.seq > $1`,
    [entry.confirmedSeq],
  );
  expect(created.map((x) => JSON.parse(x.body).origin_event)).toEqual([wide]);
  expect(await pendingOf("nine narrow")).toBe("awaiting in no item");
  return { id, seq: Number(entry.confirmedSeq) };
}

const cancel = async (id: string): Promise<Any> =>
  ((await resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never)) as Any)
    .cancelled;

/** The refusal a cancellation gets: `[code, reason, kind]`, or undefined when it goes through. */
async function refusal(id: string): Promise<unknown[] | undefined> {
  try {
    await cancel(id);
  } catch (e) {
    const x = e as Any;
    return [x?.code, x?.detail?.reason, x?.detail?.kind];
  }
  return undefined;
}

/**
 * Every conflict or awaiting item, by its ID: what it is (its kind, the write it was opened for, the
 * deletion that opened it), the write's `origin_event`, and its state now.
 */
async function items(): Promise<Map<string, { name: string; origin: number; state: string }>> {
  const created = await rows(
    `SELECT e.op, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'item.created' AND c.path = 'target' ORDER BY e.seq`,
  );
  const state = new Map(
    (await rows("SELECT id, state FROM pending_items")).map((x) => [x.id, x.state]),
  );
  const out = new Map<string, { name: string; origin: number; state: string }>();
  for (const x of created) {
    const t = JSON.parse(x.body);
    if (t.type !== "conflict" && t.type !== "awaiting_confirmation") continue;
    const by = deletions.get(Number(x.op));
    out.set(t.item, {
      name: `${t.type === "conflict" ? "conflict" : "awaiting"} of ${said(t.origin_event)}${by !== undefined ? `, opened by ${by}` : ""}`,
      origin: Number(t.origin_event),
      state: state.get(t.item),
    });
  }
  return out;
}

/**
 * A write's status now, as the log last gives it (09-event-format §5.7: the most recent readable
 * block): its own `fields/…` block, or a `restated/<k>` of a deletion not cancelled or of a
 * cancellation. With the open awaiting item it is in, if any.
 */
async function pendingOf(text: string): Promise<string> {
  const seq = [...writes].find(([, t]) => t === text)?.[0] as number;
  const blocks = await rows(
    `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE c.body IS NOT NULL AND (
       (c.seq = $1 AND c.path LIKE 'fields/%')
       OR (c.path LIKE 'restated/%' AND (e.type = 'deletion.cancelled' OR (
         e.type = 'deletion.confirmed'
         AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state <> 'cancelled')))))
     ORDER BY c.seq`,
    [seq],
  );
  const given = blocks
    .map((x) => JSON.parse(x.body))
    .filter((b, i) => blocks[i].path.startsWith("fields/") || b.event === seq);
  const status = given.at(-1)?.status as string;
  const holder = [...(await items()).values()].find(
    (x) => x.origin === seq && x.state === "open" && !x.name.startsWith("conflict"),
  );
  return `${status} in ${holder?.name ?? "no item"}`;
}

/** The latest cancellation's `restated/<k>` blocks: the write each restates and its status. */
async function restated(): Promise<string[]> {
  const blocks = await rows(
    `SELECT c.body FROM log_content c WHERE c.path LIKE 'restated/%' AND c.seq =
       (SELECT max(seq) FROM log_events WHERE type = 'deletion.cancelled')`,
  );
  return [
    ...new Set(
      blocks.map((x) => {
        const b = JSON.parse(x.body);
        return `${said(b.event)}: ${b.status}`;
      }),
    ),
  ].sort();
}

const deletionState = async (id: string) =>
  (await rows("SELECT state FROM deletions WHERE id = $1", [id]))[0]?.state as string;

const tail = async () => Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0].seq);

const replaysTheSame = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};

const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id,
    now: "2026-11-12T00:00:00.000Z",
  } as never);

/** The items by name and state, sorted. */
const named = async () => [...(await items()).values()].map((x) => `${x.name}: ${x.state}`).sort();

/**
 * What a cancellation's receipt lists, the items' IDs read as their names; the items restored by
 * name (the receipt has them by ID, random here).
 */
async function receipt(cancelled: Any) {
  const all = await items();
  const name = (id: string) => all.get(id)?.name ?? id;
  return {
    rows: (cancelled.rows as Any[]).length,
    reverted: (cancelled.reverted as Any[]).map((x) => said(x.seq)),
    restored: (cancelled.restored as string[]).map(name).sort(),
  };
}

const C = "conflict of nine wide";
const S = "awaiting of nine wide, opened by D1";
const S2 = "awaiting of nine narrow, opened by D1";

describe("a later deletion cancelled while an earlier one that opened an awaiting successor is pending (03-deletion «Corollaries»)", () => {
  // Each case: D1 deletes "five", D2 `second`; D2 cancelled. The cancellation goes through and
  // opens no item; D1 stays pending, and carried out afterwards; replays agree throughout.
  const cases: {
    name: string;
    two: boolean;
    second: string;
    receipt: { rows: number; reverted: string[]; restored: string[] };
    restated: string[];
    items: string[];
    wide: string;
    narrow?: string;
    /** D1 as 0.5.x wrote it (`oldDeleteFive`). */
    old?: boolean;
  }[] = [
    {
      name: "one candidate, D2 deletes W's own source: S, which D2 superseded, restored; W back awaiting in it",
      two: false,
      second: "nine wide",
      receipt: { rows: 0, reverted: [], restored: [S] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
    },
    {
      name: "one candidate, D2 puts W in effect (deletes the insert's source): S restored, W restated awaiting in it",
      two: false,
      second: "three",
      receipt: { rows: 1, reverted: ["nine wide"], restored: [S] },
      restated: ["nine wide: awaiting"],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
    },
    {
      name: 'two candidates, each with its own successor, D2 deletes "nine early": S2, which D2 superseded, restored; W2 restated awaiting in it',
      two: true,
      second: "nine early",
      receipt: { rows: 1, reverted: ["nine narrow"], restored: [S2] },
      restated: ["nine narrow: awaiting"],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: "two candidates, each with its own successor, D2 deletes W2's own source: S2 restored; W2 back awaiting in it",
      two: true,
      second: "nine narrow",
      receipt: { rows: 0, reverted: [], restored: [S2] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: "two candidates, each with its own successor, D2 deletes the insert's source: both restated awaiting, S and S2 restored",
      two: true,
      second: "three",
      receipt: { rows: 1, reverted: ["nine wide", "nine narrow"], restored: [S2, S] },
      restated: ["nine narrow: awaiting", "nine wide: awaiting"],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: "two candidates, each with its own successor, D2 deletes W's own source: S restored; W2 awaiting in S2 throughout",
      two: true,
      second: "nine wide",
      receipt: { rows: 0, reverted: [], restored: [S] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: 'two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes "nine early": W2, in effect with D2, back awaiting in no item; nothing opened',
      two: true,
      old: true,
      second: "nine early",
      receipt: { rows: 1, reverted: ["nine narrow"], restored: [] },
      restated: ["nine narrow: awaiting"],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in no item",
    },
    {
      name: "two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes W2's own source: W2 back awaiting in no item; nothing opened",
      two: true,
      old: true,
      second: "nine narrow",
      receipt: { rows: 0, reverted: [], restored: [] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in no item",
    },
    {
      name: "two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes the insert's source: both restated awaiting, S restored, W2 in no item",
      two: true,
      old: true,
      second: "three",
      receipt: { rows: 1, reverted: ["nine wide", "nine narrow"], restored: [S] },
      restated: ["nine narrow: awaiting", "nine wide: awaiting"],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in no item",
    },
    {
      name: "two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes W's own source: S restored; the item Y D2 opened for W2 stays open with W2 in it",
      two: true,
      old: true,
      second: "nine wide",
      receipt: { rows: 0, reverted: [], restored: [S] },
      restated: [],
      items: [`${C}: superseded`, "awaiting of nine narrow, opened by D2: open", `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in awaiting of nine narrow, opened by D2",
    },
  ];
  for (const c of cases) {
    it(
      c.name,
      async () => {
        await history(c.two);
        const d1 = c.old === true ? await oldDeleteFive() : await deleteSaid("five", "D1");
        const d2 = await deleteSaid(c.second, "D2");
        const before = [...(await items()).keys()].sort();
        const cancelled = await cancel(d2.id);
        expect(await deletionState(d2.id)).toBe("cancelled");
        expect(await deletionState(d1.id)).toBe("pending");
        // No item opened: the same items as before, in the states given.
        expect([...(await items()).keys()].sort()).toEqual(before);
        expect(await named()).toEqual([...c.items].sort());
        expect(await receipt(cancelled)).toEqual(c.receipt);
        expect(await restated()).toEqual(c.restated);
        expect(await pendingOf("nine wide")).toBe(c.wide);
        if (c.narrow !== undefined) expect(await pendingOf("nine narrow")).toBe(c.narrow);
        expect(await replaysTheSame()).toEqual([]);
        await carryOut(d1.id);
        expect(await deletionState(d1.id)).toBe("executed");
        expect(await named()).toEqual([...c.items].sort());
        expect(await replaysTheSame()).toEqual([]);
      },
      T,
    );
  }

  it(
    "an earlier deletion cancelled while a later one is still pending on the row: still refused (cancellation_opens_item), nothing written",
    async () => {
      // Da deletes W ("nine wide"): the conflict item superseded, no candidate left. Db then
      // deletes "five". Cancelling Da would bring W back awaiting (Db pending): an item to open,
      // as Da is not the last pending deletion on the row.
      await history(false);
      const da = await deleteSaid("nine wide", "Da");
      const db = await deleteSaid("five", "Db");
      expect(await named()).toEqual([`${C}: superseded`]);
      const at = await tail();
      expect(await refusal(da.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(da.id)).toBe("pending");
      expect(await deletionState(db.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );

  it(
    "an earlier deletion cancelled after the later one was confirmed: the later one's cancellation still refused (cancellation_opens_item), nothing written",
    async () => {
      // D0 deletes the insert's source, Dp "five": W takes effect, the conflict item superseded,
      // no successor opened. d deletes W. D0 cancelled (W back a candidate with d pending, in no
      // item). Cancelling d would leave W awaiting (Dp pending) in no item, a state the log never
      // had: an item to open, as before.
      await history(false);
      const d0 = await deleteSaid("three", "D0");
      const dp = await deleteSaid("five", "Dp");
      const d = await deleteSaid("nine wide", "d");
      expect(await refusal(d0.id)).toBeUndefined();
      const at = await tail();
      expect(await refusal(d.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(d.id)).toBe("pending");
      expect(await deletionState(dp.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );

  it(
    "two candidates as 0.5.x writes them, an earlier deletion cancelled after the later one was confirmed: refused (cancellation_opens_item), though W2 is left in no item by the log",
    async () => {
      // D1 deletes "five" as 0.5.x wrote it: S opened for W, W2 awaiting in no item. D0 deletes the insert's source
      // (both in effect, S superseded); d deletes W2. D0 cancelled: S restored. Cancelling d would
      // leave W2 awaiting in no item; d is the last pending deletion on the row, but D0, confirmed
      // before it, was cancelled after its confirmation: the state after is not read as one the
      // log had, and the cancellation is refused as before.
      await history(true);
      const d1 = await oldDeleteFive();
      const d0 = await deleteSaid("three", "D0");
      const d = await deleteSaid("nine narrow", "d");
      expect(await refusal(d0.id)).toBeUndefined();
      expect(await named()).toEqual([`${C}: superseded`, `${S}: open`].sort());
      const at = await tail();
      expect(await refusal(d.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(d.id)).toBe("pending");
      expect(await deletionState(d1.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );

  it(
    "deleted, cancelled, deleted again from the same source: the new successor is restored, not the one the first cancellation superseded",
    async () => {
      await history(false);
      const d1 = await deleteSaid("five", "D1");
      await cancel(d1.id);
      const again = await deleteSaid("five", "D1 again");
      const d2 = await deleteSaid("nine wide", "D2");
      const before = [...(await items()).keys()].sort();
      const cancelled = await cancel(d2.id);
      expect([...(await items()).keys()].sort()).toEqual(before);
      const items_ = [
        `${C}: superseded`,
        `${S}: superseded`,
        "awaiting of nine wide, opened by D1 again: open",
      ].sort();
      expect(await named()).toEqual(items_);
      expect(await receipt(cancelled)).toEqual({
        rows: 0,
        reverted: [],
        restored: ["awaiting of nine wide, opened by D1 again"],
      });
      expect(await pendingOf("nine wide")).toBe(
        "awaiting in awaiting of nine wide, opened by D1 again",
      );
      expect(await deletionState(again.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
      await carryOut(again.id);
      expect(await named()).toEqual(items_);
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );
});
