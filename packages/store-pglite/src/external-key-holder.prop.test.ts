// At most one row per key (02-architecture §11 «The test matrix», "同一键至多一行"; 03-data-model/
// 04-write-and-read «How the holder is decided»), through the write path: random sequences of writes by external
// key, rows written by hand, keys added to them (transfers among them), revokes, a revoke and a key
// added in one request, undoing a revoke, reverting with `include_later`, writes on a stale version
// (candidates on existence), decisions on the items, and a switch rebuilding the table. After every
// step, accepted or refused:
// - the key index has one entry a key; its holder has that key in its key fields; the row it was
//   transferred from (`yielded_row`) has it too and is revoked;
// - of the rows not revoked, at most one has a key's values in its key fields, and it is the holder;
// - every row with a key in its key fields is that key's holder or the row that yielded it;
// - a refused step appended nothing.
// Each sample's log, replayed from an empty storage, gives the same tables (`log.reconcile`).
//
// The shapes that must be reached are built deterministically: each fixed sample names the shapes
// it reaches and is checked to reach them. Over the random samples, a minimum number of transfers
// only guards against the generator degrading as a whole (see MIN_TRANSFERS).

import {
  catalog,
  createOpsContext,
  createTenant,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 500_000, markInterruptAsFailure: true });

const RUNS = propRuns(10);
/** The random samples' seed: PROP_SEED, or one of this run's own, said when the guard fails. */
const SEED =
  process.env["PROP_SEED"] === undefined
    ? Math.floor(Math.random() * 2 ** 31)
    : Number(process.env["PROP_SEED"]);

/**
 * Transfers the random samples must reach in a run, at least: a guard against the generator
 * degrading as a whole, set for a false failure below 1e-4 at the default 10 samples. Measured with
 * seeds 1 to 100 at 10 samples (`JUDGE_STATS`): 658 of the 1,000 samples reached a transfer, a run
 * at least 3 of its 10 and 4 transfers. Taking a sample to reach one with p = 0.658, a run reaches
 * none with probability 0.342^10 ≈ 2.2e-5. Two or more would fail a run with probability ≈ 3.2e-4
 * (no sample with a transfer, or one with exactly one: 230 of the 325 samples with any, in 500
 * samples at one seed), above the bound, so the guard asks for one. A share of samples, as it was,
 * failed a run with one sample of ten reaching a transfer, about 4.4e-4 a run by the same measure.
 */
const MIN_TRANSFERS = 1;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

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
  external_key: ["origin", "external_id"],
};
const DOCUMENT = { slot: "food", base_version: null, timezone: "Asia/Shanghai", tables: [MEALS] };
const KEYS = ["m-0", "m-1"];
const keyOf = (k: number) => ({ origin: "band", external_id: KEYS[k % KEYS.length] as string });

type Step =
  /** A write by key: creates the row, or hits the key's holder. */
  | { t: "sync"; k: number; v: number }
  /** A row written by hand, without a key. */
  | { t: "hand"; v: number }
  /** Row `n` given key `k` (a transfer when a revoked row created with it holds it). */
  | { t: "addKey"; n: number; k: number }
  | { t: "revoke"; n: number }
  /** One request: revoke the row holding key `k`, then give it to row `n`. */
  | { t: "revokeAndAdd"; k: number; n: number }
  /** Undo row `n`'s latest revoke. */
  | { t: "undoRevoke"; n: number }
  /** Undo row `n`'s first change with `include_later` (it takes a later revoke back: awaiting). */
  | { t: "includeLater"; n: number }
  /** A change of row `n` on its current version. */
  | { t: "touch"; n: number; v: number }
  /** A change of row `n` on the version it was created with: a candidate where it changed since. */
  | { t: "stale"; n: number; v: number }
  /** A decision on open item `n`. */
  | { t: "decide"; n: number; d: "take_candidate" | "keep_effective" | "confirm" | "reject" }
  /** A switch rebuilding the table (dropping `note`), once. */
  | { t: "switch" };

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ t: fc.constant("sync" as const), k: fc.nat(1), v: fc.nat(3) }),
  },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("hand" as const), v: fc.nat(3) }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant("addKey" as const), n: fc.nat(5), k: fc.nat(1) }),
  },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("revoke" as const), n: fc.nat(5) }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant("revokeAndAdd" as const), k: fc.nat(1), n: fc.nat(5) }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("undoRevoke" as const), n: fc.nat(5) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("includeLater" as const), n: fc.nat(5) }) },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant("touch" as const), n: fc.nat(5), v: fc.nat(3) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant("stale" as const), n: fc.nat(5), v: fc.nat(3) }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant("decide" as const),
      n: fc.nat(3),
      d: fc.constantFrom("take_candidate", "keep_effective", "confirm", "reject") as fc.Arbitrary<
        "take_candidate" | "keep_effective" | "confirm" | "reject"
      >,
    }),
  },
  { weight: 1, arbitrary: fc.constant({ t: "switch" as const }) },
);

let s: ReusableStore;
let scratch: ReusableStore;

/** The table's IDs, as the slot's first version gives them. */
interface Ids {
  readonly table: string;
  readonly origin: string;
  readonly external_id: string;
}

interface Row {
  id: string;
  ver: string;
  first: string;
  /** Operations that revoked it, in order. */
  revokes: number[];
  /** Operations that changed one of its fields (not its creation), in order. */
  changes: number[];
  /** A receipt gave it a key. */
  keyed: boolean;
}

/**
 * Runs one sample on an empty store, checking the invariants after each step. `seen` counts the
 * shapes reached.
 */
async function runSample(steps: readonly Step[], seen: Record<string, number>): Promise<void> {
  await s.reset();
  await scratch.reset();
  let minute = 0;
  const ctx = () =>
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" } as never,
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: `2026-11-05T${String(Math.floor(++minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
      confirmation: null,
    });
  const count = (k: string) => {
    seen[k] = (seen[k] ?? 0) + 1;
  };
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), { document: structuredClone(DOCUMENT) });
  const doc = (await catalog(s.store, ctx(), { level: "schema", slot: "food" })) as Any;
  const meals = doc.document.tables.find((t: Any) => t.name === "meals");
  const fieldId = (name: string) => meals.fields.find((f: Any) => f.name === name).id as string;
  const ids: Ids = {
    table: meals.id,
    origin: fieldId("origin"),
    external_id: fieldId("external_id"),
  };
  let sv = 1;
  let physical = `t_${ids.table}_v1`;
  const rows: Row[] = [];
  const items: { id: string; ver: string }[] = [];
  const at = <T>(xs: readonly T[], n: number): T | undefined =>
    xs.length === 0 ? undefined : xs[n % xs.length];
  const tail = async () => (await s.store.read(readTail))?.seq ?? 0;
  const entries = () =>
    s.store.read(
      async (tx) =>
        (
          await tx.query<{
            key_values: string;
            holder_row: string;
            yielded_row: string | null;
            state: string;
          }>(
            "SELECT key_values, holder_row, yielded_row, state FROM external_keys WHERE table_id = $1",
            [ids.table],
          )
        ).rows,
    );
  const holderOf = async (k: number) => {
    const values = JSON.stringify([keyOf(k).origin, keyOf(k).external_id]);
    return (await entries()).find((e) => e.key_values === values);
  };
  const rowById = (id: string) => rows.find((r) => r.id === id);
  /** Takes in a receipt's ops: rows' versions, new rows, open items. */
  const takeIn = (receipt: Any) => {
    for (const o of receipt.ops ?? []) {
      const id = o?.target?.row as string | undefined;
      if (id === undefined || o.ver === undefined) continue;
      const keyed = o.target.external_key !== undefined;
      const known = rowById(id);
      if (known) {
        known.ver = o.ver;
        known.keyed ||= keyed;
      } else rows.push({ id, ver: o.ver, first: o.ver, revokes: [], changes: [], keyed });
    }
    for (const p of receipt.pending ?? []) {
      if (p.item_ver === undefined) continue;
      const known = items.find((x) => x.id === p.id);
      if (known) known.ver = p.item_ver;
      else items.push({ id: p.id, ver: p.item_ver });
    }
  };

  /** The invariants of «How the holder is decided», read from storage. */
  const check = async (where: string) => {
    const es = await entries();
    const stored = await s.store.read(
      async (tx) =>
        (
          await tx.query<{
            row_id: string;
            revoked: boolean | null;
            o: string | null;
            x: string | null;
          }>(
            `SELECT row_id, revoked, "f_${ids.origin}" AS o, "f_${ids.external_id}" AS x FROM "${physical}"`,
          )
        ).rows,
    );
    const keyed = stored.filter((r) => r.o !== null && r.x !== null);
    const valuesOf = (r: (typeof stored)[number]) => JSON.stringify([r.o, r.x]);
    const keys = new Set(es.map((e) => e.key_values));
    expect({ where, entries: es.length }).toEqual({ where, entries: keys.size });
    for (const e of es) {
      const holder = stored.find((r) => r.row_id === e.holder_row);
      expect({ where, key: e.key_values, holderKey: holder && valuesOf(holder) }).toEqual({
        where,
        key: e.key_values,
        holderKey: e.key_values,
      });
      expect({ where, state: e.state }).toEqual({ where, state: "present" });
      if (e.yielded_row !== null) {
        const y = stored.find((r) => r.row_id === e.yielded_row);
        expect({ where, yielded: y && valuesOf(y), revoked: y?.revoked === true }).toEqual({
          where,
          yielded: e.key_values,
          revoked: true,
        });
      }
    }
    for (const r of keyed) {
      const e = es.find((x) => x.key_values === valuesOf(r));
      // Every row with a key is its holder, or the row that yielded it.
      expect({
        where,
        row: r.row_id,
        in: e?.holder_row === r.row_id || e?.yielded_row === r.row_id,
      }).toEqual({
        where,
        row: r.row_id,
        in: true,
      });
      // Of the rows not revoked, only the holder has a key's values.
      if (r.revoked !== true)
        expect({ where, row: r.row_id, holder: e?.holder_row }).toEqual({
          where,
          row: r.row_id,
          holder: r.row_id,
        });
    }
  };

  /** Sends a request; a refusal must leave nothing. The receipt, or the refusal's code and reason. */
  const send = async (
    run: () => Promise<Any>,
  ): Promise<{ ok: Any } | { refused: string; reason?: string; holder?: string }> => {
    const before = await tail();
    try {
      return { ok: await run() };
    } catch (e) {
      const x = e as { code?: string; detail?: Record<string, unknown> };
      if (x.code === undefined) throw e;
      expect({ refused: x.code, tail: await tail() }).toEqual({ refused: x.code, tail: before });
      return {
        refused: x.code,
        ...(typeof x.detail?.["reason"] === "string" ? { reason: x.detail["reason"] } : {}),
        ...(typeof x.detail?.["holder"] === "string" ? { holder: x.detail["holder"] } : {}),
      };
    }
  };
  const w = (ops: unknown[]) => send(() => write(s.store, ctx(), { sv, ops }) as Promise<Any>);
  const addKeyOp = (r: Row, k: number) => ({
    intent: "update",
    table: "meals",
    row: r.id,
    ver: r.ver,
    external_key: keyOf(k),
  });
  /** After a step that may give a key: was it a transfer (an entry that had no yielded row has one). */
  const transferred = async (before: Awaited<ReturnType<typeof entries>>) => {
    const after = await entries();
    return after.some(
      (e) =>
        e.yielded_row !== null &&
        !before.some((b) => b.key_values === e.key_values && b.yielded_row !== null),
    );
  };
  const refusalOf = (r: { refused: string; reason?: string }) =>
    r.reason !== undefined ? `${r.refused}:${r.reason}` : r.refused;

  for (const [i, st] of steps.entries()) {
    const where = `step ${i} ${JSON.stringify(st)}`;
    if (st.t === "sync") {
      const y = (await holderOf(st.k))?.yielded_row ?? null;
      const r = await w([
        {
          intent: "update",
          table: "meals",
          external_key: keyOf(st.k),
          set: { energy: 600 + 50 * st.v },
        },
      ]);
      if ("ok" in r) {
        takeIn(r.ok);
        count(`sync_${r.ok.ops[0]?.outcome}`);
        if (y !== null && r.ok.ops[0]?.outcome !== "skipped") count("sync_after_transfer");
      } else count(`sync_${refusalOf(r)}`);
    } else if (st.t === "hand") {
      const r = await w([{ intent: "insert", table: "meals", set: { energy: 600 + 50 * st.v } }]);
      if ("ok" in r) takeIn(r.ok);
    } else if (st.t === "addKey" || st.t === "revokeAndAdd") {
      // Mostly a row without a key; now and then any row (a key field changed, refused).
      const target =
        st.n === 5
          ? at(rows, st.k)
          : at(
              rows.filter((r) => !r.keyed),
              st.n,
            );
      if (target === undefined) continue;
      const before = await entries();
      let ops: unknown[] = [addKeyOp(target, st.k)];
      let revoked: Row | undefined;
      if (st.t === "revokeAndAdd") {
        const h = await holderOf(st.k);
        revoked = h === undefined ? undefined : rowById(h.holder_row);
        if (revoked === undefined || revoked === target) continue;
        ops = [{ intent: "revoke", table: "meals", row: revoked.id, ver: revoked.ver }, ...ops];
      }
      const r = await w(ops);
      if ("ok" in r) {
        takeIn(r.ok);
        if (revoked !== undefined && r.ok.seq !== undefined) revoked.revokes.push(r.ok.seq);
        if (r.ok.seq !== undefined) target.changes.push(r.ok.seq);
        if (await transferred(before))
          count(st.t === "revokeAndAdd" ? "transfer_same_request" : "transfer");
      } else count(`${st.t}_${refusalOf(r)}`);
    } else if (st.t === "revoke") {
      const target = at(rows, st.n);
      if (target === undefined) continue;
      const r = await w([{ intent: "revoke", table: "meals", row: target.id, ver: target.ver }]);
      if ("ok" in r) {
        takeIn(r.ok);
        if (r.ok.status === "saved" && r.ok.seq !== undefined) target.revokes.push(r.ok.seq);
      }
    } else if (st.t === "undoRevoke") {
      const target = at(rows, st.n);
      const last = target?.revokes.at(-1);
      if (target === undefined || last === undefined) continue;
      const r = await w([{ table: "meals", row: target.id, revert: { undo: last } }]);
      if ("ok" in r) {
        takeIn(r.ok);
        if (r.ok.status === "saved") target.revokes.pop();
      } else count(`undoRevoke_${refusalOf(r)}`);
    } else if (st.t === "includeLater") {
      const target = at(rows, st.n);
      const first = target?.changes[0];
      if (target === undefined || first === undefined) continue;
      const r = await w([
        { table: "meals", row: target.id, revert: { undo: first, include_later: true } },
      ]);
      if ("ok" in r) {
        takeIn(r.ok);
        count(`includeLater_${r.ok.status}`);
      } else count(`includeLater_${refusalOf(r)}`);
    } else if (st.t === "touch" || st.t === "stale") {
      const target = at(rows, st.n);
      if (target === undefined) continue;
      const r = await w([
        {
          intent: "update",
          table: "meals",
          row: target.id,
          ver: st.t === "touch" ? target.ver : target.first,
          set: { rating: 1 + st.v },
        },
      ]);
      if ("ok" in r) {
        takeIn(r.ok);
        if (r.ok.seq !== undefined) target.changes.push(r.ok.seq);
        count(`${st.t}_${r.ok.status}`);
      }
    } else if (st.t === "decide") {
      const item = at(items, st.n);
      if (item === undefined) continue;
      const r = await send(
        () =>
          resolve(s.store, ctx(), {
            id: item.id,
            decision: st.d,
            item_ver: item.ver,
          }) as Promise<Any>,
      );
      if ("ok" in r) {
        items.splice(items.indexOf(item), 1);
        const written = r.ok.write;
        if (written !== undefined) takeIn(written);
        count(`decide_${st.d}`);
      } else count(`decide_${st.d}_${refusalOf(r)}`);
    } else if (st.t === "switch") {
      if (sv !== 1) continue;
      const current = (await catalog(s.store, ctx(), { level: "schema", slot: "food" })) as Any;
      const t = current.document.tables.find((x: Any) => x.name === "meals");
      t.fields = t.fields.filter((f: Any) => f.name !== "note");
      t.drop_fields = ["note"];
      const before = await tail();
      const d = (await schemaDraft(s.store, ctx(), {
        document: { ...current.document, base_version: 1 },
      })) as Any;
      if (d.outcome === "pending") {
        const r = await send(
          () =>
            resolve(s.store, ctx(), {
              id: d.item.id,
              decision: "confirm",
              item_ver: d.item.item_ver,
            }) as Promise<Any>,
        );
        if (!("ok" in r)) {
          count(`switch_${refusalOf(r)}`);
          continue;
        }
      }
      if ((await tail()) > before) {
        sv = 2;
        physical = `t_${ids.table}_v2`;
        count("switch");
        // A row's ver after the switch: the next write on it gives its own.
      }
    }
    await check(where);
  }
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  if ((await entries()).length > 0) count("replayed_with_keys");
}

const START: readonly Step[] = [
  { t: "sync", k: 0, v: 1 },
  { t: "sync", k: 1, v: 2 },
  { t: "hand", v: 0 },
  { t: "hand", v: 3 },
];

/** A fixed sample, and the shapes it must reach. */
interface Fixed {
  readonly name: string;
  readonly steps: readonly Step[];
  readonly reaches: readonly string[];
}
const FIXED: readonly Fixed[] = [
  {
    name: "a transfer in the same request as the revoke; a sync then hits the row given the key",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "hand", v: 0 },
      { t: "revokeAndAdd", k: 0, n: 1 },
      { t: "sync", k: 0, v: 2 },
    ],
    reaches: ["transfer_same_request", "sync_after_transfer", "replayed_with_keys"],
  },
  {
    name: "a transfer after the revoke, in a request of its own",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "hand", v: 0 },
      { t: "revoke", n: 0 },
      { t: "addKey", n: 1, k: 0 },
    ],
    reaches: ["transfer"],
  },
  {
    name: "a key given by hand, its row revoked: not transferable",
    steps: [
      { t: "hand", v: 0 },
      { t: "addKey", n: 0, k: 0 },
      { t: "hand", v: 1 },
      { t: "revoke", n: 0 },
      { t: "addKey", n: 1, k: 0 },
    ],
    reaches: ["addKey_invalid_argument:external_key_not_transferable"],
  },
  {
    name: "a transferred key not passed on",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "hand", v: 0 },
      { t: "hand", v: 2 },
      { t: "revokeAndAdd", k: 0, n: 1 },
      { t: "revokeAndAdd", k: 0, n: 2 },
    ],
    reaches: [
      "transfer_same_request",
      "revokeAndAdd_invalid_argument:external_key_not_transferable",
    ],
  },
  {
    name: "undoing the revoke of the row that yielded its key",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "hand", v: 0 },
      { t: "revokeAndAdd", k: 0, n: 1 },
      { t: "undoRevoke", n: 0 },
    ],
    reaches: ["undoRevoke_invalid_argument:external_key_transferred"],
  },
  {
    name: "include_later taking back the revoke of the row that yielded its key, then confirmed",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "touch", n: 0, v: 3 },
      { t: "revoke", n: 0 },
      { t: "hand", v: 0 },
      { t: "addKey", n: 1, k: 0 },
      { t: "includeLater", n: 0 },
      { t: "decide", n: 0, d: "confirm" },
    ],
    reaches: [
      "transfer",
      "includeLater_pending",
      "decide_confirm_invalid_argument:external_key_transferred",
    ],
  },
  {
    name: "an include_later revert awaiting from before the transfer, confirmed after it",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "touch", n: 0, v: 3 },
      { t: "revoke", n: 0 },
      { t: "includeLater", n: 0 },
      { t: "hand", v: 0 },
      { t: "addKey", n: 1, k: 0 },
      { t: "decide", n: 0, d: "confirm" },
      { t: "decide", n: 0, d: "reject" },
    ],
    reaches: [
      "includeLater_pending",
      "transfer",
      "decide_confirm_invalid_argument:external_key_transferred",
      "decide_reject",
    ],
  },
  {
    name: "taking a candidate that would restore the row that yielded its key",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "revoke", n: 0 },
      { t: "stale", n: 0, v: 2 },
      { t: "hand", v: 0 },
      { t: "addKey", n: 1, k: 0 },
      { t: "decide", n: 0, d: "take_candidate" },
      { t: "decide", n: 0, d: "keep_effective" },
    ],
    reaches: [
      "stale_pending",
      "transfer",
      "decide_take_candidate_invalid_argument:external_key_transferred",
      "decide_keep_effective",
    ],
  },
  {
    name: "a switch rebuilding the table between two transfers",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "sync", k: 1, v: 1 },
      { t: "hand", v: 0 },
      { t: "hand", v: 1 },
      { t: "revokeAndAdd", k: 0, n: 2 },
      { t: "switch" },
      { t: "revokeAndAdd", k: 1, n: 3 },
      { t: "sync", k: 0, v: 3 },
      { t: "undoRevoke", n: 1 },
    ],
    reaches: [
      "transfer_same_request",
      "switch",
      "sync_after_transfer",
      "undoRevoke_invalid_argument:external_key_transferred",
    ],
  },
  {
    name: "the row given the key revoked and restored: its own key, synced again",
    steps: [
      { t: "sync", k: 0, v: 1 },
      { t: "hand", v: 0 },
      { t: "revokeAndAdd", k: 0, n: 1 },
      { t: "revoke", n: 1 },
      { t: "sync", k: 0, v: 2 },
      { t: "undoRevoke", n: 1 },
      { t: "sync", k: 0, v: 3 },
    ],
    reaches: ["sync_skipped", "sync_after_transfer"],
  },
];

beforeAll(async () => {
  s = await openReusable("saveslot-key-holder-prop-");
  scratch = await openReusable("saveslot-key-holder-prop-scratch-");
}, 120_000);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, 120_000);

describe("at most one row per key (02-architecture «The test matrix»)", () => {
  it.each(FIXED.map((f) => [f.name, f] as const))("fixed: %s", async (_, f) => {
    const seen: Record<string, number> = {};
    await runSample(f.steps, seen);
    for (const k of f.reaches)
      expect({ k, reached: (seen[k] ?? 0) > 0 }).toEqual({ k, reached: true });
  });

  it("random sequences of syncs, keys added, revokes, undos, include_later and decisions", async () => {
    const seen: Record<string, number> = {};
    let samples = 0;
    let withTransfer = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 6, maxLength: 18 }), async (random) => {
        // A start every sample shares: a row synced by each key, two rows by hand.
        const steps: Step[] = [...START, ...random];
        const before = (seen["transfer"] ?? 0) + (seen["transfer_same_request"] ?? 0);
        await runSample(steps, seen);
        samples++;
        if ((seen["transfer"] ?? 0) + (seen["transfer_same_request"] ?? 0) > before) withTransfer++;
      }),
      { numRuns: RUNS, seed: SEED },
    );
    if (process.env["JUDGE_STATS"]) console.log(JSON.stringify({ ...seen, samples, withTransfer }));
    // Only a guard against the generator degrading as a whole; the shapes are the fixed samples'.
    const transfers = (seen["transfer"] ?? 0) + (seen["transfer_same_request"] ?? 0);
    expect(
      transfers,
      `transfers in ${samples} random samples, seed ${SEED} (PROP_SEED=${SEED} gives them again)`,
    ).toBeGreaterThanOrEqual(MIN_TRANSFERS);
  });
});
