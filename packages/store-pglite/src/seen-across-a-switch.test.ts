// What a read or a premise declaration saw, compared with the row now, where a schema switch filled
// a constant `backfill` in (02-integrity-and-records «Querying the reads a correction affects» and
// «What counts as a changed premise»). A switch is no change of the row and gives it no `ver`
// (01-objects «The version mark `ver`»): a row read before the switch and one read after it carry the same `ver`,
// and both hold again when the constant is written back. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  query,
  readTail,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const WRITER = `u_${"1".repeat(26)}`;
const READER = `u_${"2".repeat(26)}`;
let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let minute = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = (actor = WRITER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-seen-switch-");
  ra = await openReusable("saveslot-seen-switch-a-");
  rb = await openReusable("saveslot-seen-switch-b-");
}, T);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
} as const;
type Kind = keyof typeof TIME;
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });
const OWNER = text("owner", { required: true, backfill: { const: "unset" } });
let sv = 0;
async function draft(kind: Kind, base_version: number | null, more: readonly Op[] = []) {
  const on = { name: "on", type: "date", required: true, description: "the day" };
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version,
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "a budget",
          time: TIME[kind],
          fields: [...(kind === "event" ? [on] : []), text("amount"), text("note"), ...more],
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
  sv = (base_version ?? 0) + 1;
}
const rows = <R = Any>(sql: string) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, [])).rows);
/** One op by the writer; what waits for a confirmation is confirmed. */
const w = async (op: Op, words = "as said"): Promise<Any> => {
  const r: Any = await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: words }],
    ops: [{ table: "budget", ...op }],
  } as never);
  const items = Object.values(r.ops[0].fields ?? {})
    .flat()
    .flatMap((x: Any) => (x.result === "awaiting" ? [x.item as string] : []));
  for (const id of new Set(items)) {
    const i: Any = await pending(s.store, ctx(), { id } as never);
    const c: Any = await resolve(s.store, ctx(), {
      id,
      item_ver: i.item_ver,
      decision: "confirm",
    } as never);
    return c.write.ops[0];
  }
  return r.ops[0];
};
const insert = (kind: Kind, amount: string, more: Op = {}) =>
  w({
    intent: "insert",
    set: { amount, ...more, ...(kind === "event" ? { on: "2026-01-02" } : {}) },
    ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
  });
const correct = (kind: Kind, row: Any, set: Op) =>
  w({
    intent: "correct",
    ...row.target,
    table: "budget",
    ver: row.ver,
    set,
    ...(kind === "state" ? { valid_from: "2026-03-04", valid_to: "2026-04-05" } : {}),
  });
const flags = async () =>
  (await rows<{ reason: string }>("SELECT reason FROM affected_marks")).map((x) => x.reason);
const premises = async () =>
  (await rows<{ state: string }>("SELECT state FROM premise_decls")).map((x) => x.state);
const replays = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });

/** An import appended to this store: the restore count goes to 1, its point the log's end. */
const imported = async () => {
  const tail = await s.store.read(readTail);
  await appendImportEvent(s.store, {
    user: WRITER as never,
    tenant: `tn_${"9".repeat(26)}` as never,
    manifest: {
      saveslot_export: 1,
      tenant_id: TENANT as never,
      event_format: 1,
      restore_count: 0,
      upto: tail?.seq as never,
      upto_hash: tail?.hash as never,
      events: 1,
      exported_at: now() as never,
      pending_deletions: "placeholder",
    },
    now: now() as never,
  });
};

const KINDS = ["none", "event", "state"] as const;
// The field filled in by the switch, or, to compare with, given by a write from the start.
const CASES = KINDS.flatMap((kind) =>
  (["before the switch", "after the switch", "written, no switch"] as const).map(
    (seen) => [kind, seen] as const,
  ),
);
/** The row, `see` called where the case says. */
async function filled(
  kind: Kind,
  seen: (typeof CASES)[number][1],
  see: (row: Any) => Promise<unknown>,
) {
  if (seen === "written, no switch") {
    await draft(kind, null, [text("owner")]);
    const row = await insert(kind, "1", { owner: "unset" });
    await see(row);
    return row;
  }
  await draft(kind, null);
  const row = await insert(kind, "1");
  if (seen === "before the switch") await see(row);
  await draft(kind, 1, [OWNER]);
  if (seen === "after the switch") await see(row);
  return row;
}

describe("a flag on a read of a filled constant", () => {
  it.each(CASES)(
    "a row of kind %s, read %s: set when it is corrected, gone when it is written back",
    async (kind, seen) => {
      const row = await filled(kind, seen, () =>
        query(s.store, ctx(READER), {
          table: "budget",
          ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
        } as never),
      );
      const changed = await correct(kind, row, { owner: "ann" });
      expect(await flags()).toEqual(["correct"]);
      await correct(kind, changed, { owner: "unset" });
      expect(await flags()).toEqual([]);
      await replays();
    },
    T,
  );
});

describe("a premise on a filled constant", () => {
  it.each(CASES)(
    "a row of kind %s, declared %s: changed when it is corrected, current when it is written back",
    async (kind, seen) => {
      const row = await filled(kind, seen, async (b) =>
        w({
          intent: "insert",
          set: {
            amount: "9",
            ...(kind === "event" ? { on: "2026-01-02" } : {}),
            ...(sv === 2 || seen === "written, no switch" ? { owner: "cat" } : {}),
          },
          ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
          premises: [{ ...b.target, table: "budget", ver: b.ver }],
        }),
      );
      expect(await premises()).toEqual(["current"]);
      const changed = await correct(kind, row, { owner: "ann" });
      expect(await premises()).toEqual(["changed"]);
      await correct(kind, changed, { owner: "unset" });
      expect(await premises()).toEqual(["current"]);
      await replays();
    },
    T,
  );

  it.each(CASES)(
    "a row of kind %s, seen %s and declared once it is written back: current from the start",
    async (kind, seen) => {
      const row = await filled(kind, seen, async () => {});
      const changed = await correct(kind, row, { owner: "ann" });
      const declare = (amount: string) =>
        w({
          intent: "insert",
          set: { amount, owner: "cat", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
          ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
          premises: [{ ...row.target, table: "budget", ver: row.ver }],
        });
      await declare("8");
      expect(await premises()).toEqual(["changed"]);
      await correct(kind, changed, { owner: "unset" });
      await declare("9");
      expect(await premises()).toEqual(["current", "current"]);
      await replays();
    },
    T,
  );
});

// The row changed before the switch: what the switch filled in is not of the version seen, and the
// change before it stays one.
describe("a change of the row between what was seen and the switch", () => {
  it.each(KINDS)(
    "a row of kind %s: flagged and changed still, whatever is written back of the constant",
    async (kind) => {
      await draft(kind, null);
      const row = await insert(kind, "1");
      await query(s.store, ctx(READER), {
        table: "budget",
        ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
      } as never);
      await w({
        intent: "insert",
        set: { amount: "9", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        premises: [{ ...row.target, table: "budget", ver: row.ver }],
      });
      const second = await correct(kind, row, { amount: "2" });
      expect([await flags(), await premises()]).toEqual([["correct"], ["changed"]]);
      await draft(kind, 1, [OWNER]);
      const third = await correct(kind, second, { owner: "ann" });
      await correct(kind, third, { owner: "unset" });
      expect(new Set(await flags())).toEqual(new Set(["correct"]));
      expect(await premises()).toEqual(["changed"]);
      await replays();
    },
    T,
  );

  // With no switch between, both go: the constant is what the version seen did not have.
  it.each(KINDS.flatMap((kind) => [true, false].map((filled) => [kind, filled] as const)))(
    "a row of kind %s, what was changed written back, a constant filled in between %s: they stay only then",
    async (kind, filled) => {
      await draft(kind, null);
      const row = await insert(kind, "1");
      await query(s.store, ctx(READER), {
        table: "budget",
        ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
      } as never);
      await w({
        intent: "insert",
        set: { amount: "9", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        premises: [{ ...row.target, table: "budget", ver: row.ver }],
      });
      const second = await correct(kind, row, { amount: "2" });
      expect([await flags(), await premises()]).toEqual([["correct"], ["changed"]]);
      if (filled) await draft(kind, 1, [OWNER]);
      await correct(kind, second, { amount: "1" });
      // On a state table the constant cuts what is flagged in two: compared by the reason.
      expect([[...new Set(await flags())], await premises()]).toEqual(
        filled ? [["correct"], ["changed"]] : [[], ["current"]],
      );
      await replays();
    },
    T,
  );
});

// What changes the row and what does not, where the version mark alone does not say (01-objects «The
// version mark `ver`»).
describe("the row's own change between what was seen and the switch", () => {
  it(
    "is a decision that leaves a stretch without a value, though it gives no version",
    async () => {
      await draft("state", null);
      const first = await w({
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "1", note: "a" },
      });
      const at = { ...first.target, table: "budget", intent: "update" };
      const all = { valid_from: "2026-11-01", valid_to: "2026-11-07" };
      const part = { valid_from: "2026-11-01", valid_to: "2026-11-03" };
      const now = async () =>
        (
          (await query(s.store, ctx(), {
            table: "budget",
            ...first.target,
            valid_during: ["2026-11-01", null],
          } as never)) as Any
        ).rows[0]?.ver;
      const back = async () => {
        const [open] = await rows<{ id: string }>(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict'",
        );
        const i: Any = await pending(s.store, ctx(), { id: open?.id } as never);
        await resolve(s.store, ctx(), {
          id: open?.id,
          item_ver: i.item_ver,
          decision: "take_previous",
        } as never);
      };
      // A revoke taken back, over days before the entity begins; a value then written there.
      const revoked = await w({ ...at, intent: "revoke", ver: first.ver, ...all });
      await w({ ...at, ver: first.ver, ...all, set: { amount: "2" } }, "said two");
      await back();
      const seen = await w(
        {
          ...at,
          ver: await now(),
          ...part,
          set: { amount: "1" },
          acknowledge: ["overwrite"],
        },
        "said again",
      );
      await query(s.store, ctx(READER), {
        table: "budget",
        valid_during: [part.valid_from, part.valid_to],
      } as never);
      await w({
        intent: "insert",
        valid_from: "2026-01-02",
        set: { amount: "9" },
        premises: [
          {
            ...first.target,
            table: "budget",
            ver: seen.ver,
            valid_during: [part.valid_from, part.valid_to],
          },
        ],
      });
      // One who had not seen the value there; taken back to what was before both: nothing.
      await w(
        { ...at, ver: revoked.ver, valid_from: "2026-11-01", set: { amount: "3" } },
        "said late",
      );
      await back();
      expect(await now()).toBe(seen.ver);
      const marked = () =>
        rows<{ read: string }>("SELECT read_id AS read, reason FROM affected_marks ORDER BY id");
      const marks = await marked();
      expect(marks.length).toBeGreaterThan(0);
      expect(await premises()).toEqual(["changed"]);

      await draft("state", 1, [OWNER]);
      // The row's own change, away from what was seen.
      await w({ ...at, ver: seen.ver, valid_from: "2026-11-05", set: { note: "n" } });
      // The row's own change marks later reads too: those marked before are marked still.
      expect(await marked()).toEqual(expect.arrayContaining([...marks]));
      expect(await premises()).toEqual(["changed"]);
      await replays();
    },
    T,
  );

  it.each(KINDS)(
    "is no deletion that left every value as it was, on a row of kind %s",
    async (kind) => {
      const dir = mkdtempSync(join(tmpdir(), "saveslot-seen-switch-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        await draft(kind, null);
        const set = { amount: "1", ...(kind === "event" ? { on: "2026-01-02" } : {}) };
        const from = kind === "state" ? { valid_from: "2026-01-02" } : {};
        const row = await w({ intent: "insert", set, ...from }, "we said it first");
        await w(
          {
            ...row.target,
            table: "budget",
            intent: "update",
            ver: row.ver,
            // The same value from another source.
            set,
            evidence_by_field: { amount: [0], ...(kind === "event" ? { on: [0] } : {}) },
            ...from,
          },
          "we said it again",
        );
        await query(s.store, ctx(READER), {
          table: "budget",
          ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
        } as never);

        const [source] = await rows<{ id: string }>(
          "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE '%it first%'",
        );
        const { binding } = await previewDeletion(s.store, { sources: [source?.id] } as never);
        const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: "dc_1",
        } as never);
        const outcomes = await rows<{ o: string }>(
          "SELECT body::jsonb ->> 'outcome' AS o FROM log_content WHERE path LIKE 'results/%/target'",
        );
        expect(outcomes.map((x) => x.o)).toEqual(["sources_changed"]);
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.deletion.id,
          request: { content: "cancel" },
        } as never);

        await draft(kind, 1, [OWNER]);
        const now: Any = await query(s.store, ctx(), { table: "budget", ...row.target } as never);
        const changed = await correct(
          kind,
          { target: row.target, ver: now.rows[0].ver },
          { owner: "ann" },
        );
        expect(await flags()).toEqual(["correct"]);
        await correct(kind, changed, { owner: "unset" });
        expect(await flags()).toEqual([]);
        await replays();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    T,
  );
});

// A `ver` of the count before the import, read at its own operation (04-contract §15): the switch
// after that operation still counts.
describe("after an import", () => {
  it.each(CASES)(
    "a row of kind %s, seen %s: flagged and changed, both gone when it is written back",
    async (kind, seen) => {
      const row = await filled(kind, seen, () =>
        query(s.store, ctx(READER), {
          table: "budget",
          ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
        } as never),
      );
      await w({
        intent: "insert",
        set: { amount: "9", owner: "cat", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        premises: [{ ...row.target, table: "budget", ver: row.ver }],
      });
      await imported();
      const changed = await correct(kind, row, { owner: "ann" });
      expect(changed.ver).toMatch(/\.1$/);
      expect([await flags(), await premises()]).toEqual([["correct"], ["changed"]]);
      await correct(kind, changed, { owner: "unset" });
      expect([await flags(), await premises()]).toEqual([[], ["current"]]);
    },
    T,
  );
});
