// The write side after a deletion is carried out, over random histories (01-objects «版本标记 `ver`»,
// "After a deletion is executed: a `ver` inside the erased stretch"; 02-integrity-and-records
// «所见版本落在已执行的删除抹掉的段里»). One row (an entity on a state table) gets a short random
// history: changes from the current `ver` or from a stale one (candidates), same-value
// corroborations from another source, whole revokes and their undo, by two writers, each step on a
// statement of its own. One step's statement is deleted, and the deletion confirmed. Then for every
// `ver` the row ever had (every one a receipt returned for it, and every operation number in
// [o, c] of the stretch the execution erased), two probes:
//
// - a write with that `ver` (to each field in turn): the same answer without the deletion carried
//   out and with it, but for the two exceptions the spec names, recognized by their shape:
//   exception one (an operation in the stretch that opened no cell: `not_this_target` before, a
//   version after) and exception two (only writes that opened no cell after the version seen, in
//   the stretch: every field `applied` before, `applied` with `merged: true` after);
// - a premise on that `ver`, declared by a write to another row: never "changed" before and
//   "current" after; one in the stretch "changed" after is `deleted`, from c.
//
// Each probe is a write rolled back (its transaction ends in an error the probe throws itself), so
// every probe sees the same storage. The executed log is replayed into an empty store
// (`reconcileLog`): no mismatch, and the same answers there. Each run starts from an empty storage.
// A deletion this version refuses (`not_implemented`, `pending_deletion_target`) is counted and
// the sample skipped; most samples must reach a carried-out deletion. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 600_000;
const TENANT = `tn_${"7".repeat(26)}`;
const ACTORS = [`u_${"1".repeat(26)}`, `u_${"2".repeat(26)}`] as const;
const U = ACTORS[0];

type Kind = "timeless" | "event" | "state";
const TABLES = {
  timeless: {
    name: "lunches",
    kind: "base",
    description: "one row per lunch",
    time: { type: "none" },
    fields: [
      { name: "amount", type: "text", required: true, description: "what it cost" },
      { name: "place", type: "text", description: "where" },
    ],
  },
  event: {
    name: "dinners",
    kind: "base",
    description: "one row per dinner",
    time: { type: "event", field: "day" },
    fields: [
      { name: "day", type: "date", required: true, description: "the day" },
      { name: "amount", type: "text", description: "what it cost" },
      { name: "place", type: "text", description: "where" },
    ],
  },
  state: {
    name: "budgets",
    kind: "base",
    description: "a budget over time",
    time: { type: "state", granularity: "date" },
    fields: [
      { name: "amount", type: "text", required: true, description: "how much" },
      { name: "place", type: "text", description: "where it is spent" },
    ],
  },
} as const;
const FIELDS = ["amount", "place"] as const;
const FROM = "2026-11-01";

let s: ReusableStore;
let scratch: ReusableStore;
/** The store the helpers below read and write: `s`, or `scratch` once a log is replayed into it. */
let cur: TenantStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const START = Date.parse("2026-11-10T08:00:00.000Z");
const now = () => new Date(START + ++minute * 60_000).toISOString();
const ctx = (actor: string = U) =>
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
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const wr = (params: unknown, actor: string = U): Promise<Any> => write(cur, ctx(actor), params);
const rows = async (q: string, params: unknown[] = []) =>
  (await cur.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<string, unknown>[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
let handles = 0;
const deleteSaid = async (text: string): Promise<Any> => {
  const { binding } = (await previewDeletion(cur, { sources: [await sourceId(text)] })) as Any;
  if (binding === undefined) throw Object.assign(new Error("no binding"), { code: "no_binding" });
  return confirmDeletion(cur, anchor, ctx(), { binding, handle: `dc_${++handles}` });
};
const execute = (id: string) =>
  executeDeletion(cur, anchor, { tenant: TENANT as never, id, now: now() });

/** An empty storage with the slot. */
async function fresh() {
  await s.reset();
  cur = s.store;
  minute = 0;
  handles = 0;
  rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-after-erasure-prop-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(cur, ctx());
  await schemaDraft(cur, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [TABLES.timeless, TABLES.event, TABLES.state],
    },
  });
}

const ROLLBACK = Symbol("rollback");
/** `p`'s answer, every write it makes rolled back: the storage as it was. */
async function dry<R>(p: () => Promise<R>): Promise<R> {
  const store = cur as Any;
  const real = store.write;
  store.write = <V>(fn: (tx: unknown) => Promise<V>) => {
    let got: { v: V } | undefined;
    return real
      .call(store, async (tx: unknown) => {
        got = { v: await fn(tx) };
        throw ROLLBACK;
      })
      .catch((e: unknown) => {
        if (e === ROLLBACK && got !== undefined) return got.v;
        throw e;
      });
  };
  try {
    return await p();
  } finally {
    store.write = real;
  }
}

/** What a write answered, for comparing: its fields' results (with `merged`), or its error. */
async function answer(p: () => Promise<Any>): Promise<Any> {
  try {
    const r = await p();
    return {
      ops: (r.ops as Any[]).map((o) => ({
        fields: Object.fromEntries(
          Object.entries(o.fields ?? {}).map(([k, v]) => [
            k,
            (Array.isArray(v) ? v : [v])
              .map((x: Any) => `${x.result}${x.merged === true ? "+merged" : ""}`)
              .join(","),
          ]),
        ),
      })),
    };
  } catch (e) {
    const x = e as Any;
    return x.code === undefined
      ? { thrown: String(e) }
      : { error: x.code, reason: x.detail?.reason };
  }
}

// ---- histories ----

type Step =
  | {
      readonly k: "update";
      readonly field: 0 | 1;
      readonly stale: number | null;
      readonly by: 0 | 1;
    }
  | { readonly k: "corroborate"; readonly field: 0 | 1; readonly by: 0 | 1 }
  | { readonly k: "revoke"; readonly by: 0 | 1 }
  | { readonly k: "undo"; readonly by: 0 | 1 };

const by = fc.constantFrom<0 | 1>(0, 1);
const field = fc.constantFrom<0 | 1>(0, 1);
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant("update" as const),
      field,
      stale: fc.constant(null),
      by,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ k: fc.constant("update" as const), field, stale: fc.nat(6), by }),
  },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("corroborate" as const), field, by }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("revoke" as const), by }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("undo" as const), by }) },
);
const sample = fc.record({
  kind: fc.constantFrom<Kind>("timeless", "event", "state"),
  steps: fc.array(step, { minLength: 2, maxLength: 6 }),
  deleted: fc.nat(),
});
type Sample = { readonly kind: Kind; readonly steps: readonly Step[]; readonly deleted: number };

/** A step as the history wrote it: its operation number, and whether it opened a cell. */
interface Done {
  readonly i: number;
  readonly text: string;
  readonly seq: number;
  readonly ver: string | undefined;
  /**
   * A `write.base` on the row that opened no cell (01-objects «版本标记 `ver`», exception one): its
   * receipt's `ver` is not its own operation (a candidate, a corroboration, an undo that changed
   * nothing).
   */
  readonly noCell: boolean;
}

interface Built {
  readonly table: string;
  readonly key: "row" | "entity";
  readonly id: string;
  readonly other: { id: string; ver: string };
  readonly done: readonly Done[];
  readonly failed: number;
}

const target = (key: "row" | "entity", id: string) => ({ [key]: id });

/** Writes the history; the deleted step is chosen by the caller among `done`. */
async function history(kind: Kind, steps: readonly Step[]): Promise<Built> {
  const table = TABLES[kind].name;
  const key = kind === "state" ? "entity" : "row";
  const valid = kind === "state" ? { valid_from: FROM } : {};
  const first = (amount: string, place: string | undefined) =>
    kind === "event"
      ? { day: "2026-11-01", amount, ...(place !== undefined ? { place } : {}) }
      : { amount, ...(place !== undefined ? { place } : {}) };
  // Another row first, to declare premises from; its own statement, never deleted.
  const o = await wr({
    sv: 1,
    evidence: [{ kind: "user_message", text: "another one, 9" }],
    ops: [{ intent: "insert", table, ...valid, set: first("9", undefined) }],
  });
  const other = { id: o.ops[0].target[key] as string, ver: o.ops[0].ver as string };
  const done: Done[] = [];
  const value: Record<string, string> = { amount: "12", place: "home" };
  const r0 = await wr({
    sv: 1,
    evidence: [{ kind: "user_message", text: "step 0: the first, 12 at home" }],
    ops: [{ intent: "insert", table, ...valid, set: first("12", "home") }],
  });
  const id = r0.ops[0].target[key] as string;
  done.push({
    i: 0,
    text: "step 0: the first, 12 at home",
    seq: r0.seq,
    ver: r0.ops[0].ver,
    noCell: false,
  });
  let failed = 0;
  let lastRevoke: number | undefined;
  for (const [j, st] of steps.entries()) {
    const i = j + 1;
    const latest = done[done.length - 1]?.ver;
    const vers = done.map((d) => d.ver).filter((v): v is string => v !== undefined);
    let text: string;
    let params: unknown;
    if (st.k === "update") {
      const f = FIELDS[st.field];
      const ver = st.stale === null ? latest : vers[st.stale % vers.length];
      const v = `v${i}`;
      text = `step ${i}: the ${f} is ${v}`;
      params = {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ intent: "update", table, ...target(key, id), ver, ...valid, set: { [f]: v } }],
      };
    } else if (st.k === "corroborate") {
      const f = FIELDS[st.field];
      text = `step ${i}: the ${f} is indeed ${value[f]}`;
      params = {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [
          {
            intent: "update",
            table,
            ...target(key, id),
            ver: latest,
            ...valid,
            set: { [f]: value[f] },
            evidence_by_field: { [f]: [0] },
          },
        ],
      };
    } else if (st.k === "revoke") {
      text = `step ${i}: there was none`;
      params = {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ intent: "revoke", table, ...target(key, id), ver: latest }],
      };
    } else {
      text = `step ${i}: there was one after all`;
      params = {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ table, ...target(key, id), ver: latest, revert: { undo: lastRevoke ?? 1 } }],
      };
    }
    try {
      const r = await wr(params, ACTORS[st.by]);
      if (r.seq === undefined) {
        failed++;
        continue;
      }
      const results = Object.values(r.ops[0].fields ?? {}).flatMap((v: Any) =>
        (Array.isArray(v) ? v : [v]).map((x: Any) => x.result as string),
      );
      const applied = results.includes("applied");
      if (st.k === "update" && applied) value[FIELDS[st.field]] = `v${i}`;
      if (st.k === "revoke") lastRevoke = r.seq;
      done.push({
        i,
        text,
        seq: r.seq,
        ver: r.ops[0].ver,
        noCell: r.ops[0].ver !== `v${r.seq}.0`,
      });
    } catch {
      failed++;
    }
  }
  return { table, key, id, other, done, failed };
}

// ---- probes ----

/** A write with `ver`, setting `f`. */
const writeWith = (b: Built, ver: string, f: string) =>
  answer(() =>
    dry(() =>
      wr({
        sv: 1,
        evidence: [{ kind: "user_message", text: "a probe" }],
        ops: [
          {
            intent: "update",
            table: b.table,
            ...target(b.key, b.id),
            ver,
            ...(b.key === "entity" ? { valid_from: FROM } : {}),
            set: { [f]: "probed" },
          },
        ],
      }),
    ),
  );

/** The premise on `ver`, declared by a write to the other row. */
const premiseOn = async (b: Built, ver: string): Promise<Any> => {
  try {
    const r = await dry(() =>
      wr({
        sv: 1,
        evidence: [{ kind: "user_message", text: "10, as the first still stands" }],
        ops: [
          {
            intent: "update",
            table: b.table,
            ...target(b.key, b.other.id),
            ver: b.other.ver,
            ...(b.key === "entity" ? { valid_from: FROM } : {}),
            set: { amount: "10" },
            premises: [{ table: b.table, ...target(b.key, b.id), ver }],
          },
        ],
      }),
    );
    const p = r.ops[0].premises?.[0];
    return { state: p?.state, since: p?.since, reason: p?.reason };
  } catch (e) {
    return (e as Any).code === undefined
      ? { thrown: String(e) }
      : { error: (e as Any).code, reason: (e as Any).detail?.reason };
  }
};

type Answers = Record<string, { write: Record<string, Any>; premise: Any }>;
const probeAll = async (b: Built, vers: readonly string[]): Promise<Answers> => {
  const out: Answers = {};
  for (const v of vers) {
    const w: Record<string, Any> = {};
    for (const f of FIELDS) w[f] = await writeWith(b, v, f);
    out[v] = { write: w, premise: await premiseOn(b, v) };
  }
  return out;
};

// ---- the property ----

const REFUSED = new Set(["not_implemented", "pending_deletion_target"]);
const seen = {
  samples: 0,
  carried: 0,
  refused: {} as Record<string, number>,
  tables: { timeless: 0, event: 0, state: 0 } as Record<Kind, number>,
  steps: { update: 0, stale: 0, corroborate: 0, revoke: 0, undo: 0, failed: 0 } as Record<
    string,
    number
  >,
  probed: 0,
  inStretch: 0,
  exceptionOne: 0,
  exceptionTwo: 0,
  cBecameVersion: 0,
  premiseCurrentToChanged: 0,
};
/**
 * Two kinds of disagreement are gathered with their samples and failed at the end of the run (each
 * counted by kind, the first ones whole), so that one run shows every history that reaches one: an
 * answer that is no answer (an error without a code, thrown from inside the kernel), a premise
 * "changed" before the execution and "current" after it, and a write answered before the execution
 * and refused `not_implemented` after it. Any other difference fails at once and is shrunk.
 */
const gathered: { why: string; sample: Any }[] = [];

const isErr = (a: Any, reason?: string) =>
  a?.error !== undefined && (reason === undefined || a.reason === reason);
const allFields = (a: Any, result: string) =>
  a?.ops?.length === 1 &&
  Object.values(a.ops[0].fields).length > 0 &&
  Object.values(a.ops[0].fields).every((x) =>
    String(x)
      .split(",")
      .every((y) => y === result),
  );

/** Fails with the whole sample and both answers in the message (an assertion's diff is cut). */
const differs = (what: unknown): never => {
  throw new Error(`answers differ: ${JSON.stringify(what)}`);
};

const RUNS = propRuns(30);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261206
      : undefined;

async function check({ kind, steps, deleted }: Sample) {
  seen.samples++;
  // With the deletion carried out first: its stretch tells which operation numbers to probe.
  await fresh();
  const a = await history(kind, steps);
  const pick = a.done[deleted % a.done.length] as Done;
  let deletion: Any;
  try {
    deletion = await deleteSaid(pick.text);
    await execute(deletion.deletion.id);
  } catch (e) {
    const code = (e as Any).code ?? "?";
    const reason = (e as Any).detail?.reason ?? "";
    if (REFUSED.has(code) || REFUSED.has(reason) || code === "no_binding") {
      const k = `${code}/${reason}`;
      seen.refused[k] = (seen.refused[k] ?? 0) + 1;
      return;
    }
    throw e;
  }
  seen.carried++;
  seen.tables[kind]++;
  for (const st of steps) {
    seen.steps[st.k === "update" && st.stale !== null ? "stale" : st.k] =
      (seen.steps[st.k === "update" && st.stale !== null ? "stale" : st.k] ?? 0) + 1;
  }
  seen.steps["failed"] = (seen.steps["failed"] ?? 0) + a.failed;
  const c = deletion.seq as number;
  const stretches = (
    await rows("SELECT row_id, rec_from::int AS o, rec_to::int AS c FROM erased_stretches")
  ).map((x) => ({ o: Number(x["o"]), c: Number(x["c"]) }));
  const vers = new Set<string>();
  for (const d of a.done) if (d.ver !== undefined) vers.add(d.ver);
  for (const st of stretches) for (let n = st.o; n <= st.c; n++) vers.add(`v${n}.0`);
  const list = [...vers].sort();
  const inStretch = (v: string) => {
    const n = Number(/^v(\d+)\./.exec(v)?.[1]);
    return stretches.some((st) => n >= st.o && n < st.c);
  };
  const after = await probeAll(a, list);
  // The executed log replayed into an empty store: no mismatch, and the same answers there.
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  cur = scratch.store;
  const replayed = await probeAll(a, list);
  cur = s.store;
  expect(replayed).toEqual(after);

  // Without the deletion carried out.
  await fresh();
  const b = await history(kind, steps);
  expect(b.done.map((d) => [d.seq, d.ver, d.noCell])).toEqual(
    a.done.map((d) => [d.seq, d.ver, d.noCell]),
  );
  const d2 = await deleteSaid(pick.text);
  expect(d2.seq).toBe(c);
  const before = await probeAll(b, list);

  const noCellAt = new Set(a.done.filter((d) => d.noCell).map((d) => d.seq));
  for (const v of list) {
    seen.probed++;
    const n = Number(/^v(\d+)\./.exec(v)?.[1]);
    const inside = inStretch(v);
    if (inside) seen.inStretch++;
    const ctxt = { kind, steps, deleted: pick.i, c, stretches, ver: v };
    for (const f of FIELDS) {
      const x = before[v]?.write[f];
      const y = after[v]?.write[f];
      if (x?.thrown !== undefined || y?.thrown !== undefined) {
        gathered.push({ why: `thrown ${f}`, sample: { ...ctxt, field: f, before: x, after: y } });
        continue;
      }
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      // Exception one: an operation in the stretch that opened no cell.
      if (
        inside &&
        noCellAt.has(n) &&
        isErr(x, "not_this_target") &&
        !isErr(y, "not_this_target")
      ) {
        seen.exceptionOne++;
        continue;
      }
      // c itself, when the deletion did not change the row: not its version before (a deletion
      // that is no change of the row), its version after (01-objects «版本标记 `ver`»: "The `ver` a
      // read returns ... a touched row's is at least c"). Not a `ver` the row had before.
      if (n === c && isErr(x, "not_this_target") && !isErr(y, "not_this_target")) {
        seen.cBecameVersion++;
        continue;
      }
      // Exception two: after the version seen, only writes in the stretch that opened no cell.
      const later = a.done.filter((d) => d.seq > n && d.seq < c);
      const twoShape =
        later.length > 0 &&
        later.every((d) => noCellAt.has(d.seq) && inStretch(`v${d.seq}.0`)) &&
        allFields(x, "applied") &&
        allFields(y, "applied+merged");
      if (twoShape) {
        seen.exceptionTwo++;
        continue;
      }
      // 01-objects «版本标记 `ver`»: "the execution adds no `not_implemented` to it".
      if (isErr(y, "not_implemented") && !isErr(x)) {
        gathered.push({
          why: "write gained not_implemented",
          sample: { ...ctxt, field: f, before: x, after: y },
        });
        continue;
      }
      differs({ ...ctxt, field: f, before: x, after: y });
    }
    const p = before[v]?.premise;
    const q = after[v]?.premise;
    if (p?.thrown !== undefined || q?.thrown !== undefined) {
      gathered.push({
        why: "thrown premise",
        sample: { ...ctxt, premise: { before: p, after: q } },
      });
    } else if (p?.state === "changed" && q?.state === "current") {
      // 02-integrity «所见版本落在已执行的删除抹掉的段里»: "none goes from "changed" to "current"".
      gathered.push({
        why: "premise changed to current",
        sample: { ...ctxt, premise: { before: p, after: q } },
      });
    } else if (JSON.stringify(p) !== JSON.stringify(q)) {
      const ok =
        (p?.state === "current" && q?.state === "changed") ||
        (p?.state === "changed" && q?.state === "changed") ||
        ((n === c || (inside && noCellAt.has(n))) &&
          isErr(p, "not_this_target") &&
          !isErr(q, "not_this_target"));
      if (p?.state === "current" && q?.state === "changed") seen.premiseCurrentToChanged++;
      if (!ok) differs({ ...ctxt, premise: { before: p, after: q } });
    }
    // Inside the stretch, a premise "changed" after the execution is `deleted`, from c.
    if (inside && q?.state === "changed") {
      if (q.since !== c || q.reason !== "deleted")
        differs({ ...ctxt, premise: q, want: "deleted, from c" });
    }
  }
}

beforeAll(async () => {
  s = await openReusable("saveslot-write-after-erasure-prop-");
  scratch = await openReusable("saveslot-write-after-erasure-prop-scratch-");
  cur = s.store;
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-after-erasure-prop-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

describe("a ver the row had: a write's and a premise's answer, without and with the deletion carried out", () => {
  it(
    "the same answer, but for exception one, exception two, c and a premise turning changed; replayed the same",
    async () => {
      await fc.assert(fc.asyncProperty(sample, check), {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      });
      const counts = JSON.stringify(seen);
      const kinds: Record<string, number> = {};
      for (const g of gathered) {
        const k = `${g.why}, ${g.sample.kind}: ${JSON.stringify(g.sample.premise?.after ?? g.sample.after)}`;
        kinds[k] = (kinds[k] ?? 0) + 1;
      }
      console.log(`write-after-erasure.prop: ${counts} gathered: ${JSON.stringify(kinds)}`);
      expect({ gathered: kinds, first: gathered.slice(0, 2) }).toEqual({ gathered: {}, first: [] });
      // Most samples reach a carried-out deletion.
      expect({ carried: seen.carried * 2 > seen.samples, counts }).toEqual({
        carried: true,
        counts,
      });
    },
    T,
  );
});

describe("a counterexample, as a fixed case", () => {
  it(
    "a premise on the ver before the stretch: an answer after the execution, not a thrown RangeError",
    async () => {
      // #10 a lunch, 12 at home; #13 the amount v1 (S), from #10. S deleted (c = 16, the amount 12
      // again): the stretch is [13, 16). A premise on #10's ver, which is outside it.
      const steps: Step[] = [{ k: "update", field: 0, stale: null, by: 0 }];
      const run = async (carry: boolean) => {
        await fresh();
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13]);
        const d = await deleteSaid((a.done[1] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[0]?.ver as string), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before).toEqual({ premise: { state: "current" }, c: 16 });
      // 02-integrity «所见版本落在已执行的删除抹掉的段里»: current before may stay current or become
      // changed; it is an answer either way.
      expect(["current", "changed"]).toContain(after.premise.state);
    },
    T,
  );

  it(
    "a premise on the row's revoke, the insert's statement deleted: current before the execution and after it",
    async () => {
      // #10 a lunch, 12 at home (S); #13 the amount v1; #16 the lunch revoked. S deleted (c = 19,
      // outcome sources_changed): the stretch is [10, 19). A premise on #16's ver, inside it.
      const steps: Step[] = [
        { k: "update", field: 0, stale: 0, by: 0 },
        { k: "revoke", by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh();
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[2]?.ver as string), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      // 02-integrity «前提的校验»: the version seen is the revoke itself, "nothing has changed
      // since"; 01-objects «版本标记 `ver`»: a deletion listing a row revoked before and after it
      // only as `sources_changed` is not a change of it, even though the values left differ.
      expect(before).toEqual({ premise: { state: "current" }, c: 19 });
      expect(after).toEqual(before);
    },
    T,
  );

  it(
    "a premise on the row's revoke, then the revoke undone and the row revoked again: current as without the deletion, changed from c after its execution",
    async () => {
      // #10 a lunch, 12 at home (S); #13 the amount v1; #16 the lunch revoked; #19 the revoke
      // undone; #22 revoked again. S deleted (c = 25, outcome sources_changed). A premise on #16's
      // ver: #19 and #22 are changes of the row, the deletion is not.
      const steps: Step[] = [
        { k: "update", field: 0, stale: 0, by: 0 },
        { k: "revoke", by: 0 },
        { k: "undo", by: 0 },
        { k: "revoke", by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh();
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16, 19, 22]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[2]?.ver as string), c: d.seq as number };
      };
      const none = async () => {
        await fresh();
        const a = await history("timeless", steps);
        return premiseOn(a, a.done[2]?.ver as string);
      };
      const without = await none();
      const before = await run(false);
      const after = await run(true);
      // 02-integrity «`ver` 已过期时不拒绝»: revoked, live, revoked again with the values the same is a
      // value that changed and changed back, so current, the deletion not a change either way. After
      // the execution #16 lies in the stretch and #19, #22 changed the row after it: changed from c
      // (02-integrity «所见版本落在已执行的删除抹掉的段里»), more conservative, never less.
      const current = { state: "current", reason: undefined, since: undefined };
      expect({ without, before: before.premise, after: after.premise }).toEqual({
        without: current,
        before: current,
        after: { state: "changed", since: 25, reason: "deleted" },
      });
    },
    T,
  );

  it(
    "a premise seen before a stretch, the row changed inside it: changed before the execution, changed from c after it",
    async () => {
      // An event table. #10 a lunch (S0); #13 the amount v1, from #10; #16 the place corroborated
      // (S2); #19 the place v3. S2 deleted (c = 22): the stretch is [16, 22), #19 in it. A premise
      // on #13's ver, before the stretch: #19 changed the place after it.
      const steps: Step[] = [
        { k: "update", field: 0, stale: null, by: 1 },
        { k: "corroborate", field: 1, by: 1 },
        { k: "update", field: 1, stale: null, by: 1 },
      ];
      const run = async (carry: boolean) => {
        await fresh();
        const a = await history("event", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16, 19]);
        const d = await deleteSaid((a.done[2] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[1]?.ver as string), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before).toEqual({
        premise: { state: "changed", since: 19, reason: "update" },
        c: 22,
      });
      // 01-objects «版本标记 `ver`»: a change inside the stretch is told from the event heads; its
      // values are read again at c, and the change is taken from there (02-integrity
      // «所见版本落在已执行的删除抹掉的段里»): still changed, never current.
      expect(after).toEqual({ premise: { state: "changed", since: 22, reason: "deleted" }, c: 22 });
    },
    T,
  );

  it(
    "an entity revoked, refilled, the revoke's undo changing nothing, the insert's statement deleted: the refill's ver missed the deletion, before the execution and after it",
    async () => {
      // A state table. #10 an entity from 2026-11-01, 12 at home (S); #13 revoked; #16 the amount v2
      // from #13's ver (it lives again); #19 the undo of #13, which changes nothing (its receipt's
      // ver stays #16). S deleted (c = 22, outcome resegmented): the stretch is [10, 22). A write
      // with #16's ver.
      const steps: Step[] = [
        { k: "revoke", by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "undo", by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh();
        const a = await history("state", steps);
        expect(a.done.map((d) => [d.seq, d.ver])).toEqual([
          [10, "v10.0"],
          [13, "v13.0"],
          [16, "v16.0"],
          [19, "v16.0"],
        ]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { write: await writeWith(a, "v16.0", "amount"), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      // 01-objects «版本标记 `ver`»: the confirmation (outcome resegmented) is a change of the entity,
      // judged by its metadata alone, the same before and after its execution; a write with #16's
      // ver missed it (07-scope-v1 §3.4), though the confirmation opened no cell before.
      const missed = { write: { error: "internal", reason: "not_implemented" }, c: 22 };
      expect(before).toEqual(missed);
      expect(after).toEqual(missed);
    },
    T,
  );
});
