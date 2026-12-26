// A key transferred to a row given it (03-data-model/04-write-and-read.md «Adding keys to rows that have none»,
// «How the holder is decided», «Transferred keys, undo and deletion»; 09-references-conflict-sync «Conflict criteria»): the key held
// by a revoked row created with it moves to the row given it, the event naming where it came
// from (`key_from`); a key a row was given is not transferred again; the row that gave its key up
// does not exist again by any path (undo of its revoke, include_later, confirming such an undo,
// taking a candidate that would restore it); a sync then hitting the row given the key inherits
// the baseline of the row it came from; a receipt of the row that gave the key up, replayed, still
// names the key it held then; the log replayed from empty agrees.

import {
  catalog,
  createOpsContext,
  createTenant,
  readEvents,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { evaluateLog, type LogEntry, type TableSchema } from "@fluxvita/saveslot-reference";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const OTHER = `ci_${"2".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: receipts and blocks read loosely in a test
type Any = any;

// `meals`: timeless, keyed by (origin, external_id); `energy` and `note` in one conflict group,
// `rating` alone.
const MEALS = {
  name: "meals",
  kind: "base",
  description: "a meal",
  time: { type: "none" },
  fields: [
    { name: "origin", type: "text", description: "the source system" },
    { name: "external_id", type: "text", description: "its ID there" },
    { name: "energy", type: "integer", description: "kcal" },
    { name: "note", type: "text", description: "a note" },
    { name: "rating", type: "integer", description: "1 to 5" },
  ],
  together: [["energy", "note"]],
  external_key: ["origin", "external_id"],
};
const DOCUMENT = { slot: "food", base_version: null, timezone: "Asia/Shanghai", tables: [MEALS] };

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const w = (params: unknown, actor = USER): Promise<Any> => write(s.store, ctx(actor), params);
const ops = (list: unknown[], actor = USER) => w({ sv: 1, ops: list }, actor);
async function refusedBy(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...x.detail };
  }
  return "accepted";
}
const refused = (params: unknown) => refusedBy(() => w(params));
const tail = async () => (await s.store.read(readTail))?.seq ?? 0;
/** The `write.head` block `ops/<i>/target` of operation `op`. */
const headTarget = (op: number, i: number) =>
  s.store.read(async (tx) => {
    const evs = await readEvents(tx, op, (await readTail(tx))?.seq ?? op);
    const head = evs.find((e) => e.header["seq"] === op && e.header["type"] === "write.head");
    const b = head?.blocks.get(`ops/${i}/target`);
    return b?.state === "present" ? (b.value as Any) : undefined;
  });
const KEY = { origin: "band_app", external_id: "m-2" };
const K = '["band_app","m-2"]';
const byKey = (set: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  intent: "update",
  table: "meals",
  external_key: KEY,
  set,
  ...extra,
});
const addKey = (row: string, ver: string, set?: Record<string, unknown>) => ({
  intent: "update",
  table: "meals",
  row,
  ver,
  external_key: KEY,
  ...(set !== undefined ? { set } : {}),
});
const revoke = (row: string, ver: string) => ({ intent: "revoke", table: "meals", row, ver });
const entries = () =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ key_values: string; holder_row: string; yielded_row: string | null }>(
        "SELECT key_values, holder_row, yielded_row FROM external_keys ORDER BY key_values",
      )
    ).rows.map((x) => [x.key_values, x.holder_row, x.yielded_row]),
  );
/** A meal written by hand (no key): its row and ver. */
const byHand = async (set: Record<string, unknown> = { energy: 600 }) => {
  const r = await ops([{ intent: "insert", table: "meals", set }]);
  return { row: r.ops[0].target.row as string, ver: r.ops[0].ver as string };
};
/** The meal synced by key K: its row and ver. */
const synced = async (set: Record<string, unknown> = { energy: 650 }) => {
  const r = await ops([byKey(set)]);
  expect(r.ops[0].outcome).toBe("created");
  return { row: r.ops[0].target.row as string, ver: r.ops[0].ver as string, seq: r.seq as number };
};
const replayedFromEmpty = async () =>
  (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;

beforeAll(async () => {
  s = await openReusable("saveslot-key-transfer-");
  scratch = await openReusable("saveslot-key-transfer-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await registerActors(s.store, [OTHER]);
  await schemaDraft(s.store, ctx(), { document: structuredClone(DOCUMENT) });
}, T);

describe("the example of 04-write-and-read «How the holder is decided»", () => {
  it(
    "#30 to #60: transferred in one request, the sync judged on the inherited baseline, the revoke not undone, the key not passed on",
    async () => {
      // #30: the connector creates r_S by K.
      const S = await synced({ energy: 650 });
      // #40: the agent records r_M by hand.
      const M = await byHand({ energy: 600 });
      // #45: one request, the revoke of r_S then the key for r_M.
      const t = await ops([revoke(S.row, S.ver), addKey(M.row, M.ver)]);
      expect(t.ops[1]).toMatchObject({ target: { row: M.row, external_key: KEY } });
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(await headTarget(t.seq, 1)).toMatchObject({ row: M.row, key_from: S.row });
      // The same record, 650: the baseline is r_S's 650, the same, unchanged; r_M keeps 600 and no
      // event is appended.
      const before = await tail();
      const same = await ops([byKey({ energy: 650 })]);
      expect(same.ops[0]).toMatchObject({ outcome: "unchanged", target: { row: M.row } });
      expect(await tail()).toBe(before);
      // #60: the source changes to 700: against the baseline 650, nobody changed energy since #45.
      const changed = await ops([byKey({ energy: 700 })]);
      expect(changed.ops[0]).toMatchObject({ outcome: "updated", target: { row: M.row } });
      expect(changed.ops[0].fields.energy).toMatchObject({ result: "applied", after: "700" });
      // The revoke of r_S in #45 is not undone: K is r_M's.
      expect(
        await refused({ sv: 1, ops: [{ table: "meals", row: S.row, revert: { undo: t.seq } }] }),
      ).toMatchObject({
        code: "invalid_argument",
        reason: "external_key_transferred",
        holder: M.row,
      });
      // r_M revoked, K for another row r_Z: not transferred again.
      const Z = await byHand({ energy: 1 });
      const m = changed.ops[0].ver as string;
      expect(await refused({ sv: 1, ops: [revoke(M.row, m), addKey(Z.row, Z.ver)] })).toEqual({
        code: "invalid_argument",
        reason: "external_key_not_transferable",
        param: "ops/1/external_key",
        holder: M.row,
      });
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );
});

describe("whether the key is transferred", () => {
  it(
    "revoked in an earlier request: transferred; the receipt is an update's, the key named",
    async () => {
      const S = await synced();
      const M = await byHand();
      await ops([revoke(S.row, S.ver)]);
      const t = await ops([addKey(M.row, M.ver)]);
      expect(t.status).toBe("saved");
      expect(t.ops[0]).toMatchObject({ target: { row: M.row, external_key: KEY } });
      expect(Object.keys(t.ops[0].fields).sort()).toEqual(["external_id", "origin"]);
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(await headTarget(t.seq, 0)).toMatchObject({ row: M.row, key_from: S.row });
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );

  it(
    "the key given to a row by hand, that row revoked: not transferable, the holder named",
    async () => {
      const A = await byHand({ energy: 1 });
      const a = await ops([addKey(A.row, A.ver)]);
      await ops([revoke(A.row, a.ops[0].ver)]);
      const M = await byHand();
      const before = await tail();
      expect(await refused({ sv: 1, ops: [addKey(M.row, M.ver)] })).toEqual({
        code: "invalid_argument",
        reason: "external_key_not_transferable",
        param: "ops/0/external_key",
        holder: A.row,
      });
      expect(await tail()).toBe(before);
      expect(await entries()).toEqual([[K, A.row, null]]);
    },
    T,
  );

  it(
    "the row given the key revoked: a sync is skipped, its revoke undone as usual, the key its own",
    async () => {
      const S = await synced();
      const M = await byHand();
      const t = await ops([revoke(S.row, S.ver), addKey(M.row, M.ver)]);
      const rv = await ops([revoke(M.row, t.ops[1].ver)]);
      const skip = await ops([byKey({ energy: 700 })]);
      expect(skip.ops[0]).toMatchObject({
        outcome: "skipped",
        target: { row: M.row },
        skip_reason: "revoked",
      });
      const u = await ops([{ table: "meals", row: M.row, revert: { undo: rv.seq } }]);
      expect(u.status).toBe("saved");
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );
});

describe("the row that gave its key up does not exist again", () => {
  it(
    "include_later sweeping its revoke: awaiting; confirmed, external_key_transferred",
    async () => {
      const S = await synced({ energy: 650 });
      const x = await ops([
        { intent: "update", table: "meals", row: S.row, ver: S.ver, set: { rating: 4 } },
      ]);
      await ops([revoke(S.row, x.ops[0].ver)], OTHER);
      const M = await byHand();
      await ops([addKey(M.row, M.ver)]);
      const c = await ops([
        { table: "meals", row: S.row, revert: { undo: x.seq, include_later: true } },
      ]);
      expect(c.status).toBe("pending");
      const item = c.pending[0];
      expect(
        await refusedBy(() =>
          resolve(s.store, ctx(), { id: item.id, decision: "confirm", item_ver: item.item_ver }),
        ),
      ).toMatchObject({
        code: "invalid_argument",
        reason: "external_key_transferred",
        holder: M.row,
      });
      expect(await entries()).toEqual([[K, M.row, S.row]]);
    },
    T,
  );

  it(
    "an undo awaiting before the transfer, confirmed after: external_key_transferred",
    async () => {
      const S = await synced({ energy: 650 });
      const x = await ops([
        { intent: "update", table: "meals", row: S.row, ver: S.ver, set: { rating: 4 } },
      ]);
      await ops([revoke(S.row, x.ops[0].ver)], OTHER);
      const c = await ops([
        { table: "meals", row: S.row, revert: { undo: x.seq, include_later: true } },
      ]);
      expect(c.status).toBe("pending");
      const M = await byHand();
      await ops([addKey(M.row, M.ver)]);
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      const item = c.pending[0];
      expect(
        await refusedBy(() =>
          resolve(s.store, ctx(), { id: item.id, decision: "confirm", item_ver: item.item_ver }),
        ),
      ).toMatchObject({
        code: "invalid_argument",
        reason: "external_key_transferred",
        holder: M.row,
      });
    },
    T,
  );

  it(
    "taking a candidate that would restore it: external_key_transferred",
    async () => {
      const S = await synced({ energy: 650 });
      // Its revoke, then a write on the version before it: a candidate on its existence.
      await ops([revoke(S.row, S.ver)]);
      const late = await ops(
        [{ intent: "update", table: "meals", row: S.row, ver: S.ver, set: { rating: 3 } }],
        OTHER,
      );
      expect(late.status).toBe("pending");
      const item = late.pending[0];
      const M = await byHand();
      await ops([addKey(M.row, M.ver)]);
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(
        await refusedBy(() =>
          resolve(s.store, ctx(), {
            id: item.id,
            decision: "take_candidate",
            item_ver: item.item_ver,
          }),
        ),
      ).toMatchObject({
        code: "invalid_argument",
        reason: "external_key_transferred",
        holder: M.row,
      });
      // Keeping the revoke in effect is fine.
      const kept = await resolve(s.store, ctx(), {
        id: item.id,
        decision: "keep_effective",
        item_ver: item.item_ver,
      });
      expect(kept).toBeDefined();
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );
});

describe("two transfers replayed together (apply reads each operation's own head)", () => {
  it(
    "two operations each transferring a key, at the same op index: replayed from empty, each entry its own",
    async () => {
      const S1 = await synced({ energy: 650 });
      const s2 = await ops([
        {
          intent: "update",
          table: "meals",
          external_key: { origin: "band_app", external_id: "m-3" },
          set: { energy: 700 },
        },
      ]);
      const S2 = { row: s2.ops[0].target.row as string, ver: s2.ops[0].ver as string };
      const M1 = await byHand({ energy: 600 });
      const M2 = await byHand({ energy: 610 });
      await ops([revoke(S1.row, S1.ver), addKey(M1.row, M1.ver)]);
      await ops([
        revoke(S2.row, S2.ver),
        {
          intent: "update",
          table: "meals",
          row: M2.row,
          ver: M2.ver,
          external_key: { origin: "band_app", external_id: "m-3" },
        },
      ]);
      const want = [
        [K, M1.row, S1.row],
        ['["band_app","m-3"]', M2.row, S2.row],
      ];
      expect(await entries()).toEqual(want);
      // From empty, the whole log is applied in one go: the second operation's key_from is its own.
      expect(await replayedFromEmpty()).toEqual([]);
      const replayed = await scratch.store.read(async (tx) =>
        (
          await tx.query<{ key_values: string; holder_row: string; yielded_row: string | null }>(
            "SELECT key_values, holder_row, yielded_row FROM external_keys ORDER BY key_values",
          )
        ).rows.map((x) => [x.key_values, x.holder_row, x.yielded_row]),
      );
      expect(replayed).toEqual(want);
    },
    T,
  );
});

describe("in one request, after the transfer", () => {
  it(
    "a later op undoing the revoke of the row that yielded the key: external_key_transferred, nothing written",
    async () => {
      const S = await synced();
      const M = await byHand();
      const rv = await ops([revoke(S.row, S.ver)]);
      const before = await tail();
      expect(
        await refused({
          sv: 1,
          ops: [addKey(M.row, M.ver), { table: "meals", row: S.row, revert: { undo: rv.seq } }],
        }),
      ).toMatchObject({
        code: "invalid_argument",
        reason: "external_key_transferred",
        param: "ops/1",
        holder: M.row,
      });
      expect(await tail()).toBe(before);
      expect(await entries()).toEqual([[K, S.row, null]]);
    },
    T,
  );
});

describe("an undo of the write that added the key", () => {
  it(
    "only the key: nothing to undo; the key stays on the row given it",
    async () => {
      const S = await synced();
      const M = await byHand();
      await ops([revoke(S.row, S.ver)]);
      const t = await ops([addKey(M.row, M.ver)]);
      expect(
        await refused({ sv: 1, ops: [{ table: "meals", row: M.row, revert: { undo: t.seq } }] }),
      ).toMatchObject({ code: "invalid_argument", reason: "undo_target" });
      expect(await entries()).toEqual([[K, M.row, S.row]]);
    },
    T,
  );

  it(
    "the key and a field: the field goes back, the key stays",
    async () => {
      const S = await synced();
      const M = await byHand({ energy: 600 });
      await ops([revoke(S.row, S.ver)]);
      const t = await ops([addKey(M.row, M.ver, { rating: 5 })]);
      const u = await ops([{ table: "meals", row: M.row, revert: { undo: t.seq } }]);
      expect(Object.keys(u.ops[0].fields)).toEqual(["rating"]);
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );
});

describe("the sync baseline after a transfer (09-references-conflict-sync «Conflict criteria»)", () => {
  it(
    "a field the revoked row had no sync on: no baseline value, compared with the value at the key's write",
    async () => {
      const S = await synced({ energy: 650 });
      const M = await byHand({ energy: 600, note: "salad" });
      await ops([revoke(S.row, S.ver), addKey(M.row, M.ver)]);
      // note: r_S had none; the value at #45 is "salad".
      const same = await ops([byKey({ note: "salad" })]);
      expect(same.ops[0]).toMatchObject({ outcome: "unchanged", target: { row: M.row } });
      const other = await ops([byKey({ note: "chicken" })]);
      expect(other.ops[0]).toMatchObject({ outcome: "updated", target: { row: M.row } });
    },
    T,
  );

  it(
    "once the row has a sync of its own on a field, only its own counts",
    async () => {
      const S = await synced({ energy: 650 });
      const M = await byHand({ energy: 600 });
      await ops([revoke(S.row, S.ver), addKey(M.row, M.ver)]);
      await ops([byKey({ energy: 700 })]);
      // The baseline is 700 now, not r_S's 650: 650 is a change.
      const back = await ops([byKey({ energy: 650 })]);
      expect(back.ops[0]).toMatchObject({ outcome: "updated", target: { row: M.row } });
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );

  it(
    "the row given the key changed by hand after the key: the sync of a changed source is a candidate",
    async () => {
      const S = await synced({ energy: 650 });
      const M = await byHand({ energy: 600 });
      const t = await ops([revoke(S.row, S.ver), addKey(M.row, M.ver)]);
      await ops([
        { intent: "update", table: "meals", row: M.row, ver: t.ops[1].ver, set: { energy: 610 } },
      ]);
      // The baseline position is #45; energy was changed since: a conflict.
      const c = await ops([byKey({ energy: 700 })]);
      expect(c.status).toBe("pending");
      expect(c.ops[0].target).toMatchObject({ row: M.row });
    },
    T,
  );
});

describe("the latest sync of the row that yielded its key", () => {
  it(
    "synced 650 then 700, revoked and its key transferred: 700 is unchanged, 650 updated, as the reference says",
    async () => {
      const TIMELESS: TableSchema = {
        kind: "timeless",
        required: [],
        // The reference names fields by ID; the names stand for them here.
        groups: [["energy", "note"]] as never,
      };
      const f = (value: string, source: string) => ({ value, sources: [source] });
      const S = await synced({ energy: 650 });
      const s2 = await ops([byKey({ energy: 700 })]);
      expect(s2.ops[0]).toMatchObject({ outcome: "updated", target: { row: S.row } });
      const M = await byHand({ energy: 600 });
      await ops([revoke(S.row, s2.ops[0].ver), addKey(M.row, M.ver)]);
      // The reference: r_S's own log gives its latest sync, r_M's carries it on the key's op.
      const fromS = evaluateLog(TIMELESS, [
        {
          kind: "write",
          op: 1,
          event: 2,
          byKey: true,
          fields: { energy: f("650", "a1") },
        } as never,
        {
          kind: "write",
          op: 3,
          event: 4,
          byKey: true,
          fields: { energy: f("700", "a3") },
        } as never,
      ]).syncValues(["energy"] as never);
      expect(fromS).toEqual({ energy: "700" });
      const log: LogEntry[] = [
        { kind: "write", op: 10, event: 11, fields: { energy: f("600", "u10") } } as never,
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          keyAdded: true,
          keyFrom: { baseline: fromS },
          fields: {},
        } as never,
      ];
      const live: string[] = [];
      const reference: (string | undefined)[] = [];
      let op = 20;
      for (const v of [700, 650]) {
        op += 10;
        const r = await ops([byKey({ energy: v })]);
        log.push({
          kind: "write",
          op,
          event: op + 1,
          byKey: true,
          fields: { energy: f(String(v), `a${op}`) },
        } as never);
        live.push(r.ops[0].outcome);
        reference.push(evaluateLog(TIMELESS, log).steps.at(-1)?.outcome);
      }
      expect(live).toEqual(reference);
      expect(live).toEqual(["unchanged", "updated"]);
    },
    T,
  );
});

describe("a receipt replayed after the transfer (04-contract «Idempotency»)", () => {
  it(
    "the revoked row's earlier receipt still names the key it held then; the row given it, its own",
    async () => {
      const created = { sv: 1, idempotency_key: "sync-1", ops: [byKey({ energy: 650 })] };
      const c = await w(created);
      const S = { row: c.ops[0].target.row as string, ver: c.ops[0].ver as string };
      expect(c.ops[0].target.external_key).toEqual(KEY);
      const touched = {
        sv: 1,
        idempotency_key: "touch",
        ops: [{ intent: "update", table: "meals", row: S.row, ver: S.ver, set: { rating: 2 } }],
      };
      const x = await w(touched);
      expect(x.ops[0].target.external_key).toEqual(KEY);
      const handParams = {
        sv: 1,
        idempotency_key: "hand",
        ops: [{ intent: "insert", table: "meals", set: { energy: 600 } }],
      };
      const h = await w(handParams);
      const M = { row: h.ops[0].target.row as string, ver: h.ops[0].ver as string };
      const tParams = {
        sv: 1,
        idempotency_key: "transfer",
        ops: [revoke(S.row, x.ops[0].ver), addKey(M.row, M.ver)],
      };
      const t = await w(tParams);
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      // Replayed: the same receipts.
      for (const [params, first] of [
        [created, c],
        [touched, x],
        [handParams, h],
        [tParams, t],
      ] as const) {
        const again = await w(params);
        expect(again.replayed).toBe(true);
        expect(again.ops).toEqual(first.ops);
      }
      // A receipt gives the key as the row held it by its operation: r_S's earlier writes name it,
      // r_M's insert does not; in the transfer, r_M holds it and r_S no longer does.
      expect([c, x].map((r) => r.ops[0].target.external_key)).toEqual([KEY, KEY]);
      expect(h.ops[0].target.external_key).toBeUndefined();
      expect(t.ops.map((o: Any) => o.target.external_key)).toEqual([undefined, KEY]);
    },
    T,
  );
});

describe("against the reference evaluator (04-write-and-read «How the holder is decided»)", () => {
  // The row given the key, step by step: the reference models it alone, the revoked row's latest
  // sync values carried on the op that added the key (`keyFrom`). Each sync's outcome is the
  // reference's.
  it(
    "the syncs after a transfer come to what the reference says",
    async () => {
      const TIMELESS: TableSchema = {
        kind: "timeless",
        required: [],
        // The reference names fields by ID; the names stand for them here.
        groups: [["energy", "note"]] as never,
      };
      const f = (value: string, source: string) => ({ value, sources: [source] });
      const S = await synced({ energy: 650 });
      const M = await byHand({ energy: 600, note: "salad" });
      await ops([revoke(S.row, S.ver)]);
      const t = await ops([addKey(M.row, M.ver)]);
      // The revoked row's baseline values, as the reference works them out from its own log.
      const fromS = evaluateLog(TIMELESS, [
        {
          kind: "write",
          op: 1,
          event: 2,
          byKey: true,
          fields: { energy: f("650", "a1") },
        } as never,
      ]).syncValues(["energy", "note"] as never);
      const log: LogEntry[] = [
        {
          kind: "write",
          op: 10,
          event: 11,
          fields: { energy: f("600", "u10"), note: f("salad", "u10") },
        } as never,
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          keyAdded: true,
          keyFrom: { baseline: fromS },
          fields: {},
        } as never,
      ];
      let ver = t.ops[0].ver as string;
      let op = 20;
      const steps: [string, Record<string, unknown>][] = [
        ["sync", { energy: 650 }],
        ["sync", { note: "salad" }],
        ["sync", { energy: 700 }],
        ["local", { energy: 710 }],
        ["sync", { energy: 650 }],
        ["sync", { note: "chicken" }],
      ];
      const outcomes: { live: string; reference: string | undefined }[] = [];
      for (const [kind, set] of steps) {
        op += 10;
        const fields = Object.fromEntries(
          Object.entries(set).map(([k, v]) => [k, f(String(v), `a${op}`)]),
        );
        if (kind === "sync") {
          const r = await ops([byKey(set)]);
          log.push({ kind: "write", op, event: op + 1, byKey: true, fields } as never);
          const ref = evaluateLog(TIMELESS, log).steps.at(-1);
          outcomes.push({ live: r.ops[0].outcome, reference: ref?.outcome });
          if (r.ops[0].ver !== undefined) ver = r.ops[0].ver;
        } else {
          const r = await ops([{ intent: "update", table: "meals", row: M.row, ver, set }]);
          log.push({ kind: "write", op, event: op + 1, seen: op - 10, fields } as never);
          ver = r.ops[0].ver;
        }
      }
      expect(outcomes.map((x) => x.live)).toEqual(outcomes.map((x) => x.reference));
      expect(outcomes.map((x) => x.live)).toEqual([
        "unchanged",
        "unchanged",
        "updated",
        "pending",
        // note is in energy's conflict group, changed by hand since its baseline position.
        "pending",
      ]);
    },
    T,
  );
});

describe("across a schema switch (09-event-format «schema.switched»)", () => {
  it(
    "a switch rebuilding the table keeps the row given the key and the row that yielded it",
    async () => {
      const S = await synced({ energy: 650 });
      const M = await byHand({ energy: 600 });
      const tr = await ops([revoke(S.row, S.ver), addKey(M.row, M.ver)]);
      const doc = (await catalog(s.store, ctx(), { level: "schema", slot: "food" })) as Any;
      const meals = doc.document.tables.find((t: Any) => t.name === "meals");
      meals.fields = meals.fields.filter((f: Any) => f.name !== "rating");
      meals.drop_fields = ["rating"];
      const d = (await schemaDraft(s.store, ctx(), {
        document: { ...doc.document, base_version: 1 },
      })) as Any;
      if (d.outcome === "pending") {
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        });
      }
      const physical = await s.store.read(
        async (tx) =>
          (
            await tx.query<{ n: string }>(
              "SELECT tablename AS n FROM pg_tables WHERE tablename LIKE 't\\_%\\_v2'",
            )
          ).rows.length,
      );
      expect(physical).toBeGreaterThan(0);
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      // Still M's: a sync hits it, judged on the baseline r_S gave.
      const same = await w({ sv: 2, ops: [byKey({ energy: 650 })] });
      expect(same.ops[0]).toMatchObject({ outcome: "unchanged", target: { row: M.row } });
      expect(
        await refused({
          sv: 2,
          ops: [{ table: "meals", row: S.row, revert: { undo: tr.seq } }],
        }),
      ).toMatchObject({ reason: "external_key_transferred", holder: M.row });
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );

  it(
    "a switch rebuilding the table first, then the transfer: the row created with the key still yields it",
    async () => {
      const S = await synced({ energy: 650 });
      const M = await byHand({ energy: 600 });
      await ops([revoke(S.row, S.ver)]);
      const doc = (await catalog(s.store, ctx(), { level: "schema", slot: "food" })) as Any;
      const meals = doc.document.tables.find((t: Any) => t.name === "meals");
      meals.fields = meals.fields.filter((f: Any) => f.name !== "rating");
      meals.drop_fields = ["rating"];
      const d = (await schemaDraft(s.store, ctx(), {
        document: { ...doc.document, base_version: 1 },
      })) as Any;
      if (d.outcome === "pending") {
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        });
      }
      const ver = (
        await w({
          sv: 2,
          ops: [{ intent: "update", table: "meals", row: M.row, ver: M.ver, set: { note: "x" } }],
        })
      ).ops[0].ver;
      const t = await w({ sv: 2, ops: [addKey(M.row, ver)] });
      expect(await headTarget(t.seq, 0)).toMatchObject({ key_from: S.row });
      expect(await entries()).toEqual([[K, M.row, S.row]]);
      expect(await replayedFromEmpty()).toEqual([]);
    },
    T,
  );
});
