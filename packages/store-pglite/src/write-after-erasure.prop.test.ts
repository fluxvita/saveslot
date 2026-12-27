// The write side after deletions are carried out, over random histories (01-objects «The version mark ver»,
// "After a deletion is executed: a `ver` inside the erased stretch"; 02-integrity-and-records
// «A version seen inside a stretch an executed deletion erased»; 04-contract §2, the fallback). One row (an entity on a
// state table) gets a short random history: changes from the current `ver` or from a stale one
// (candidates), same-value corroborations from another source, whole revokes and their undo, by two
// writers, each step on a statement of its own. One or two steps' statements are deleted: all the
// deletions confirmed, then all carried out (two on the row give overlapping stretches). Then for
// every `ver` the row ever had (every one a receipt returned for it, every operation number in
// [o, c] of its erased stretches, and each c), two probes:
//
// - a write with that `ver` (to each field in turn): the same answer without the deletions carried
//   out and with them, but for the exceptions the spec names, recognized by their shape: exception
//   one (an operation in a stretch that opened no cell: `not_this_target` before, a version after),
//   exception two (only writes that opened no cell after the version seen, some in a stretch:
//   every field `applied` before, `applied` with `merged: true` after), and a c outside every
//   stretch that was no change of the row (`not_this_target` before, the row's version after);
// - a premise on that `ver`, declared by a write to another row: inside a stretch never "changed"
//   before and "current" after, and "changed" after is `deleted`, from the end of the stretches
//   that run together from it; outside every stretch the same answer, but that `since` may move to
//   such an end, `deleted`, when the row changed inside a stretch after the version seen.
//
// Two shapes of a revoked row differ too, each told from the blocks of the log and counted: one whose
// required content was deleted (any answer before, `not_found` after), and one whose revoke is in
// effect only by the deletion (`not_found` before, a revoked row's answer after). A row with no value
// left for its required field is `not_found` after the execution, whatever the `ver`.
//
// Then, the same way: a write with no `ver` taking each writer's own last write, and one taking a
// read by a third connection; and the `ver` that read gives (the same, or c after the execution:
// "a touched row's is at least c"). After the execution, in most samples, a write after c, from the
// `ver` a read gives: answered with a code, the probes around it replayed the same, and, where
// the kernel answers the same step after the confirmations only, the same answer there.
//
// Each probe is a write rolled back (its transaction ends in an error the probe throws itself), so
// every probe sees the same storage. The executed log is replayed into an empty store
// (`reconcileLog`): no mismatch, and the same answers there. Each run starts from an empty storage.
// A deletion this version refuses is counted and the sample skipped; most samples must reach the
// carried-out deletions, and each shape above a minimum count in a run. Fictional names.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  flushReads,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asGivenSeen, expectAsGiven, expectNoGuard } from "./testing/as-given.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 600_000;
// The property over 40 generated histories: on CI with the default seed it has taken 262 to 371 s
// on one runner and over 600 s on a slower one, with the same code (locally about 85 s). Twice
// the file's limit leaves that spread room without hiding a real slowdown of several times.
const T_PROPERTY = 1_200_000;
const TENANT = `tn_${"7".repeat(26)}`;
const ACTORS = [`u_${"1".repeat(26)}`, `ci_${"2".repeat(26)}`] as const;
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
/** The row or entity the latest write sent names (`answer` reads its version table). */
let lastTarget: string | undefined;
const wr = (params: unknown, actor: string = U): Promise<Any> => {
  const op = (params as Any)?.ops?.[0];
  lastTarget = op?.entity ?? op?.row;
  return write(cur, ctx(actor), params).then(async (r) => {
    await expectAsGiven(cur, "after a write");
    return r;
  });
};
const rows = async (q: string, params: unknown[] = []) =>
  (await cur.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<string, unknown>[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
let handles = 0;
const deleteSaid = async (text: string): Promise<Any> => {
  const { binding } = (await previewDeletion(cur, { sources: [await sourceId(text)] })) as Any;
  if (binding === undefined) throw Object.assign(new Error("no binding"), { code: "no_binding" });
  const d = await confirmDeletion(cur, anchor, ctx(), { binding, handle: `dc_${++handles}` });
  await expectAsGiven(cur, "after a confirmation");
  return d;
};
const execute = async (id: string) => {
  const r = await executeDeletion(cur, anchor, { tenant: TENANT as never, id, now: now() });
  await expectAsGiven(cur, "after an execution");
  return r;
};

/** The connections the property's steps and reads write as. */
const CONNECTIONS = [`ci_${"2".repeat(26)}`, `ci_${"3".repeat(26)}`];

/**
 * An empty storage with the slot, `connections` registered first: each takes an event, so a case
 * written on the events' numbers registers only what it writes as.
 */
async function fresh(connections: readonly string[] = CONNECTIONS) {
  await s.reset();
  cur = s.store;
  minute = 0;
  handles = 0;
  rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-after-erasure-prop-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(cur, ctx());
  await registerActors(cur, connections);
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
    expectNoGuard(e);
    const x = e as Any;
    if (x.code === undefined) return { thrown: String(e) };
    const out = { error: x.code, reason: x.detail?.reason };
    // The two refusals the exceptions below name, told apart without changing the answer compared
    // (not enumerable: left out of its JSON).
    if (x.detail?.kind === "executed_deletion_on_row")
      Object.defineProperty(out, "kind", { value: x.detail.kind });
    if (
      x.detail?.reason === "not_implemented" &&
      String(x.detail?.param ?? "").endsWith("/ver") &&
      Array.isArray(x.detail?.deletions)
    )
      Object.defineProperty(out, "seenBefore", { value: x.detail.deletions as string[] });
    if (x.code === "not_found" && Array.isArray(x.detail?.deletions))
      Object.defineProperty(out, "goneWith", { value: x.detail.deletions as string[] });
    // A required field refused for want of a value: whether the version table holds none there
    // indeed, for the row the write named.
    if (x.code === "validation_failed" && x.detail?.reason === "write")
      Object.defineProperty(out, "storedGap", { value: await storedGap(x.detail.details ?? []) });
    return out;
  }
}

/**
 * Whether the version table holds no value, for the row or entity the latest write named, of each
 * field a write's `validation_failed` names over the stretch it names (the stored state, not the
 * row as the kernel read it).
 */
async function storedGap(details: readonly Any[]): Promise<boolean> {
  if (lastTarget === undefined || details.length === 0) return false;
  const ver = (
    await rows(
      "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
    )
  ).map((r) => r["table_name"] as string);
  if (ver.length !== 1) return false;
  for (const d of details) {
    const t = Object.values(TABLES).find((x) => String(d.table).endsWith(`.${x.name}`));
    const i = t?.fields.findIndex((f) => f.name === d.field) ?? -1;
    if (t === undefined || i < 0) return false;
    const from = d.valid?.valid_from ?? null;
    const to = d.valid?.valid_to ?? null;
    const state = t.time.type === "state";
    const held = await rows(
      `SELECT 1 FROM "${ver[0]}" WHERE row_id = $1 AND rec_to IS NULL AND field_id = $2
         AND src_event IS NOT NULL AND no_value IS NOT TRUE${
           state
             ? ` AND ($3::date IS NULL OR valid_to IS NULL OR valid_to > $3::date)
                 AND ($4::date IS NULL OR valid_from < $4::date)`
             : ""
         }`,
      state ? [lastTarget, `f${i + 1}`, from, to] : [lastTarget, `f${i + 1}`],
    );
    if (held.length > 0) return false;
  }
  return true;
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
    weight: 4,
    arbitrary: fc.record({ k: fc.constant("update" as const), field, stale: fc.nat(6), by }),
  },
  { weight: 3, arbitrary: fc.record({ k: fc.constant("corroborate" as const), field, by }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("revoke" as const), by }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("undo" as const), by }) },
);
/** A write after the execution of the deletions (after c). */
type Post = { readonly field: 0 | 1; readonly by: 0 | 1 };
const sample = fc.record({
  kind: fc.constantFrom<Kind>("timeless", "event", "state"),
  steps: fc.array(step, { minLength: 2, maxLength: 6 }),
  // One or two steps whose statements are deleted (two on one row: overlapping stretches).
  deleted: fc
    .tuple(
      // A third of the time the insert's: a stretch from the row's start, every later ver in it.
      fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 2, arbitrary: fc.nat() }),
      fc.option(fc.nat(), { nil: undefined, freq: 2 }),
    )
    .map(([x, y]) => (y === undefined ? [x] : [x, y])),
  post: fc.option(fc.record({ field, by }), { nil: undefined, freq: 3 }),
});
type Sample = {
  readonly kind: Kind;
  readonly steps: readonly Step[];
  readonly deleted: readonly number[];
  readonly post: Post | undefined;
};

/** A step as the history wrote it: its operation number, and whether it opened a cell. */
interface Done {
  readonly i: number;
  readonly text: string;
  readonly seq: number;
  readonly ver: string | undefined;
  /** Who wrote it. */
  readonly by: string;
  /**
   * A `write.base` on the row that opened no cell (01-objects «The version mark ver», exception one): its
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
    by: U,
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
        by: ACTORS[st.by],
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

// ---- reads and the fallback ----

/** Reads the row's `ver` as it was given before (a separate connection does the reading). */
const READER = `ci_${"3".repeat(26)}`;
const flush = () =>
  flushReads(
    cur,
    createOpsContext({
      tenant: TENANT,
      actor: "system",
      trigger: "flushReads",
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: now(),
      confirmation: null,
    }),
  );

/** The `ver` a read of the table gives for the row, read by `READER`, the read kept. */
const readVer = async (b: Built): Promise<string> => {
  try {
    const r = (await query(cur, ctx(READER), { table: b.table })) as Any;
    await flush();
    const row = (r.rows as Any[]).find((y) => (y.row ?? y.entity) === b.id);
    return row === undefined ? "no row" : String(row.ver);
  } catch (e) {
    return `error ${(e as Any).code ?? String(e)}/${(e as Any).detail?.reason ?? ""}`;
  }
};

/** A write with no `ver` by `actor` (04-contract §2, the fallback). */
const writeNoVer = (b: Built, actor: string) =>
  answer(() =>
    dry(() =>
      wr(
        {
          sv: 1,
          evidence: [{ kind: "user_message", text: "a probe with no ver" }],
          ops: [
            {
              intent: "update",
              table: b.table,
              ...target(b.key, b.id),
              ...(b.key === "entity" ? { valid_from: FROM } : {}),
              set: { amount: "fell back" },
            },
          ],
        },
        actor,
      ),
    ),
  );

/** The fallbacks: each writer's own write, then a read by `READER` and its write. */
const fallbacks = async (b: Built) => {
  const own: Record<string, Any> = {};
  for (const a of ACTORS) own[a] = await writeNoVer(b, a);
  const read = await readVer(b);
  return { own, read, fromRead: await writeNoVer(b, READER) };
};

// ---- the property ----

const REFUSED = new Set([
  "not_implemented",
  "pending_deletion_target",
  "executed_deletion_on_row",
  "ops_after_deletion",
]);
const seen = {
  samples: 0,
  carried: 0,
  refused: {} as Record<string, number>,
  tables: { timeless: 0, event: 0, state: 0 } as Record<Kind, number>,
  steps: { update: 0, stale: 0, corroborate: 0, revoke: 0, undo: 0, failed: 0 } as Record<
    string,
    number
  >,
  deletions: { one: 0, two: 0 },
  /** Samples whose row has two stretches that overlap. */
  overlapping: 0,
  probed: 0,
  /** Writes compared, a field and a version each. */
  writesCompared: 0,
  /**
   * Writes refused `not_implemented` (`executed_deletion_on_row`) after the execution only, on a row
   * a carried-out deletion cleared blocks of: left out of the comparison (see the exception).
   */
  refusedAfterExecution: 0,
  /**
   * Writes refused after the execution only, a deletion they missed now carried out (07-scope-v1
   * §3.4): the most conservative answer, taken one way.
   */
  refusedSeenBefore: 0,
  /** Judged before the execution, refused by the request's check after it (see there). */
  revalidatedAfterExecution: 0,
  /** Writes `not_found` on both sides, naming the pending deletions before the execution only. */
  goneWhilePending: 0,
  /** The exception "a revoked row whose required content was deleted": the writes, the samples. */
  revokedThenEmptied: 0,
  revokedThenEmptiedSamples: 0,
  /** The exception "a revoke in effect only by the deletion": the writes. */
  revokedByDeletion: 0,
  inStretch: 0,
  exceptionOne: 0,
  exceptionTwo: 0,
  cBecameVersion: 0,
  /** Inside a stretch: current before the execution, changed after it. */
  premiseCurrentToChanged: 0,
  /** Outside every stretch: changed before and after, `since` moved to a stretch's end. */
  premiseSinceMoved: 0,
  fallbackOwn: 0,
  fallbackOwnReadFirst: 0,
  fallbackConfirmerMissedMore: 0,
  fallbackExceptionTwo: 0,
  fallbackRead: 0,
  readVer: 0,
  /** Reads that gave a deletion's c (no cell needed). */
  readVerC: 0,
  /** Reads that gave a version before the execution and a c, not a version then, after it. */
  readVerBecameC: 0,
  afterC: 0,
  afterCCompared: 0,
  afterCBefore: {} as Record<string, number>,
};
/**
 * Disagreements gathered with their samples and failed at the end of the run (each counted by kind,
 * the first ones whole), so that one run shows every history that reaches one: an answer that is no
 * answer (an error without a code, thrown from inside the kernel), a premise "changed" before the
 * execution and "current" after it, and a write refused `not_implemented` only after the execution.
 * Any other difference fails at once and is shrunk.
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
const opOf = (v: string) => Number(/^v(\d+)\./.exec(v)?.[1]);

/**
 * Whether the log, its deletions carried out, has the shape of the exception "a revoked row whose
 * required content was deleted" (01-objects «The version mark ver»), told from the blocks alone, not
 * by the kernel's rule:
 *
 * - `emptied`: no write on the row still has a value of its required field (`f1` in the three
 *   tables) that is applied or corroborated, by the latest a deletion's confirmation restated of it;
 * - `revoked`: its last whole revoke stands: no undo of it whose words are still there.
 */
async function shapeInLog(id: string): Promise<{ emptied: boolean; revoked: boolean }> {
  const blocks = await rows(
    `SELECT c.seq::int AS seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
      WHERE e.type = 'write.base' AND e.target_row = $1 AND c.removed_by IS NULL
        AND (c.path LIKE 'fields/f1/%' OR c.path LIKE 'existence/%') ORDER BY c.seq`,
    [id],
  );
  const cleared = new Set(
    (
      await rows(
        "SELECT seq::int AS seq FROM log_content WHERE path = 'text' AND removed_by IS NOT NULL",
      )
    ).map((x) => Number(x["seq"])),
  );
  const restated = new Map<string, string>();
  for (const b of await rows(
    "SELECT body FROM log_content WHERE path LIKE 'restated/%' AND removed_by IS NULL ORDER BY seq",
  )) {
    const x = JSON.parse(String(b["body"])) as Any;
    if (x.status !== undefined) restated.set(`${x.event} fields/${x.field}/${x.k}`, x.status);
  }
  let [emptied, revoked] = [true, false];
  for (const b of blocks) {
    const body = JSON.parse(String(b["body"])) as { status?: string; restored?: boolean };
    if (String(b["path"]).startsWith("fields/")) {
      const status = restated.get(`${b["seq"]} ${b["path"]}`) ?? body.status;
      if (status === "applied" || status === "corroborated") emptied = false;
      // Each step's statement is the event before its write.
    } else if (body.restored !== true) revoked = true;
    else if (!cleared.has(Number(b["seq"]) - 1)) revoked = false;
  }
  return { emptied, revoked };
}

/** Fails with the whole sample and both answers in the message (an assertion's diff is cut). */
const differs = (what: unknown): never => {
  throw new Error(`answers differ: ${JSON.stringify(what)}`);
};

const RUNS = propRuns(40);
/** Run first, whatever the seed: a history of each of the two shapes of a revoked row. */
const SHAPES: Sample[] = [
  // Its required content deleted (seed 20261206, path 8:1:1:1:1:1:1:1).
  {
    kind: "timeless",
    steps: [
      { k: "revoke", by: 0 },
      { k: "update", field: 0, stale: null, by: 0 },
      { k: "corroborate", field: 0, by: 0 },
    ],
    deleted: [0],
    post: undefined,
  },
  // Its revoke in effect only by the deletion (seed 4, shrunk).
  {
    kind: "state",
    steps: [
      { k: "corroborate", field: 0, by: 0 },
      { k: "revoke", by: 0 },
      { k: "corroborate", field: 0, by: 0 },
      { k: "corroborate", field: 1, by: 0 },
    ],
    deleted: [0, 3],
    post: undefined,
  },
];
/**
 * The least each shape is reached in a run of `RUNS` samples: about half the least seen on the
 * default seed and seeds 1 to 5 (a guard against the generator degrading, not coverage: the cases
 * that must be covered are the fixed cases, here and in write-after-erasure.test.ts). Exception two is not
 * here: some seeds reach it in no sample.
 */
const MIN = {
  inStretch: 100,
  exceptionOne: 15,
  premiseCurrentToChanged: 1,
  twoDeletions: 4,
  overlapping: 4,
  fallbackOwn: 2 * 30,
  fallbackRead: 30,
  afterC: 8,
  afterCCompared: 3,
  // The two shapes of a revoked row: `SHAPES` reaches each once, whatever the seed.
  revokedThenEmptied: 10,
  revokedByDeletion: 10,
};
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261206
      : undefined;

/** Confirms the deletion of each picked step's statement, in turn: their receipts. */
const confirmAll = async (picks: readonly Done[]) => {
  const out: Any[] = [];
  for (const p of picks) out.push(await deleteSaid(p.text));
  return out;
};

/** A write after the execution (after c), from the `ver` given. */
const postStep = (b: Built, post: Post, ver: string) =>
  wr(
    {
      sv: 1,
      evidence: [{ kind: "user_message", text: `after c: the ${FIELDS[post.field]} is late` }],
      ops: [
        {
          intent: "update",
          table: b.table,
          ...target(b.key, b.id),
          ver,
          ...(b.key === "entity" ? { valid_from: FROM } : {}),
          set: { [FIELDS[post.field]]: "late" },
        },
      ],
    },
    ACTORS[post.by],
  );

async function check({ kind, steps, deleted, post }: Sample) {
  seen.samples++;
  // With the deletions carried out first: their stretches tell which operation numbers to probe.
  // All are confirmed, then all carried out (one on a row an executed deletion touched is refused).
  await fresh();
  const a = await history(kind, steps);
  const picks = [...new Set(deleted.map((d) => d % a.done.length))]
    .sort((x, y) => x - y)
    .map((i) => a.done[i] as Done);
  let receipts: Any[];
  try {
    receipts = await confirmAll(picks);
    for (const r of receipts) await execute(r.deletion.id);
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
  if (picks.length > 1) seen.deletions.two++;
  else seen.deletions.one++;
  for (const st of steps) {
    const k = st.k === "update" && st.stale !== null ? "stale" : st.k;
    seen.steps[k] = (seen.steps[k] ?? 0) + 1;
  }
  seen.steps["failed"] = (seen.steps["failed"] ?? 0) + a.failed;
  const cs = receipts.map((r) => r.seq as number);
  const C = new Set(cs);
  const maxC = Math.max(...cs);
  const stretches = (
    await rows(
      "SELECT rec_from::int AS o, rec_to::int AS c FROM erased_stretches WHERE row_id = $1 ORDER BY rec_from",
      [a.id],
    )
  ).map((x) => ({ o: Number(x["o"]), c: Number(x["c"]) }));
  if (stretches.some((x, i) => stretches.some((y, j) => i < j && y.o < x.c && x.o < y.c)))
    seen.overlapping++;
  const inStretch = (n: number) => stretches.some((st) => n >= st.o && n < st.c);
  /** The end of the stretches that run together from the one `n` is in (`readableAfter`). */
  const readableAfter = (n: number): number | undefined => {
    let end = stretches.find((st) => n >= st.o && n < st.c)?.c;
    if (end === undefined) return undefined;
    for (;;) {
      const e: number = end;
      const next: { o: number; c: number } | undefined = stretches.find(
        (st) => e >= st.o && e < st.c,
      );
      if (next === undefined) return end;
      end = next.c;
    }
  };
  const vers = new Set<string>();
  for (const d of a.done) if (d.ver !== undefined) vers.add(d.ver);
  for (const st of stretches) for (let n = st.o; n <= st.c; n++) vers.add(`v${n}.0`);
  for (const c of cs) vers.add(`v${c}.0`);
  const list = [...vers].sort((x, y) => opOf(x) - opOf(y));
  const after = await probeAll(a, list);
  // What the exceptions below read of the store with the deletions carried out: whether they
  // cleared blocks of the row, and which deletions are carried out.
  const clearedRow =
    (
      await rows(
        "SELECT 1 FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.removed_by IS NOT NULL AND e.target_row = $1 LIMIT 1",
        [a.id],
      )
    ).length > 0;
  const executedIds = new Set(
    (await rows("SELECT id FROM deletions WHERE state = 'executed'")).map((r) => String(r["id"])),
  );
  // After the execution, a write that missed a deletion now carried out is refused
  // (`not_implemented`, the deletions it missed named; 07-scope-v1 §3.4, 01-objects «版本标记
  // `ver`»): a refusal, the most conservative answer, taken one way whatever the answer before.
  // Only where a deletion it names is carried out and was confirmed after the version seen `n`: a
  // deletion the write did miss (0 where that version is not known, the fallback from a read).
  const confirmedAt = new Map(receipts.map((r) => [String(r.deletion.id), Number(r.seq)]));
  // The deletions whose results list the row (their metadata, kept after the execution).
  const listsRow = new Set(
    (
      await rows(
        `SELECT seq, body FROM log_content WHERE seq = ANY($1) AND path LIKE 'results/%/target'`,
        [cs],
      )
    )
      .filter((x) => {
        const t = JSON.parse(String(x["body"])) as { row?: string; entity?: string };
        return t.row === a.id || t.entity === a.id;
      })
      .map((x) => Number(x["seq"])),
  );
  // The refusal names exactly the deletions the write missed, as 04-contract-types `deletions`
  // defines them for every case of 07-scope-v1 §3.4: each confirmed after its version, its results
  // listing the row, by operation number (no deletion here is cancelled); at least one of them
  // carried out.
  const missedAfter = (n: number) =>
    [...confirmedAt]
      .filter(([, c]) => c > n && listsRow.has(c))
      .sort(([, x], [, y]) => x - y)
      .map(([id]) => id);
  const refusedSeenBefore = (y: Any, n: number) =>
    isErr(y, "not_implemented") &&
    Array.isArray(y?.seenBefore) &&
    JSON.stringify(y.seenBefore) === JSON.stringify(missedAfter(n)) &&
    (y.seenBefore as string[]).some((id) => executedIds.has(id));
  const shape = await shapeInLog(a.id);
  if (shape.emptied && shape.revoked) seen.revokedThenEmptiedSamples++;
  // The exception "a revoked row whose required content was deleted" (01-objects «The version mark
  // ver»): any other answer before the execution, `not_found` after it, in that shape only, of a row
  // no read gives before the execution either. What is left on it is its revoke, at least.
  let absentBefore = false;
  const revokedThenEmptied = (x: Any, y: Any) => {
    const is =
      x?.error !== "not_found" &&
      y?.error === "not_found" &&
      y.goneWith === undefined &&
      absentBefore &&
      shape.emptied &&
      shape.revoked;
    if (is) seen.revokedThenEmptied++;
    return is;
  };
  // The other way round, in one shape only: a row there again after a revoke, the statement that had
  // it so deleted (an undo of the revoke, or a later value on a state table), an earlier value of
  // the required field left. The revoke stands again: before the execution `not_found`, naming the
  // pending deletions; after it a revoked row's answers (03-deletion «Writes after the deletion is
  // carried out»).
  const revokedByDeletion = (x: Any, y: Any) => {
    const is =
      Array.isArray(x?.goneWith) &&
      (x.goneWith as string[]).length <= executedIds.size &&
      y?.error !== "not_found" &&
      absentBefore &&
      !shape.emptied &&
      shape.revoked;
    if (is) seen.revokedByDeletion++;
    return is;
  };
  /** Both `not_found`, the one before the execution naming the pending deletions. */
  const goneBoth = (x: Any, y: Any) => {
    const is =
      Array.isArray(x?.goneWith) &&
      (x.goneWith as string[]).length <= executedIds.size &&
      y?.error === "not_found" &&
      y.goneWith === undefined &&
      shape.emptied;
    if (is) seen.goneWhilePending++;
    return is;
  };
  // The executed log replayed into an empty store: no mismatch, and the same answers there.
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  cur = scratch.store;
  const replayed = await probeAll(a, list);
  const fbReplayed = await fallbacks(a);
  cur = s.store;
  expect(replayed).toEqual(after);
  const fbAfter = await fallbacks(a);

  // A write after c, after the execution: answered with a code, and replayed the same.
  let postAfter: Any;
  if (post !== undefined) {
    const from = fbAfter.read.startsWith("v") ? fbAfter.read : `v${maxC}.0`;
    let p: Any = {};
    postAfter = await answer(async () => {
      p = await postStep(a, post, from);
      return p;
    });
    if (postAfter.thrown !== undefined)
      gathered.push({
        why: "thrown write after c",
        sample: { kind, steps, picks, post, postAfter },
      });
    const around = [
      ...new Set(
        [
          p.ops?.[0]?.ver,
          p.seq !== undefined ? `v${p.seq}.0` : undefined,
          from,
          `v${maxC}.0`,
        ].filter((v): v is string => typeof v === "string"),
      ),
    ];
    const live = await probeAll(a, around);
    for (const [v, x] of Object.entries(live))
      for (const y of [...Object.values(x.write), x.premise])
        if (y?.thrown !== undefined)
          gathered.push({ why: "thrown after c", sample: { kind, steps, picks, post, v, y } });
    await scratch.reset();
    const r2 = await reconcileLog({ live: s.store, scratch: scratch.store });
    expect(r2.mismatches).toEqual([]);
    cur = scratch.store;
    const again = await probeAll(a, around);
    cur = s.store;
    expect(again).toEqual(live);
    seen.afterC++;
  }

  // Without the deletions carried out.
  await fresh();
  const b = await history(kind, steps);
  expect(b.done.map((d) => [d.seq, d.ver, d.noCell])).toEqual(
    a.done.map((d) => [d.seq, d.ver, d.noCell]),
  );
  const receiptsB = await confirmAll(picks);
  expect(receiptsB.map((x) => x.seq)).toEqual(cs);
  const before = await probeAll(b, list);
  const fbBefore = await fallbacks(b);
  absentBefore = fbBefore.read === "no row";
  // A row with no value left for its required field is not written to by its ID, whatever the `ver`.
  if (shape.emptied)
    for (const v of list)
      for (const f of FIELDS) {
        const y = after[v]?.write[f];
        if (y?.error !== "not_found" || y.goneWith !== undefined)
          differs({
            kind,
            steps,
            picks,
            ver: v,
            field: f,
            why: "emptied, not not_found",
            after: y,
          });
      }
  if (post !== undefined) {
    // The same step after the confirmations only, from the `ver` a read gives there: where the
    // kernel answers it, the same answer as after the execution.
    const from = fbBefore.read.startsWith("v") ? fbBefore.read : `v${maxC}.0`;
    const postBefore = await answer(() => postStep(b, post, from));
    const k =
      postBefore.ops !== undefined ? "answered" : `${postBefore.error}/${postBefore.reason}`;
    seen.afterCBefore[k] = (seen.afterCBefore[k] ?? 0) + 1;
    // Only from a `ver` a read gave on both sides: c itself is not the row's version before the
    // execution when the deletion was no change of it.
    const bothRead = fbBefore.read.startsWith("v") && fbAfter.read.startsWith("v");
    if (bothRead) seen.afterCCompared++;
    if (
      bothRead &&
      (goneBoth(postBefore, postAfter) ||
        revokedThenEmptied(postBefore, postAfter) ||
        revokedByDeletion(postBefore, postAfter))
    ) {
      // Counted there.
    }
    // Judged before the execution on the state the pending deletions leave, read as written after
    // it, where the check on the request may refuse a write leaving a required field without a
    // value: more conservative, never less (as for the reads above).
    else if (
      bothRead &&
      allFields(postBefore, "applied") &&
      postAfter?.error === "validation_failed" &&
      isErr(postAfter, "write") &&
      postAfter.storedGap === true
    )
      seen.revalidatedAfterExecution++;
    else if (bothRead && JSON.stringify(postBefore) !== JSON.stringify(postAfter))
      differs({
        kind,
        steps,
        deleted: picks.map((d) => d.i),
        cs,
        stretches,
        why: "write after c",
        post,
        read: [fbBefore.read, fbAfter.read],
        before: postBefore,
        after: postAfter,
      });
  }

  const noCellAt = new Set(a.done.filter((d) => d.noCell).map((d) => d.seq));
  const marks = [...a.done.map((d) => d.seq), ...cs];
  const ctxt0 = { kind, steps, deleted: picks.map((p) => p.i), cs, stretches };
  for (const v of list) {
    seen.probed++;
    const n = opOf(v);
    const inside = inStretch(n);
    if (inside) seen.inStretch++;
    // c, outside every stretch: not a version before when the deletion was no change of the row,
    // the row's version after (01-objects «The version mark ver»: "The `ver` a read returns ... a touched
    // row's is at least c"). Not a `ver` the row had before.
    const cOutside = C.has(n) && !inside;
    const ctxt = { ...ctxt0, ver: v };
    for (const f of FIELDS) {
      const x = before[v]?.write[f];
      const y = after[v]?.write[f];
      if (x?.thrown !== undefined || y?.thrown !== undefined) {
        gathered.push({ why: `thrown ${f}`, sample: { ...ctxt, field: f, before: x, after: y } });
        continue;
      }
      seen.writesCompared++;
      if (goneBoth(x, y) || revokedThenEmptied(x, y)) continue;
      if (revokedByDeletion(x, y)) {
        // Judged as a revoked row's, or `not_this_target` for a `ver` that is not the row's.
        const rowsVer =
          a.done.some((d) => d.ver === v && (!d.noCell || inside)) ||
          stretches.some((st) => st.c === n);
        const judged =
          y?.error === undefined || y.error === "validation_failed" || y.error === "revoked";
        if (!(judged || refusedSeenBefore(y, n) || (isErr(y, "not_this_target") && !rowsVer)))
          differs({ ...ctxt, field: f, why: "not a revoked row's answer", before: x, after: y });
        continue;
      }
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      if (refusedSeenBefore(y, n)) {
        seen.refusedSeenBefore++;
        continue;
      }
      // A version limit 07-scope names, not the spec's answer: a write to a row whose creation was
      // taken while items of it remain is judged as usual, but where a carried-out deletion cleared
      // blocks of the row this version cannot decode it, and refuses (`not_implemented`,
      // `executed_deletion_on_row`). Left out of the comparison only in exactly that shape, until
      // such a row is judged.
      if (
        y?.kind === "executed_deletion_on_row" &&
        x?.kind !== "executed_deletion_on_row" &&
        clearedRow
      ) {
        seen.refusedAfterExecution++;
        continue;
      }
      // Judged before the execution on the state the pending deletions leave; after it, a row a
      // carried-out deletion touched is read as written in this version (write/row-replay.ts: the
      // replay does not read such a row), so the check on the request may refuse a write leaving a
      // required field without a value there (`validation_failed`). A refusal after a judged
      // write: more conservative, never less.
      if (
        allFields(x, "applied") &&
        y?.error === "validation_failed" &&
        isErr(y, "write") &&
        y.storedGap === true
      ) {
        seen.revalidatedAfterExecution++;
        continue;
      }
      // Exception one: an operation in the stretch that opened no cell; a deletion confirmation
      // there listing the row (01-objects «The version mark ver»: a version whatever the outcome) that
      // opened none (listed as sources_changed, no cell) among them.
      if (
        inside &&
        (noCellAt.has(n) || C.has(n)) &&
        isErr(x, "not_this_target") &&
        !isErr(y, "not_this_target")
      ) {
        seen.exceptionOne++;
        continue;
      }
      if (cOutside && isErr(x, "not_this_target") && !isErr(y, "not_this_target")) {
        seen.cBecameVersion++;
        continue;
      }
      // Exception two: after the version seen, only writes that opened no cell, some of them in
      // the stretches (outside them the cells are read as before: no change).
      const later = a.done.filter((d) => d.seq > n);
      const twoShape =
        later.every((d) => noCellAt.has(d.seq)) &&
        later.some((d) => inStretch(d.seq)) &&
        allFields(x, "applied") &&
        allFields(y, "applied+merged");
      if (twoShape) {
        seen.exceptionTwo++;
        continue;
      }
      // 01-objects «The version mark ver»: "the execution adds no `not_implemented` to it".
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
      // 02-integrity «A version seen inside a stretch an executed deletion erased»: "none goes from "changed" to "current"".
      gathered.push({
        why: "premise changed to current",
        sample: { ...ctxt, premise: { before: p, after: q } },
      });
    } else if (JSON.stringify(p) !== JSON.stringify(q)) {
      const becameVersion =
        (cOutside || (inside && (noCellAt.has(n) || C.has(n)))) &&
        isErr(p, "not_this_target") &&
        !isErr(q, "not_this_target");
      let ok: boolean;
      if (inside) {
        // 02-integrity «A version seen inside a stretch an executed deletion erased»: more conservative, never less.
        ok =
          (p?.state === "current" && q?.state === "changed") ||
          (p?.state === "changed" && q?.state === "changed") ||
          becameVersion;
        if (p?.state === "current" && q?.state === "changed") seen.premiseCurrentToChanged++;
      } else {
        // Outside every stretch the cells are read as before: the same answer, but that a change
        // inside a stretch after the version seen is taken from that stretch's end, `deleted`.
        const moved =
          p?.state === "changed" &&
          q?.state === "changed" &&
          q.reason === "deleted" &&
          marks.some((m) => m > n && inStretch(m) && readableAfter(m) === q.since);
        if (moved) seen.premiseSinceMoved++;
        ok = moved || becameVersion;
      }
      if (!ok) differs({ ...ctxt, premise: { before: p, after: q } });
    }
    // Inside a stretch, a premise "changed" after the execution is `deleted`, from the end of the
    // stretches that run together from it.
    if (inside && q?.state === "changed") {
      if (q.since !== readableAfter(n) || q.reason !== "deleted")
        differs({ ...ctxt, premise: q, want: `deleted, from ${readableAfter(n)}` });
    }
  }

  // The fallback (04-contract §2): the same answer before and after the execution, but that a
  // writer with a write inside a stretch, later than what it read, is asked to read first after it.
  for (const actor of ACTORS) {
    seen.fallbackOwn++;
    const x = fbBefore.own[actor];
    const y = fbAfter.own[actor];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (goneBoth(x, y) || revokedThenEmptied(x, y) || revokedByDeletion(x, y)) continue;
    const wroteInside = a.done.some((d) => inStretch(d.seq) && d.by === actor);
    if (wroteInside && isErr(y, "no_read") && y.error === "read_first") {
      seen.fallbackOwnReadFirst++;
      continue;
    }
    // 04-contract §2: "Deletions the caller itself confirmed or cancelled within the stretch are
    // not looked at: after the execution ... the fallback takes an earlier version, and it can
    // only be judged to have missed more" (every deletion here is confirmed by `U`).
    const missedMore =
      isErr(y, "not_implemented") ||
      (y?.ops !== undefined && Object.values(y.ops[0].fields).every((r) => r === "candidate"));
    if (actor === U && cs.some((c) => inStretch(c)) && missedMore) {
      seen.fallbackConfirmerMissedMore++;
      continue;
    }
    // Exception two (01-objects «The version mark ver»), for the version the fallback takes (the
    // writer's own last write): only writes in the stretches that opened no cell after it.
    const own = Math.max(...a.done.filter((d) => d.by === actor).map((d) => d.seq), 0);
    const later = a.done.filter((d) => d.seq > own);
    if (
      later.every((d) => noCellAt.has(d.seq)) &&
      later.some((d) => inStretch(d.seq)) &&
      allFields(x, "applied") &&
      allFields(y, "applied+merged")
    ) {
      seen.fallbackExceptionTwo++;
      continue;
    }
    if (refusedSeenBefore(y, own)) {
      seen.refusedSeenBefore++;
      continue;
    }
    differs({ ...ctxt0, why: "fallback (own write)", actor, before: x, after: y });
  }
  seen.fallbackRead++;
  if (
    goneBoth(fbBefore.fromRead, fbAfter.fromRead) ||
    revokedThenEmptied(fbBefore.fromRead, fbAfter.fromRead) ||
    revokedByDeletion(fbBefore.fromRead, fbAfter.fromRead)
  ) {
    // Counted there.
  } else if (refusedSeenBefore(fbAfter.fromRead, 0)) seen.refusedSeenBefore++;
  else if (JSON.stringify(fbBefore.fromRead) !== JSON.stringify(fbAfter.fromRead))
    differs({
      ...ctxt0,
      why: "fallback (read)",
      read: [fbBefore.read, fbAfter.read],
      before: fbBefore.fromRead,
      after: fbAfter.fromRead,
    });
  // The `ver` a read gives now (01-objects «The version mark ver»: a deletion that changed the row is one
  // of its versions, cell or not): the same without and with the execution, and replayed; but
  // that "The `ver` a read returns is still taken from the cells of the version table: a touched
  // row's is at least c after the execution", so a deletion that was no change of the row (not its
  // version before) gives its c after.
  seen.readVer++;
  if (C.has(opOf(fbAfter.read))) seen.readVerC++;
  if (fbBefore.read !== fbAfter.read) {
    const atC =
      C.has(opOf(fbAfter.read)) &&
      (!fbBefore.read.startsWith("v") || opOf(fbAfter.read) > opOf(fbBefore.read));
    if (!atC) differs({ ...ctxt0, why: "read ver", before: fbBefore.read, after: fbAfter.read });
    seen.readVerBecameC++;
  }
  if (JSON.stringify(fbReplayed) !== JSON.stringify(fbAfter))
    differs({ ...ctxt0, why: "replayed read or fallback", live: fbAfter, replayed: fbReplayed });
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

describe("a ver the row had: a write's and a premise's answer, without and with the deletions carried out", () => {
  it(
    "the same answer, but for exception one, exception two, c and a premise inside a stretch turning changed; the fallback and reads; replayed the same",
    async () => {
      await fc.assert(fc.asyncProperty(sample, check), {
        numRuns: RUNS + SHAPES.length,
        examples: SHAPES.map((x): [Sample] => [x]),
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      });
      const counts = JSON.stringify(seen);
      const kinds: Record<string, number> = {};
      for (const g of gathered)
        kinds[`${g.why}, ${g.sample.kind}`] = (kinds[`${g.why}, ${g.sample.kind}`] ?? 0) + 1;
      console.log(`write-after-erasure.prop: ${counts} gathered: ${JSON.stringify(kinds)}`);
      // The first of each kind, whole.
      const firsts = [...new Map(gathered.map((g) => [g.why, g] as const)).values()];
      for (const g of firsts)
        console.log(`write-after-erasure.prop gathered: ${JSON.stringify(g)}`);
      expect({ gathered: kinds, first: firsts.slice(0, 2) }).toEqual({ gathered: {}, first: [] });
      // The generator has not degraded: most samples reach the carried-out deletions, and each
      // shape below is reached in a run.
      const minima = {
        carried: seen.carried * 2 > seen.samples,
        inStretch: seen.inStretch >= MIN.inStretch,
        exceptionOne: seen.exceptionOne >= MIN.exceptionOne,
        premiseCurrentToChanged: seen.premiseCurrentToChanged >= MIN.premiseCurrentToChanged,
        twoDeletions: seen.deletions.two >= MIN.twoDeletions,
        overlapping: seen.overlapping >= MIN.overlapping,
        fallbackOwn: seen.fallbackOwn >= MIN.fallbackOwn,
        fallbackRead: seen.fallbackRead >= MIN.fallbackRead,
        afterC: seen.afterC >= MIN.afterC,
        afterCCompared: seen.afterCCompared >= MIN.afterCCompared,
        revokedThenEmptied: seen.revokedThenEmptied >= MIN.revokedThenEmptied,
        revokedByDeletion: seen.revokedByDeletion >= MIN.revokedByDeletion,
        // Neither shape widens: at most 23.1% (seed 18) and 3.8% (seed 4) of the writes compared,
        // over `PROP_SEED` 1 to 20 and the default seed; the bounds are half again as much, and
        // for the second the history of `SHAPES` on top.
        fewRevokedShapes:
          seen.revokedThenEmptied * 100 <= 35 * seen.writesCompared &&
          seen.revokedByDeletion * 100 <= 10 * seen.writesCompared,
        // Most writes probed are compared: those `not_found` on both sides (naming the pending
        // deletions before the execution only), those the version
        // limit leaves out and those refused after the execution for a deletion they missed (taken
        // one way) are a bounded share of them. Measured over `PROP_SEED` 1 to 20 and the default
        // seed: at most 45.6% of the writes compared (seed 5, 500 of 1096); the bound is 69%, the
        // largest with half again as margin.
        mostCompared:
          (seen.goneWhilePending + seen.refusedAfterExecution + seen.refusedSeenBefore) * 100 <=
          69 * seen.writesCompared,
        // The version limits stay bounded: the writes the version limit leaves out and those refused
        // after the execution for a deletion they missed. More would mean they swallow writes that
        // should be compared. Measured over `PROP_SEED` 1 to 20 and the default seed: at most 23.0%
        // of the writes compared (seed 13, 232 of 1010; seed 3, 232 of 1092 with 56 left out by the
        // version limit, `executed_deletion_on_row` in one sample); the bound is 35%, the largest
        // with half again as margin.
        fewVersionLimits:
          (seen.refusedAfterExecution + seen.refusedSeenBefore) * 100 <= 35 * seen.writesCompared,
      };
      expect({ minima, counts }, `PROP_SEED=${SEED ?? "random"}`).toEqual({
        minima: Object.fromEntries(Object.keys(minima).map((k) => [k, true])),
        counts,
      });
    },
    T_PROPERTY,
  );
});

describe("a counterexample, as a fixed case", () => {
  it(
    "a write with the version of a row's revoke, the insert's words deleted: revoked with the deletion pending, not_found once carried out",
    async () => {
      // A timeless row: #10 inserted (step 0), #13 revoked; an update at the current version refused
      // (the row is revoked), #16 an update with #10's version, a candidate. The insert's words
      // deleted (c = 20). A write of the amount with #13's version: `revoked` before the
      // execution; after it `not_found`, no amount being left with the revoke set aside (01-objects
      // «The version mark ver», the exception for such a row). With #16's version, the
      // candidate's, not one of the row's versions: `not_this_target`, then `not_found`.
      const steps: Step[] = [
        { k: "revoke", by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "update", field: 0, stale: 0, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        const [, revoke, candidate] = a.done as [Done, Done, Done];
        return {
          seqs: [a.done.map((x) => x.seq), a.failed, d.seq],
          revoke: await writeWith(a, `v${revoke.seq}.0`, "amount"),
          candidate: await writeWith(a, `v${candidate.seq}.0`, "amount"),
        };
      };
      const pending = await run(false);
      const executed = await run(true);
      expect(pending.seqs).toEqual([[10, 13, 16], 1, 20]);
      expect([pending.revoke, executed.revoke]).toEqual([
        { error: "revoked" },
        { error: "not_found", reason: "row" },
      ]);
      expect([pending.candidate, executed.candidate]).toEqual([
        { error: "invalid_argument", reason: "not_this_target" },
        { error: "not_found", reason: "row" },
      ]);
    },
    T,
  );
  it(
    "a state entity a carried-out deletion touched: a write at the confirmation is judged as before the execution",
    async () => {
      // Two histories whose entity, read as written after the execution, is not what is stored over
      // the whole stretch from 11-01: in the first, the amount (stored "v3", the update the replay
      // put in effect; as written "12"); in the second, whether the place has a value (stored, by a
      // corroboration; as written, none). Read as the log last gave it (09-event-format §5.7), as
      // stored: a write at c, the confirmation, of either field answers as before the execution.
      const cases: [Step[], number, string, string][] = [
        [
          [
            { k: "update", field: 1, stale: 1, by: 0 },
            { k: "update", field: 0, stale: null, by: 0 },
            { k: "update", field: 0, stale: 4, by: 0 },
            { k: "update", field: 0, stale: 0, by: 0 },
          ],
          2,
          "amount",
          "place",
        ],
        [
          [
            { k: "update", field: 0, stale: null, by: 1 },
            { k: "corroborate", field: 0, by: 1 },
            { k: "corroborate", field: 1, by: 0 },
            { k: "undo", by: 1 },
          ],
          0,
          "place",
          "amount",
        ],
      ];
      for (const [steps, deleted, differs, same] of cases) {
        const at = async (carry: boolean) => {
          await fresh();
          const a = await history("state", steps);
          const d = await deleteSaid((a.done[deleted] as Done).text);
          if (carry) await execute(d.deletion.id);
          const c = `v${d.seq}.0`;
          return { differs: await writeWith(a, c, differs), same: await writeWith(a, c, same) };
        };
        const before = await at(false);
        const after = await at(true);
        expect({ after, judged: [before.differs.error, before.same.error] }).toEqual({
          after: before,
          judged: [undefined, undefined],
        });
      }
    },
    T,
  );
  it(
    "a state entity with two overlapping stretches: both c a version before and after, another row's operation inside them not",
    async () => {
      // An entity inserted (step 0), then two updates (steps 1 and 2); a write to the other row; D1
      // deletes step 1's words (c1), D2 step 2's (c2): the stretches [step 1, c1) and [step 2, c2)
      // overlap, c1 inside the second. Both deletions carried out. c1 and c2 are versions of the
      // entity before the execution and after it, the same answer; the other row's write, inside
      // both stretches, is no version of it before or after (01-objects «The version mark ver»).
      const steps: Step[] = [
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "update", field: 1, stale: null, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("state", steps);
        expect(a.done.map((d) => d.text.startsWith("step"))).toEqual([true, true, true]);
        const x = await wr({
          sv: 1,
          evidence: [{ kind: "user_message", text: "the other one is 8 now" }],
          ops: [
            {
              intent: "update",
              table: TABLES.state.name,
              entity: a.other.id,
              ver: a.other.ver,
              valid_from: FROM,
              set: { amount: "8" },
            },
          ],
        });
        const d1 = await deleteSaid((a.done[1] as Done).text);
        const d2 = await deleteSaid((a.done[2] as Done).text);
        if (carry) {
          await execute(d1.deletion.id);
          await execute(d2.deletion.id);
        }
        const stretches = await rows(
          "SELECT rec_from::int AS o, rec_to::int AS c FROM erased_stretches WHERE row_id = $1 ORDER BY rec_from",
          [a.id],
        );
        const [c1, c2, inside] = [d1.seq as number, d2.seq as number, x.seq as number];
        return {
          stretches: stretches.map((r) => [Number(r["o"]), Number(r["c"])]),
          at: { c1, c2, inside },
          c1: await writeWith(a, `v${c1}.0`, "amount"),
          c2: await writeWith(a, `v${c2}.0`, "amount"),
          inside: await writeWith(a, `v${inside}.0`, "amount"),
          steps: a.done.map((d) => d.seq),
        };
      };
      const before = await run(false);
      const after = await run(true);
      const [s1, s2] = [before.steps[1] as number, before.steps[2] as number];
      const { c1, c2, inside } = before.at;
      expect(before.stretches).toEqual([]);
      // Overlapping: the second starts before the first ends; c1 lies in the second; the other
      // row's write lies in both.
      expect(after.stretches).toEqual([
        [s1, c1],
        [s2, c2],
      ]);
      expect(s1 < s2 && s2 < inside && inside < c1 && c1 < c2).toBe(true);
      // With the deletions pending a write at c1 or c2 meets the later confirmation as L and is
      // judged; carried out, a deletion it missed refuses it (07-scope-v1 §3.4): one way, more
      // conservative.
      for (const v of ["c1", "c2"] as const) {
        expect(isErr(before[v], "not_this_target")).toBe(false);
        expect(
          isErr(after[v], "not_implemented") ||
            JSON.stringify(after[v]) === JSON.stringify(before[v]),
        ).toBe(true);
      }
      expect(before.c1).toEqual({ ops: [{ fields: { amount: "applied+merged" } }] });
      expect(after.c1).toEqual({ error: "internal", reason: "not_implemented" });
      expect([before.inside, after.inside]).toEqual([
        { error: "invalid_argument", reason: "not_this_target" },
        { error: "invalid_argument", reason: "not_this_target" },
      ]);
    },
    T,
  );

  it(
    "the creating insert deleted, the row revoked whole and left with no cell: a write at the deletion's c applied with it pending, not_found once carried out",
    async () => {
      // Seed 1, path 39:2:1:2:4:3:1:3:3. A state entity: #10 inserted (step 0), #13 revoked whole;
      // the stale update fails. Step 0's words deleted (c = 16): no write creates the entity any
      // longer, and the revoke remains. Before the execution, every cell closes at 16, a version of
      // the entity. A write there is taken while the deletion is pending. After the execution no
      // amount is left with the revoke set aside: `not_found`, or the write would bring back an
      // entity that was deleted (01-objects «The version mark ver», the exception for such a row).
      const steps: Step[] = [
        { k: "revoke", by: 0 },
        { k: "update", field: 1, stale: 1, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("state", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13]);
        const d = await deleteSaid((a.done[0] as Done).text);
        expect(d.seq).toBe(16);
        if (carry) await execute(d.deletion.id);
        return writeWith(a, "v16.0", "amount");
      };
      const before = await run(false);
      const after = await run(true);
      expect(before).toEqual({ ops: [{ fields: { amount: "applied" } }] });
      expect(after).toEqual({ error: "not_found", reason: "entity" });
    },
    T,
  );

  it(
    "the creating insert deleted, only the revoke in effect left: a write at its version a candidate with the deletion pending, not_found once carried out",
    async () => {
      // #10 a lunch, 12 at home (step 0); a whole revoke; the amount v2 and a corroboration from the
      // revoke's version. Step 0's words deleted: no value of the amount in effect is left. A write
      // at #10's version is a candidate while the deletion is pending, and `not_found` once it is
      // carried out (01-objects «The version mark ver», the exception for such a row).
      const steps: Step[] = [
        { k: "revoke", by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "corroborate", field: 0, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return writeWith(a, (a.done[0] as Done).ver as string, "amount");
      };
      const before = await run(false);
      const after = await run(true);
      expect(before).toEqual({ ops: [{ fields: { amount: "candidate" } }] });
      expect(after).toEqual({ error: "not_found", reason: "row" });
    },
    T,
  );

  it(
    "a state entity whose revoke is in effect only by the deletion: not_found with it pending; once carried out a write is taken, and nothing deleted is read",
    async () => {
      // #10 a budget, 12 at home from 11-01; #13 revoked whole; #16 an amount from 12-05 to
      // 12-19, which has the entity there again. #16's words deleted (c = 19): the revoke stands
      // again. Before the execution the entity is gone with the pending deletion; after it, it is a
      // revoked one, and a write on a state table fills it (01-objects «The version mark ver», "A
      // row whose revoke is in effect only by the deletion").
      // Words, not digits: the log's hashes and IDs are random, and have any few digits at times.
      const text = "a small fortune from the fifth to the nineteenth";
      const deleted = /small fortune|nineteenth|2026-12-05|2026-12-19/;
      /** Everything the store's tables hold, a row each. */
      const stored = async () => {
        const out: string[] = [];
        for (const t of await rows(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
        ))
          for (const r of await rows(`SELECT to_jsonb(x)::text AS j FROM "${t["table_name"]}" x`))
            out.push(String(r["j"]));
        return out;
      };
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("state", [{ k: "revoke", by: 0 }]);
        const again = await wr({
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [
            {
              intent: "update",
              table: a.table,
              entity: a.id,
              ver: a.done[1]?.ver,
              valid_from: "2026-12-05",
              valid_to: "2026-12-19",
              set: { amount: "a small fortune" },
            },
          ],
        });
        expect([a.done.map((d) => d.seq), again.seq]).toEqual([[10, 13], 16]);
        const d = await deleteSaid(text);
        expect(d.seq).toBe(19);
        if (carry) await execute(d.deletion.id);
        return { a, id: d.deletion.id, answer: await writeWith(a, "v19.0", "amount") };
      };
      const before = await run(false);
      expect(before.answer).toEqual({ error: "not_found", reason: "entity" });
      expect(before.answer.goneWith).toEqual([before.id]);
      // There until it is carried out: the search below can find it.
      expect((await stored()).some((x) => deleted.test(x))).toBe(true);

      const { a, answer } = await run(true);
      expect(answer).toEqual({ ops: [{ fields: { amount: "applied" } }] });
      // The same write, kept, then everything a read, the version tables and the log give.
      await wr({
        sv: 1,
        evidence: [{ kind: "user_message", text: "31 from now on" }],
        ops: [
          {
            intent: "update",
            table: a.table,
            entity: a.id,
            ver: "v19.0",
            valid_from: "2027-01-01",
            set: { amount: "31" },
          },
        ],
      });
      const read = (await query(cur, ctx(READER), {
        table: a.table,
        entity: a.id,
        valid_during: ["2026-01-01", null],
      })) as Any;
      expect((read.rows as Any[]).map((r) => r.values)).toEqual([{ amount: "31", place: null }]);
      const held = [JSON.stringify(read), ...(await stored())];
      expect(held.some((x) => x.includes("2027-01-01"))).toBe(true);
      expect(held.filter((x) => deleted.test(x))).toEqual([]);
    },
    T,
  );

  it(
    "a premise on the ver before the stretch: an answer after the execution, not a thrown RangeError",
    async () => {
      // #10 a lunch, 12 at home; #13 the amount v1 (S), from #10. S deleted (c = 16, the amount 12
      // again): the stretch is [13, 16). A premise on #10's ver, which is outside it.
      const steps: Step[] = [{ k: "update", field: 0, stale: null, by: 0 }];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13]);
        const d = await deleteSaid((a.done[1] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[0]?.ver as string), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before).toEqual({ premise: { state: "current" }, c: 16 });
      // 02-integrity «A version seen inside a stretch an executed deletion erased»: current before may stay current or become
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
        await fresh([]);
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[2]?.ver as string), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      // 02-integrity «The validation of premises»: the version seen is the revoke itself, "nothing has changed
      // since"; 01-objects «The version mark ver»: a deletion listing a row revoked before and after it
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
        await fresh([]);
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16, 19, 22]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return { premise: await premiseOn(a, a.done[2]?.ver as string), c: d.seq as number };
      };
      const none = async () => {
        await fresh([]);
        const a = await history("timeless", steps);
        return premiseOn(a, a.done[2]?.ver as string);
      };
      const without = await none();
      const before = await run(false);
      const after = await run(true);
      // 02-integrity «A ver that has expired is not rejected»: revoked, live, revoked again with the values the same is a
      // value that changed and changed back, so current, the deletion not a change either way. After
      // the execution #16 lies in the stretch and #19, #22 changed the row after it: changed from c
      // (02-integrity «A version seen inside a stretch an executed deletion erased»), more conservative, never less.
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
      // (The numbers leave out the two events that register the connections.)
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
        const n = CONNECTIONS.length;
        expect(a.done.map((d) => d.seq - n)).toEqual([10, 13, 16, 19]);
        const d = await deleteSaid((a.done[2] as Done).text);
        if (carry) await execute(d.deletion.id);
        const premise = await premiseOn(a, a.done[1]?.ver as string);
        return { premise: { ...premise, since: Number(premise.since) - n }, c: d.seq - n };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before).toEqual({
        premise: { state: "changed", since: 19, reason: "update" },
        c: 22,
      });
      // 01-objects «The version mark ver»: a change inside the stretch is told from the event heads; its
      // values are read again at c, and the change is taken from there (02-integrity
      // «A version seen inside a stretch an executed deletion erased»): still changed, never current.
      expect(after).toEqual({ premise: { state: "changed", since: 22, reason: "deleted" }, c: 22 });
    },
    T,
  );

  it(
    "an entity revoked, refilled, the revoke's undo changing nothing, the insert's statement deleted: the refill's ver missed the deletion, before the execution and after it",
    async () => {
      // A state table. #10 an entity from 2026-11-01, 12 at home (S); #13 revoked; #16 the amount v2
      // from #13's ver (it lives again); #19 the undo of #13, which changes nothing (its receipt's
      // ver stays #16). S deleted (c = 22): the stretch is [10, 22). A write with #16's ver. The
      // deletion leaves the values as they were, so its outcome is `sources_changed` (09 §5.9); an
      // earlier version recorded it as `resegmented`, telling an item of no value apart from
      // nothing, and no history the operations reach gives `resegmented` with no cell moved. So the log an earlier
      // version wrote for this history is put in the stored state: its result target says
      // `resegmented`, and the entity has the deletion version apply records.
      const steps: Step[] = [
        { k: "revoke", by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "undo", by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("state", steps);
        expect(a.done.map((d) => [d.seq, d.ver])).toEqual([
          [10, "v10.0"],
          [13, "v13.0"],
          [16, "v16.0"],
          [19, "v16.0"],
        ]);
        const d = await deleteSaid((a.done[0] as Done).text);
        await s.store.write(async (tx) => {
          const body = (
            await tx.query<{ body: string }>(
              "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
              [d.seq],
            )
          ).rows[0]?.body as string;
          const changed = body.replace('"outcome":"sources_changed"', '"outcome":"resegmented"');
          expect(changed).not.toBe(body);
          await tx.query(
            "UPDATE log_content SET body = $2, checksum = decode($3, 'hex'), checksum_text = NULL WHERE seq = $1 AND path = 'results/0/target'",
            [d.seq, changed, createHash("sha256").update(changed).digest("hex")],
          );
          const t = JSON.parse(changed) as { table: string; entity: string };
          await tx.query(
            "INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)",
            [t.table, t.entity, d.seq],
          );
        });
        if (carry) await execute(d.deletion.id);
        return { write: await writeWith(a, "v16.0", "amount"), c: d.seq as number };
      };
      const before = await run(false);
      const after = await run(true);
      // 01-objects «The version mark ver»: the confirmation (outcome resegmented, as made) is a change of the entity,
      // judged by its metadata alone, the same before and after its execution; a write with #16's
      // ver missed it, though the confirmation opened no cell before: pending, it is L and the write
      // is judged; carried out, the write is refused (07-scope-v1 §3.4).
      expect(before).toEqual({ write: { ops: [{ fields: { amount: "applied+merged" } }] }, c: 22 });
      expect(after).toEqual({ write: { error: "internal", reason: "not_implemented" }, c: 22 });
    },
    T,
  );
  it(
    "a write that missed a deletion whose replay judged again an item it saw: judged while pending, refused once carried out",
    async () => {
      // Seed 20261206 of the property: a lunch added (#10); the amount corroborated (#13); the
      // amount updated with #10's version (#16). #10's words deleted (c 19): the replay judges #13
      // again (it now gives the amount). A write with #16's version missed the confirmation. While
      // the deletion is pending it is judged on the state the deletion leaves: the deletion changed
      // the place, not the amount, after its version, so applied (as the reference evaluator has
      // it). Once it is carried out, this version reads the row as written and refuses a write that
      // missed it (07-scope-v1 §3.4): more conservative, never less.
      const steps: Step[] = [
        { k: "corroborate", field: 0, by: 0 },
        { k: "update", field: 0, stale: 0, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return writeWith(a, "v16.0", "amount");
      };
      expect(await run(false)).toEqual({ ops: [{ fields: { amount: "applied+merged" } }] });
      expect(await run(true)).toEqual({ error: "internal", reason: "not_implemented" });
    },
    T,
  );

  it(
    "a revoked row's write with the revoke's version: revoked with the deletion pending, not_found once carried out",
    async () => {
      // The default seed of the property: a lunch added (#10); revoked (#13); the amount updated
      // (#16); the amount updated with #10's version, refused. #10's words deleted (c 20). A write
      // with the revoke's version: `revoked` while the deletion is pending; `not_found` once it is
      // carried out, no amount in effect being left (01-objects «The version mark ver», the
      // exception for such a row).
      const steps: Step[] = [
        { k: "revoke", by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "update", field: 0, stale: 0, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        // The last update, its version the deleted add's, is refused on the revoked row (`a.failed`).
        expect([a.done.map((d) => d.seq), a.failed]).toEqual([[10, 13, 16], 1]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return writeWith(a, "v13.0", "amount");
      };
      expect(await run(false)).toEqual({ error: "revoked" });
      expect(await run(true)).toEqual({ error: "not_found", reason: "row" });
    },
    T,
  );

  it(
    "a write after a deletion that made corroborations give the values: judged before the execution, refused after it, never a candidate",
    async () => {
      // Seed 10 of the property (state table): a budget entry added (#10); its amount corroborated
      // (#13); its note corroborated (#16). #10's words deleted (c 19): the replay judges #13 and
      // #16 again, and they give the amount and the note now. A write of the place with #10's
      // version: before the execution the version is current, and on the state the deletion
      // leaves the amount has a value: applied (as the reference evaluator has it; on the records
      // as written, without #13's restatement, it was refused for leaving the amount without a
      // value). After it, the version is not current and the write missed the
      // deletion and the re-judged writes, which this version does not judge as L once a deletion
      // is carried out: refused (07-scope-v1 §3.4), not taken as a candidate.
      const steps: Step[] = [
        { k: "corroborate", field: 0, by: 0 },
        { k: "corroborate", field: 1, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("state", steps);
        expect(a.done.map((d) => d.seq)).toEqual([10, 13, 16]);
        const d = await deleteSaid((a.done[0] as Done).text);
        if (carry) await execute(d.deletion.id);
        return writeWith(a, "v10.0", "place");
      };
      expect(await run(false)).toMatchObject({ ops: [{ fields: { place: "applied" } }] });
      expect(await run(true)).toEqual({ error: "internal", reason: "not_implemented" });
    },
    T,
  );
  it(
    "a write that missed deletions, one in record time the other erased: refused after the execution, not a candidate",
    async () => {
      // Seed 20261206 of the property (path 38:5:6:6:8:9:9:9:9:21:9:8:12:10): the place updated
      // with the add's version, the amount corroborated, updated, the update undone, corroborated
      // again. The add's words deleted (c 25), then the third write's (c 26), both carried out:
      // the first confirmation lies in the second's stretch [16, 26). A write of the amount with
      // v19 missed both. Before the execution it is judged (applied); after it, where the first
      // changed the value can no longer be told (its record time erased, or a block of its record
      // cleared), and the write is refused (07-scope-v1 §3.4), not taken as a candidate.
      const steps: Step[] = [
        { k: "update", field: 1, stale: 0, by: 0 },
        { k: "corroborate", field: 0, by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "undo", by: 0 },
        { k: "corroborate", field: 0, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("state", steps);
        const ds = [
          await deleteSaid((a.done[0] as Done).text),
          await deleteSaid((a.done[2] as Done).text),
        ];
        expect(ds.map((d) => Number(d.seq))).toEqual([25, 26]);
        if (carry) for (const d of ds) await execute(d.deletion.id);
        return writeWith(a, "v19.0", "amount");
      };
      expect(await run(false)).toEqual({ ops: [{ fields: { amount: "applied" } }] });
      expect(await run(true)).toEqual({ error: "internal", reason: "not_implemented" });
    },
    T,
  );
});

describe("two deletions on a row, the first only swapping a giver, inside the second's stretch", () => {
  for (const kind of ["timeless", "event", "state"] as const)
    it(
      `${kind}: a write and a premise with the first confirmation's ver answer the same before and after both run`,
      async () => {
        // The row added (#10); the amount v1 (S1, #13); the amount corroborated (S2, #16). S1
        // deleted (c1: the amount still given by S2, sources_changed, a cell opened: a version),
        // then S2 (c2: the amount back, a change). Both confirmed, then both carried out: c1 lies
        // in the second stretch. 01-objects «The version mark ver»: a deletion in a stretch whose results
        // list the row is one of its versions, whatever the outcome.
        const steps: Step[] = [
          { k: "update", field: 0, stale: null, by: 0 },
          { k: "corroborate", field: 0, by: 0 },
        ];
        const run = async (carry: boolean) => {
          await fresh([]);
          const a = await history(kind, steps);
          expect(a.done).toHaveLength(3);
          const ds = [
            await deleteSaid((a.done[1] as Done).text),
            await deleteSaid((a.done[2] as Done).text),
          ];
          if (carry) for (const d of ds) await execute(d.deletion.id);
          const [c1, c2] = ds.map((d) => Number(d.seq)) as [number, number];
          return {
            c2,
            write: await writeWith(a, `v${c1}.0`, "amount"),
            premise: await premiseOn(a, `v${c1}.0`),
          };
        };
        const before = await run(false);
        const after = await run(true);
        // Pending, the second confirmation is L of a write with the first's ver: a candidate;
        // carried out, the write that missed it is refused (07-scope-v1 §3.4).
        expect(before).toEqual({
          c2: before.c2,
          write: { ops: [{ fields: { amount: "candidate" } }] },
          premise: { state: "changed", since: before.c2, reason: "deleted" },
        });
        expect(after).toEqual({
          ...before,
          write: { error: "internal", reason: "not_implemented" },
        });
      },
      T,
    );

  it(
    "a confirmation listing a revoked row as sources_changed: a version before (it opened a cell), and after inside the second stretch",
    async () => {
      // A lunch added (S0, #10); the amount v1 (S1, #13); its place corroborated by another writer
      // (S2, #16); revoked (#19). S0 deleted (c1: the row revoked before and after, listed as
      // sources_changed; `apply` posts it from the source table, so c1 opens a cell and is a
      // version), then S2 (its stretch from #16 covers c1). Both confirmed, then both carried out.
      // A confirmation listing the row as sources_changed with no cell of it was not found.
      const steps: Step[] = [
        { k: "update", field: 0, stale: null, by: 0 },
        { k: "corroborate", field: 1, by: 1 },
        { k: "revoke", by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh();
        const a = await history("timeless", steps);
        expect(a.done).toHaveLength(4);
        const ds = [
          await deleteSaid((a.done[0] as Done).text),
          await deleteSaid((a.done[2] as Done).text),
        ];
        if (carry) for (const d of ds) await execute(d.deletion.id);
        const outcomes = await rows(
          `SELECT seq, body FROM log_content WHERE path LIKE 'results/%/target' ORDER BY seq`,
        );
        return {
          c1: Number(ds[0].seq),
          outcomes: outcomes.map((x) => JSON.parse(x["body"] as string).outcome),
          // A premise on the revoked row judges its ver as a write would (02-integrity «The validation of premises»:
          // a revoked target is written as usual); an update of it is refused as not found.
          premise: await premiseOn(a, `v${ds[0].seq}.0`),
          stretches: (await rows("SELECT rec_to FROM erased_stretches")).length,
        };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before.outcomes[0]).toBe("sources_changed");
      expect(before.premise).toEqual({ state: "current" });
      // 01-objects «The version mark ver»: a deletion in a stretch whose results list the row is one of its
      // versions, whatever the outcome; nothing changed the row after it.
      expect(after.stretches).toBe(2);
      expect(after.premise).toEqual(before.premise);
    },
    T,
  );
});

describe("exception one, a deletion: listing the row as sources_changed with no cell of it", () => {
  it(
    "not the row's version before the execution, one after it, inside a later deletion's stretch",
    async () => {
      // Seed 4's counterexample. A lunch added (S0, #10); its place v0 from #10's ver (#13); the
      // amount v1 from #10's ver (#16, against #13: a candidate or merged); the amount v2 (#19).
      // S0 and #13's statement deleted, both confirmed, then both carried out: the first
      // confirmation c1 lists the row as sources_changed and opens no cell, the second's stretch
      // covers it.
      const steps: Step[] = [
        { k: "update", field: 1, stale: 0, by: 0 },
        { k: "update", field: 0, stale: 0, by: 0 },
        { k: "update", field: 0, stale: null, by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        const ds = [
          await deleteSaid((a.done[0] as Done).text),
          await deleteSaid((a.done[1] as Done).text),
        ];
        if (carry) for (const d of ds) await execute(d.deletion.id);
        const c1 = Number(ds[0].seq);
        const outcomes = await rows(
          `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
          [c1],
        );
        return {
          c1,
          outcomes: outcomes.map((x) => JSON.parse(x["body"] as string).outcome),
          stretches: (await rows("SELECT rec_to FROM erased_stretches")).length,
          write: await writeWith(a, `v${c1}.0`, "amount"),
        };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before.outcomes).toEqual(["sources_changed"]);
      expect(before.write).toEqual({ error: "invalid_argument", reason: "not_this_target" });
      // 01-objects «The version mark ver», exception one: a version of the row after the execution.
      expect(after.stretches).toBe(2);
      expect(after.write.reason).not.toBe("not_this_target");
    },
    T,
  );
});

describe("a deletion that touched a revoked row without listing it, inside a later stretch", () => {
  it(
    "a version before the execution (its cell) and after it (it touched the row): the same answer",
    async () => {
      // The default seed's counterexample. A lunch added (#10); the amount v1 (S1, #13); the
      // amount corroborated (S2, #16); revoked (#19). S1 and S2 deleted, both confirmed, then both
      // carried out: the first confirmation c1 touches the row (S1's blocks) but does not list it
      // (revoked before and after, a giver swapped), and opens a cell; the second's stretch covers
      // it.
      const steps: Step[] = [
        { k: "update", field: 0, stale: 0, by: 0 },
        { k: "corroborate", field: 0, by: 0 },
        { k: "revoke", by: 0 },
      ];
      const run = async (carry: boolean) => {
        await fresh([]);
        const a = await history("timeless", steps);
        const ds = [
          await deleteSaid((a.done[1] as Done).text),
          await deleteSaid((a.done[2] as Done).text),
        ];
        if (carry) for (const d of ds) await execute(d.deletion.id);
        const c1 = Number(ds[0].seq);
        return {
          listed: (
            await rows(
              `SELECT 1 FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
              [c1],
            )
          ).length,
          write: await writeWith(a, `v${c1}.0`, "amount"),
        };
      };
      const before = await run(false);
      const after = await run(true);
      expect(before.listed).toBe(0);
      expect(before.write).toEqual({ error: "revoked" });
      // 01-objects «The version mark ver»: a deletion in the stretch that touched the row is one of its
      // versions.
      expect(after).toEqual(before);
    },
    T,
  );
});

// Last in the file, after every case: the comparison of the rows as the log last gave them with
// storage ran on rows, not on none (a check of zero rows passes as well). The floor is about a
// quarter of what the default seed compares, for other seeds and run counts.
it("the rows as given were compared with storage on enough rows", () => {
  expect(asGivenSeen.rows).toBeGreaterThanOrEqual(400);
  // Rows pending deletions touch whose replay answers, held to the reading as given.
  expect(asGivenSeen.replayed).toBeGreaterThan(0);
});
