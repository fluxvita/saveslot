// A write to a row a carried-out deletion touched, judged on the row as the log last gave it
// (09-event-format §5.7; 07-scope-v1 §3.4), with the features the write path reads besides the
// row's own items: field groups, `other_writer`, external keys, premises, a schema switch after the
// execution, a restore after it, and an import of a tenant holding it. Each history twice: without
// the write whose words are deleted (the control), and with it, its deletion carried out; the write
// probed after that is judged (the guard on a touched row never refuses), its answer and the rows
// stored after it those of the control, and every row a deletion lists held to storage after each
// step. Fictional names and values.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  importIntoStaging,
  newImportId,
  policySet,
  previewDeletion,
  query,
  readEvents,
  readTail,
  resolve,
  restoreTenant,
  runImport,
  schemaDraft,
  type TenantStore,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { expectAsGiven, expectNoGuard } from "./testing/as-given.fixture.ts";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const TARGET = `tn_${"9".repeat(26)}`;
const U1 = `u_${"1".repeat(26)}`;
const U2 = `ci_${"6".repeat(26)}`;
// Connections: `undo_revoke_others` is about one principal undoing another's values.
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;
/** When a deletion is carried out, and later when a restore or an export runs. */
const EXECUTED_AT = "2026-11-12T09:00:00.000Z";
const LATER = "2026-11-12T10:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let live: ReusableStore;
let put: ReusableStore;
/** Storages opened for one import each (`openFresh`), closed and removed at the end. */
const freshStores: TenantStore[] = [];
const freshRoots: string[] = [];
async function openFresh(name: string): Promise<TenantStore> {
  const root = mkdtempSync(join(tmpdir(), `saveslot-write-as-given-features-${name}-`));
  freshRoots.push(root);
  const store = await testBackend().open(
    { kind: "pglite", dir: join(root, "tenant") },
    { create: true },
  );
  freshStores.push(store);
  return store;
}
/** The store and tenant the helpers act on: the live one, or the one a restore or import made. */
let cur: TenantStore;
let tenant = TENANT;
let minute = 0;
let hour = 8;
let day = 10;
let dir: string;
const ctx = (actor = U1) => {
  if (++minute > 59) {
    minute = 0;
    hour++;
  }
  return createOpsContext({
    tenant,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
};

beforeAll(async () => {
  live = await openReusable("saveslot-write-as-given-features-");
  put = await openReusable("saveslot-write-as-given-features-put-");
}, T);
afterAll(async () => {
  await live?.close();
  await put?.close();
  await Promise.allSettled(freshStores.map((x) => x.close()));
  for (const root of freshRoots) rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-as-given-features-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

const STATE = { type: "state", granularity: "date" };
/** A state table whose `c` and `n` form one conflict unit. */
const GROUPED = {
  name: "plans",
  kind: "base",
  description: "plans",
  time: STATE,
  fields: [
    { name: "a", type: "text", required: true, description: "a" },
    { name: "c", type: "text", description: "c" },
    { name: "n", type: "integer", description: "n" },
  ],
  together: [["c", "n"]],
};
const PLANS = {
  name: "plans",
  kind: "base",
  description: "plans",
  time: STATE,
  fields: [
    { name: "a", type: "text", required: true, description: "a" },
    { name: "c", type: "text", description: "c" },
  ],
};
const TASKS = {
  name: "tasks",
  kind: "base",
  description: "tasks",
  time: { type: "none" },
  fields: [{ name: "title", type: "text", required: true, description: "title" }],
};
const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [
    { name: "title", type: "text", required: true, description: "what" },
    { name: "body", type: "text", description: "more" },
  ],
};
/** Timeless, keyed by (origin, external_id); `energy` and `note` in one conflict unit. */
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
const STATE_TABLES = new Set(["plans"]);

interface Doc {
  readonly slot: string;
  readonly tables: readonly Any[];
}

async function setup(doc: Doc, policy: boolean) {
  const anchor: AnchorStore = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(cur, ctx());
  await registerActors(cur, [A, B, C, U2]);
  await schemaDraft(cur, ctx(), {
    document: { slot: doc.slot, base_version: null, timezone: "UTC", tables: doc.tables },
  });
  if (policy) await policySet(cur, ctx(), { slot: doc.slot, undo_revoke_others: "user_confirms" });
  let n = 0;
  const h = {
    anchor,
    /** The schema version the writes name. */
    sv: 1,
    w: (ops: Any[], text: string, actor = U1): Promise<Any> =>
      write(cur, ctx(actor), {
        sv: h.sv,
        evidence: [{ kind: "user_message", text }],
        ops,
        idempotency_key: `k${++n}`,
      }),
    /** Confirms the deletion of the words `text`: its ID. */
    del: async (text: string) => {
      const src = (
        await cur.read((tx) =>
          tx.query<{ source_id: string }>(
            "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
            [`%${text}%`],
          ),
        )
      ).rows[0]?.source_id as string;
      expect(src).toBeDefined();
      const { binding } = await previewDeletion(cur, { sources: [src] });
      const d = (await confirmDeletion(cur, anchor, ctx(), {
        binding,
        handle: `dc_${text.replaceAll(" ", "_")}`,
      })) as Any;
      await expectAsGiven(cur, "after a confirmation");
      return d.deletion.id as string;
    },
    execute: async (id: string) => {
      await executeDeletion(cur, anchor, {
        tenant: tenant as never,
        id,
        now: EXECUTED_AT as never,
      });
      await expectAsGiven(cur, "after an execution");
    },
    rowsOf: async (table: string): Promise<Any[]> =>
      (
        (await query(cur, ctx(), {
          table,
          ...(STATE_TABLES.has(table) ? { valid_during: ["2026-01-01", "2028-01-01"] } : {}),
        } as never)) as Any
      ).rows,
    ver: async (table: string, id: string) =>
      (await h.rowsOf(table)).find((x: Any) => (x.entity ?? x.row) === id)?.ver as string,
    shown: async (table: string, id: string) =>
      (await h.rowsOf(table))
        .filter((x: Any) => (x.entity ?? x.row) === id)
        .map((x: Any) => [x.valid_from ?? null, x.valid_to ?? null, x.values]),
  };
  return h;
}
type H = Awaited<ReturnType<typeof setup>>;

/** A write's answer without what differs between histories by construction (IDs, versions, seqs). */
const attempt = async (f: () => Promise<Any>): Promise<Any> => {
  try {
    const r = await f();
    const w = r.write ?? r;
    return {
      status: w.status,
      ops: (w.ops ?? []).map((o: Any) => ({
        ...(o.outcome !== undefined ? { outcome: o.outcome } : {}),
        ...(o.premises !== undefined
          ? {
              premises: o.premises.map((p: Any) => ({
                fields: p.fields,
                state: p.state,
                reason: p.reason,
              })),
            }
          : {}),
        fields: Object.fromEntries(
          Object.entries(o.fields ?? {}).map(([k, v]) => [
            k,
            (Array.isArray(v) ? v : [v]).map((x: Any) => ({
              result: x.result,
              ...(x.after !== undefined ? { after: x.after } : {}),
              ...(x.valid !== undefined ? { valid: x.valid } : {}),
            })),
          ]),
        ),
      })),
      pending: (w.pending ?? []).map((p: Any) => p.reason ?? p.cause ?? p.kind),
      warnings: (w.warnings ?? []).map((x: Any) => x.code),
    };
  } catch (e) {
    expectNoGuard(e);
    const x = e as Any;
    return {
      code: x.code,
      kind: x.detail?.kind,
      reason: x.detail?.reason,
      message: String(x.message),
    };
  }
};

const up = (
  table: string,
  id: string,
  ver: string | undefined,
  set: Any,
  from?: string,
  to?: string,
) => ({
  intent: "update",
  table,
  ...(STATE_TABLES.has(table) ? { entity: id } : { row: id }),
  ...(ver !== undefined ? { ver } : {}),
  set,
  ...(from !== undefined ? { valid_from: from } : {}),
  ...(to !== undefined ? { valid_to: to } : {}),
});
const idOf = (r: Any) => (r.ops[0].target.entity ?? r.ops[0].target.row) as string;

type Refs = { id: string } & Record<string, Any>;
interface Case {
  readonly doc: Doc;
  readonly policy?: boolean;
  /** The table of the row shown after the probe. */
  readonly table: string;
  /** The words deleted. */
  readonly deleted: string;
  /** Builds the history; `skip` leaves out the write whose words are deleted. */
  readonly build: (h: H, skip: boolean) => Promise<Refs>;
  /** Between the confirmation (executed only) and the execution, in both histories. */
  readonly beforeExecute?: (h: H, r: Refs) => Promise<void>;
  /** After the execution, in both histories: a write again, a switch, a restore, an import. */
  readonly after?: (h: H, r: Refs) => Promise<void>;
  readonly probe: (h: H, r: Refs) => Promise<Any>;
}

type Mode = "control" | "executed";
const run = async (c: Case) => {
  const out = {} as Record<Mode, { answer: Any; after: Any }>;
  for (const mode of ["control", "executed"] as Mode[]) {
    await Promise.all([live.reset(), put.reset()]);
    cur = live.store;
    tenant = TENANT;
    minute = 0;
    hour = 8;
    day = 10;
    rmSync(join(dir, "anchor.json"), { force: true });
    rmSync(join(dir, "target-anchor.json"), { force: true });
    const h = await setup(c.doc, c.policy === true);
    const refs = await c.build(h, mode === "control");
    const d = mode === "executed" ? await h.del(c.deleted) : undefined;
    await c.beforeExecute?.(h, refs);
    if (d !== undefined) await h.execute(d);
    // What follows the execution, in both histories, on a clock past it and past a restore or an
    // export.
    day = 13;
    hour = 8;
    minute = 0;
    if (c.after !== undefined) {
      await c.after(h, refs);
      await expectAsGiven(cur, `after the steps after the execution (${mode})`);
    }
    const answer = await attempt(() => c.probe(h, refs));
    await expectAsGiven(cur, `after the probe (${mode})`);
    out[mode] = { answer, after: await h.shown(c.table, refs.id) };
  }
  return out;
};

/** The write after the execution judged (not refused), and as without the deleted write. */
const asControl = async (c: Case) => {
  const r = await run(c);
  expect(r.executed.answer.code, JSON.stringify(r.executed.answer)).toBeUndefined();
  expect(r.executed).toEqual(r.control);
  return r;
};

// --- Restore and import: the tenant made again in another store. ---

/** The log of `cur` as a backup takes it now. */
const backup = async () => {
  const upto = (await cur.read((tx) => readTail(tx)))?.seq ?? 0;
  return cur.read(async (tx) => ({
    upto,
    events: (await tx.query("SELECT * FROM log_events WHERE seq <= $1 ORDER BY seq", [upto])).rows,
    content: (
      await tx.query("SELECT * FROM log_content WHERE seq <= $1 ORDER BY seq, path", [upto])
    ).rows,
  }));
};
type Backup = Awaited<ReturnType<typeof backup>>;

/** The tenant put back from `taken` into the second store and restored there (restoreTenant). */
async function restoredFrom(h: H, taken: Backup) {
  const liveEnd = (await cur.read((tx) => readTail(tx)))?.seq ?? 0;
  await put.reset();
  await put.store.write(async (tx) => {
    await insertRows(tx, "log_events", taken.events);
    await insertRows(tx, "log_content", taken.content);
    await applyEvents(tx, await readEvents(tx, 1, taken.upto));
  });
  await h.anchor.advanceHighWater(tenant as never, liveEnd);
  await restoreTenant({
    store: put.store,
    anchor: h.anchor,
    tenant: tenant as never,
    now: LATER as never,
  });
  cur = put.store;
}

/** `cur` exported (pending content as placeholders) and imported into an empty tenant. */
async function imported() {
  const lines: string[] = [];
  await cur.read((tx) =>
    writeExport(tx, { exportedAt: LATER as never, includePendingDeletion: false }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  tenant = TARGET;
  // A fresh target and staging storage for each import, as import-deletions.test.ts opens them: an
  // import seals its target (PostgreSQL), which a storage reused across cases would keep.
  const targetStore = await openFresh("target");
  const stagingStore = await openFresh("staging");
  await createTenant(targetStore, ctx());
  const anchor = openFileAnchorStore(join(dir, "target-anchor.json"));
  await anchor.advanceHighWater(TARGET as never, 1);
  const staged = await importIntoStaging({ staging: stagingStore, body: bodyOf(lines, 999) });
  const ev = await appendImportEvent(stagingStore, {
    user: U1 as never,
    tenant: TARGET as never,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: "2026-11-12T10:30:00.000Z" as never,
  });
  const r = await runImport({
    target: targetStore,
    anchor,
    tenant: TARGET as never,
    importId: newImportId(),
    staging: stagingStore,
    importSeq: ev.seq,
    importedUpto: ev.importedUpto,
    swap: async () => stagingStore,
  });
  expect(r).toMatchObject({ finished: true });
  cur = stagingStore;
}

// --- The histories. ---

/** 1. Field groups: an entity whose `c` and `n` are one unit; a deletion erased a write of both. */
const grouped = (extra: Partial<Case> = {}): Case => ({
  doc: { slot: "ledger", tables: [GROUPED] },
  table: "plans",
  deleted: "G02",
  build: async (h, skip) => {
    const r = await h.w(
      [
        {
          intent: "insert",
          table: "plans",
          set: { a: "1", c: "x", n: 1 },
          valid_from: "2026-10-01",
        },
      ],
      "G01 all",
    );
    const id = idOf(r);
    const v0 = r.ops[0].ver as string;
    if (!skip) await h.w([up("plans", id, v0, { c: "y", n: 2 }, "2026-10-10")], "G02 both");
    // Another principal on the unit, from the version before the deleted write.
    await h.w([up("plans", id, v0, { c: "z", n: 3 }, "2026-10-10", "2026-10-20")], "G03 both", U2);
    return { id, v0 };
  },
  probe: async (h, r) =>
    h.w(
      [up("plans", r.id, await h.ver("plans", r.id), { n: 5 }, "2026-10-12", "2026-10-14")],
      "P n",
    ),
  ...extra,
});

/** 2. other_writer: a note of A's that B and C also wrote, the policy `user_confirms`. */
const others = (deletedIsB: boolean, extra: Partial<Case> = {}): Case => ({
  doc: { slot: "home", tables: [NOTES] },
  policy: true,
  table: "notes",
  deleted: deletedIsB ? "OB2" : "OC2",
  build: async (h, skip) => {
    const a = await h.w([{ intent: "insert", table: "notes", set: { title: "plan" } }], "OA1", A);
    const id = idOf(a);
    const v = a.ops[0].ver as string;
    let b: Any;
    // The writes after the deleted one read the version before it: with it, they meet it on
    // `body`; without it (and once its deletion is carried out, restated), they do not.
    if (deletedIsB) {
      if (!skip) b = await h.w([up("notes", id, v, { body: "final" })], "OB2 body", B);
      await h.w([up("notes", id, v, { body: "mine", title: "plan 2" })], "OA3 mine", A);
    } else {
      if (!skip) await h.w([up("notes", id, v, { body: "draft" })], "OC2 body", C);
      b = await h.w([up("notes", id, v, { body: "final" })], "OB3 body", B);
    }
    return { id, b: b?.seq };
  },
  probe: async (h, r) =>
    h.w(
      [{ intent: "revoke", table: "notes", row: r.id, ver: await h.ver("notes", r.id) }],
      "P revoke",
      A,
    ),
  ...extra,
});

/**
 * 3. External keys. This version refuses a deletion on a table with an external key as a whole
 * (`refuseRowShapes`, kind `external_key`), and adding a key to a table written
 * (`add_external_key`, not in this version): no row of a keyed table is ever touched by a deletion.
 * So the touched entity is in `plans`, and the keyed table `meals` beside it in the slot; a request
 * after the execution writes by key and to the touched entity.
 */
const byKey = (id: string, set: Any) => ({
  intent: "update",
  table: "meals",
  external_key: { origin: "band_app", external_id: id },
  set,
});
const keyed = (extra: Partial<Case> = {}): Case => ({
  doc: { slot: "food", tables: [PLANS, MEALS] },
  table: "plans",
  deleted: "X02",
  build: async (h, skip) => {
    const r = await h.w(
      [{ intent: "insert", table: "plans", set: { a: "1" }, valid_from: "2026-10-01" }],
      "X01 a",
    );
    const id = idOf(r);
    const v0 = r.ops[0].ver as string;
    await h.w([byKey("m-1", { energy: 600, rating: 3 })], "X01 by key");
    if (!skip) await h.w([up("plans", id, v0, { c: "3" }, "2026-10-10")], "X02 c three");
    await h.w([up("plans", id, v0, { c: "4" }, "2026-10-10", "2026-10-20")], "X03 c four");
    return { id };
  },
  probe: async (h, r) =>
    h.w(
      [
        byKey("m-1", { energy: 650, rating: 3 }),
        byKey("m-2", { energy: 300 }),
        up("plans", r.id, await h.ver("plans", r.id), { c: "8" }, "2026-10-05"),
      ],
      "P by key and plan",
    ),
  ...extra,
});

/** 4. Premises: an entity whose `c` a deleted write changed; a task resting on it. */
const premised = (extra: Partial<Case> = {}): Case => ({
  doc: { slot: "ledger", tables: [PLANS, TASKS] },
  table: "plans",
  deleted: "R02",
  build: async (h, skip) => {
    const r = await h.w(
      [{ intent: "insert", table: "plans", set: { a: "1" }, valid_from: "2026-10-01" }],
      "R01 a",
    );
    const id = idOf(r);
    const v0 = r.ops[0].ver as string;
    if (!skip) await h.w([up("plans", id, v0, { c: "3" }, "2026-10-10")], "R02 c three");
    // From the version before the deleted write: restated by the deletion.
    await h.w([up("plans", id, v0, { c: "4" }, "2026-10-10", "2026-10-20")], "R03 c four");
    await h.w([up("plans", id, await h.ver("plans", id), { a: "2" }, "2026-10-25")], "R04 a two");
    const other = await h.w(
      [{ intent: "insert", table: "plans", set: { a: "9" }, valid_from: "2026-10-01" }],
      "R05 other",
    );
    return { id, v0, other: idOf(other), otherVer: other.ops[0].ver };
  },
  // From the version before the deleted write, on `c`: as without it, `c` has not changed since.
  probe: (h, r) =>
    h.w(
      [
        {
          intent: "insert",
          table: "tasks",
          set: { title: "t" },
          premises: [{ table: "plans", entity: r.id, ver: r["v0"], fields: ["c"] }],
        },
      ],
      "P premise",
    ),
  ...extra,
});

/** 5. A schema switch: `plans` given a field `m`, then a write in the new version. */
const switched = async (h: H) => {
  const draft = (await schemaDraft(cur, ctx(), {
    document: {
      slot: "ledger",
      base_version: 1,
      timezone: "UTC",
      tables: [
        { ...PLANS, fields: [...PLANS.fields, { name: "m", type: "text", description: "m" }] },
      ],
    },
  })) as Any;
  if (draft.outcome === "pending")
    await resolve(cur, ctx(), {
      id: draft.item.id,
      decision: "confirm",
      item_ver: draft.item.item_ver,
    } as never);
  h.sv = 2;
};
const plain = (extra: Partial<Case> = {}): Case => ({
  doc: { slot: "ledger", tables: [PLANS] },
  table: "plans",
  deleted: "S02",
  build: async (h, skip) => {
    const r = await h.w(
      [{ intent: "insert", table: "plans", set: { a: "1" }, valid_from: "2026-10-01" }],
      "S01 a",
    );
    const id = idOf(r);
    const v0 = r.ops[0].ver as string;
    if (!skip) await h.w([up("plans", id, v0, { c: "3" }, "2026-10-10")], "S02 c three");
    await h.w([up("plans", id, v0, { c: "4" }, "2026-10-10", "2026-10-20")], "S03 c four");
    return { id };
  },
  probe: async (h, r) =>
    h.w([up("plans", r.id, await h.ver("plans", r.id), { c: "8" }, "2026-10-05")], "P open"),
  ...extra,
});

// --- The cases. ---

it(
  "field groups: a unit written by another principal from before the deleted write; a part of the unit written after",
  async () => {
    const r = await asControl(grouped());
    expect(r.executed.answer.ops[0].fields.n).toBeDefined();
  },
  T,
);

it(
  "field groups: the whole unit written after, open-ended over the stretch the deletion erased",
  async () => {
    await asControl(
      grouped({
        probe: async (h, r) =>
          h.w(
            [up("plans", r.id, await h.ver("plans", r.id), { c: "w", n: 6 }, "2026-10-05")],
            "P both",
          ),
      }),
    );
  },
  T,
);

it(
  "field groups: written again after the execution, then another principal on the unit from the version it read then",
  async () => {
    await asControl(
      grouped({
        after: async (h, r) => {
          r["v1"] = await h.ver("plans", r.id);
          await h.w([up("plans", r.id, r["v1"], { n: 7 }, "2026-10-25")], "G05 n again");
        },
        probe: (h, r) =>
          h.w([up("plans", r.id, r["v1"], { c: "q", n: 9 }, "2026-10-15")], "P stale unit", U2),
      }),
    );
  },
  T,
);

it(
  "field groups: a write from the version before the deletion, after its execution, is refused (07-scope-v1 §3.4)",
  async () => {
    // A `ver` seen before a deletion that changed the row, carried out since: judging the missed
    // deletion as L is not in this version; the op is refused `not_implemented`
    // (`executed_deletion_on_row`, on `ver`), not by the guard on a touched row. The control,
    // with no deletion, judges it.
    const r = await run(
      grouped({
        probe: (h, r) =>
          h.w([up("plans", r.id, r["v0"], { c: "q", n: 9 }, "2026-10-15")], "P stale unit", U2),
      }),
    );
    expect(r.control.answer.code).toBeUndefined();
    expect(r.executed.answer).toMatchObject({
      code: "internal",
      reason: "not_implemented",
      kind: "executed_deletion_on_row",
    });
    // Nothing written by the refused op.
    const before = await run(grouped({ probe: async () => undefined }));
    expect(r.executed.after).toEqual(before.executed.after);
  },
  T,
);

it(
  "other_writer: a third writer's words deleted; A's revoke still awaits for B's value",
  async () => {
    const r = await asControl(others(false));
    expect(r.executed.answer.pending).toEqual(["other_writer"]);
  },
  T,
);

it(
  "other_writer: a third writer's words deleted; A undoes B's write",
  async () => {
    const r = await asControl(
      others(false, {
        probe: async (h, x) =>
          h.w(
            [
              {
                table: "notes",
                row: x.id,
                ver: await h.ver("notes", x.id),
                revert: { undo: x["b"] },
              },
            ],
            "P undo",
            A,
          ),
      }),
    );
    expect(r.executed.answer.pending).toEqual(["other_writer"]);
  },
  T,
);

it(
  "other_writer: the other writer's words deleted; A's revoke removes only A's values",
  async () => {
    const r = await asControl(others(true));
    expect(r.executed.answer.pending).toEqual([]);
  },
  T,
);

it(
  "other_writer: the other writer's words deleted, B writes the row again; A's revoke awaits",
  async () => {
    const r = await asControl(
      others(true, {
        after: async (h, x) => {
          await h.w([up("notes", x.id, await h.ver("notes", x.id), { body: "late" })], "OB5", B);
        },
      }),
    );
    expect(r.executed.answer.pending).toEqual(["other_writer"]);
  },
  T,
);

it(
  "external key: a deletion of words written on a keyed table is refused whole, nothing recorded",
  async () => {
    await Promise.all([live.reset(), put.reset()]);
    cur = live.store;
    tenant = TENANT;
    rmSync(join(dir, "anchor.json"), { force: true });
    const h = await setup({ slot: "food", tables: [MEALS] }, false);
    const r = await h.w([byKey("m-1", { energy: 600, rating: 3 })], "Y01 by key");
    await h.w([up("meals", idOf(r), r.ops[0].ver, { energy: 500, note: "half" })], "Y02 user");
    const end = async () => (await cur.read((tx) => readTail(tx)))?.seq;
    const at = await end();
    expect(await attempt(() => h.del("Y02 user"))).toMatchObject({
      code: "internal",
      reason: "not_implemented",
      kind: "external_key",
    });
    expect(await end()).toBe(at);
    await expectAsGiven(cur, "after a refused deletion");
  },
  T,
);

it(
  "external key: a request by key and to the touched entity after the execution",
  async () => {
    const r = await asControl(keyed());
    expect(r.executed.answer.ops.map((o: Any) => o.outcome)).toEqual([
      "updated",
      "created",
      undefined,
    ]);
  },
  T,
);

it(
  "external key: the touched entity and a keyed row written again after the execution, then both again",
  async () => {
    await asControl(
      keyed({
        after: async (h, x) => {
          await h.w(
            [
              byKey("m-1", { energy: 610 }),
              up("plans", x.id, await h.ver("plans", x.id), { c: "5" }, "2026-10-12", "2026-10-14"),
            ],
            "X05 again",
          );
        },
      }),
    );
  },
  T,
);

it(
  "premises: declared on the touched entity from the version before the deleted write",
  async () => {
    const r = await asControl(premised());
    expect(r.executed.answer.ops[0].premises).toEqual([
      { fields: ["c"], state: "current", reason: undefined },
    ]);
  },
  T,
);

it(
  "premises: declared on the whole touched entity, from the version before the deleted write",
  async () => {
    const r = await run(
      premised({
        probe: (h, r) =>
          h.w(
            [
              {
                intent: "insert",
                table: "tasks",
                set: { title: "t" },
                premises: [{ table: "plans", entity: r.id, ver: r["v0"] }],
              },
            ],
            "P premise whole",
          ),
      }),
    );
    expect(r.executed.answer.code).toBeUndefined();
    // 02-integrity-and-records «A version seen inside a stretch an executed deletion erased»: a
    // version seen before the stretch, the row changed inside it (R03): after the execution its
    // reason is `deleted` (since c), where the control says `plan_changed`. All else as the control.
    expect(r.control.answer.ops[0].premises).toEqual([
      { fields: undefined, state: "changed", reason: "plan_changed" },
    ]);
    expect(r.executed.answer.ops[0].premises).toEqual([
      { fields: undefined, state: "changed", reason: "deleted" },
    ]);
    r.executed.answer.ops[0].premises[0].reason = "plan_changed";
    expect(r.executed).toEqual(r.control);
  },
  T,
);

it(
  "premises: the touched entity written, declaring a premise on another",
  async () => {
    await asControl(
      premised({
        probe: async (h, r) =>
          h.w(
            [
              {
                ...up("plans", r.id, await h.ver("plans", r.id), { c: "5" }, "2026-10-12"),
                premises: [{ table: "plans", entity: r["other"], ver: r["otherVer"] }],
              },
            ],
            "P dependent",
          ),
      }),
    );
  },
  T,
);

it(
  "premises: `c` written again after the execution; the premise from the first version changed",
  async () => {
    const r = await asControl(
      premised({
        after: async (h, x) => {
          await h.w(
            [up("plans", x.id, await h.ver("plans", x.id), { c: "6" }, "2026-10-25")],
            "R05 c six",
          );
        },
      }),
    );
    expect(r.executed.answer.ops[0].premises[0].state).toBe("changed");
  },
  T,
);

it(
  "schema switch after the execution: a write in the new version on the touched entity",
  async () => {
    await asControl(
      plain({
        after: (h) => switched(h),
        probe: async (h, r) =>
          h.w(
            [up("plans", r.id, await h.ver("plans", r.id), { c: "8", m: "x" }, "2026-10-05")],
            "P v2",
          ),
      }),
    );
  },
  T,
);

it(
  "schema switch after the execution: the touched entity written again, then a write in the old version",
  async () => {
    await asControl(
      plain({
        after: async (h, r) => {
          await switched(h);
          await h.w(
            [up("plans", r.id, await h.ver("plans", r.id), { m: "y" }, "2026-10-12")],
            "S05 m",
          );
          h.sv = 1;
        },
      }),
    );
  },
  T,
);

it(
  "schema switch between the confirmation and the execution: a write in the new version",
  async () => {
    await asControl(
      plain({
        beforeExecute: (h) => switched(h),
        probe: async (h, r) =>
          h.w(
            [up("plans", r.id, await h.ver("plans", r.id), { c: "8", m: "x" }, "2026-10-05")],
            "P v2",
          ),
      }),
    );
  },
  T,
);

it(
  "restore after the execution, from a backup taken after it: a write on the touched entity",
  async () => {
    await asControl(
      plain({
        after: async (h) => restoredFrom(h, await backup()),
      }),
    );
  },
  T,
);

it(
  "restore after the execution, from a backup taken while it was pending: the tombstone backfilled, then a write",
  async () => {
    let taken: Backup | undefined;
    await asControl(
      plain({
        beforeExecute: async () => {
          taken = await backup();
        },
        after: async (h) => restoredFrom(h, taken as Backup),
      }),
    );
  },
  T,
);

it(
  "import of a tenant holding the carried-out deletion: a write on the touched entity",
  async () => {
    await asControl(plain({ after: () => imported() }));
  },
  T,
);

it(
  "import of a tenant holding the carried-out deletion, the entity written again there: a write",
  async () => {
    await asControl(
      plain({
        after: async (h, r) => {
          await imported();
          await h.w(
            [up("plans", r.id, await h.ver("plans", r.id), { c: "5" }, "2026-10-15", "2026-10-18")],
            "S06 c five",
          );
        },
      }),
    );
  },
  T,
);
