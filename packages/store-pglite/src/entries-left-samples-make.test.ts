// Makes the fixed samples of the entries carried-out deletions left behind (decision record
// residue-in-item-entries-from-carried-out-deletions.md §8): histories whose awaiting items were
// given proposal entries by a release before 0.5.0, written by that release's own kernel, and left
// where delete-left-in-entries-samples.test.ts judges them with this version.
//
// Skipped unless SAVESLOT_ENTRIES_LEFT_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there, unchanged where the release's API allows:
//
//   SAVESLOT_ENTRIES_LEFT_OUT=<dir> [SAVESLOT_ENTRIES_LEFT_MODE=export|store] \
//     pnpm exec vitest run packages/store-pglite/src/entries-left-samples-make.test.ts
//
// - export (a release that carries deletions out): each history in a store of its own, then that
//   store's export as the release writes it (`writeExport`, with the content of a deletion still
//   pending), one gzip file per history. A deletion the history leaves to this version (`late`) is
//   confirmed and not carried out: the samples' test carries it out after the import.
// - store (a release that cannot carry deletions out): every history in one store, each in a slot
//   of its own, every carrying out left to this version; the store's directory and its anchor file
//   packed as `store.tar.gz`. The samples' test opens it, which upgrades it in place.
//
// Beside them: `histories.json` (each history's name, file or slot, schema, steps with the `seq`s
// of the events each step's operation appended, the entries the rule must find owed, the deletions
// left to this version, or the error the release gave) and `made-from.json` (the tag, the files
// changed since it, and this file's sha256). Fictional names and values.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { gzipSync } from "node:zlib";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const OUT = process.env["SAVESLOT_ENTRIES_LEFT_OUT"];
const MODE = process.env["SAVESLOT_ENTRIES_LEFT_MODE"] === "store" ? "store" : "export";
const T = 3_600_000;
/** Only the histories whose name holds this (for trying the file out). */
const ONLY = process.env["SAVESLOT_ENTRIES_LEFT_ONLY"];
export const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const EXECUTED_AT = "2026-11-30T09:00:00.000Z";

// ---- The histories, as data ----

type Field = { name: string; type: string; values?: string[] };
/** A step. `w`: a write of `row` (default "r"), `text` its evidence; `undo`: an undo of the write
 * `of` left awaiting; `del`: a deletion of the sources of those texts confirmed; `cancel`/`exec`:
 * the n-th deletion (in the order confirmed) cancelled or carried out (`late`: by this version);
 * `reject`: the latest item created rejected. */
type Step =
  | {
      w: string;
      set: Record<string, unknown>;
      from?: string;
      to?: string;
      ack?: boolean;
      row?: string;
      texts?: string[];
    }
  | { undo: string; text: string }
  | { del: string[] }
  | { cancel: number }
  | { exec: number; late?: boolean }
  | { reject: true };
export interface History {
  readonly name: string;
  readonly fields: readonly Field[];
  readonly granularity?: string;
  readonly steps: readonly Step[];
  /** Entries the rule must find owed, as `Clear` places them (it may find others owed only if
   * the samples' test finds them holding deleted content). */
  readonly clear?: readonly Clear[];
}
/**
 * An entry by where it is in the history, the same on every release: path `path` of the `n`-th
 * item event (0 by default) the operation of step `step` appended. The samples' test checks these
 * against what the history's own steps say was deleted.
 */
export interface Clear {
  readonly step: number;
  readonly path: string;
  readonly n?: number;
}

const TXT: Field[] = [{ name: "f2", type: "text" }];
const w = (
  text: string,
  f2: unknown,
  from: string | undefined,
  to: string | undefined,
  more: { ack?: boolean; row?: string; texts?: string[] } = {},
): Step => ({
  w: text,
  set: { f2 },
  ...(from === undefined ? {} : { from }),
  ...(to === undefined ? {} : { to }),
  ...more,
});
const del = (...texts: string[]): Step => ({ del: texts });
const exec = (n: number, late = false): Step => (late ? { exec: n, late } : { exec: n });
const cancel = (n: number): Step => ({ cancel: n });

/** Q from 10-01, P from 10-10, Y for five days and an undo of Y left awaiting. */
const CARRY: Step[] = [
  w("Q from october", "qval", "2026-10-01", "open"),
  w("P from the tenth", "pval", "2026-10-10", "open"),
  w("Y for five days", "yval", "2026-10-20", "2026-10-25"),
  { undo: "Y for five days", text: "not Y after all" },
];
/** Stretches cut at 11-01 and 11-15 under an undo of src-y left awaiting. */
const SPAN = (fourFrom = "2026-11-15"): Step[] => [
  w("src-one", "one", "2026-10-01", "open"),
  w("src-two", "two", "2026-11-01", "open"),
  w("src-four", "four", fourFrom, "open"),
  w("src-three", "three", "2026-10-15", "next"),
  w("src-eight", "eight", "2026-10-05", "next"),
  w("src-y", "yval", "2026-10-20", "2026-11-20", { ack: true }),
];
const SPAN_UNDO: Step[] = [...SPAN(), { undo: "src-y", text: "src-u" }];

const H: History[] = [];
/** `clear`: the entries the rule must find owed, by where they are in the history (see `Clear`). */
const add = (
  name: string,
  steps: Step[],
  o: { fields?: Field[]; granularity?: string; clear?: Clear[] } = {},
) => H.push({ name, fields: o.fields ?? TXT, steps, ...o });

// The #1112 histories: the carry, D1 pending, cancelled or carried out, with or without a cancelled D0.
for (const cancelled of [true, false])
  for (const then of ["pending", "cancelled", "executed"] as const) {
    const s: Step[] = [...CARRY, del("P from the tenth")];
    if (cancelled) s.push(del("Q from october"), cancel(1));
    const d2 = cancelled ? 2 : 1;
    s.push(del("Q from october"));
    if (then === "cancelled") s.push(cancel(0));
    s.push(exec(d2));
    if (then === "executed") s.push(exec(0));
    // Without the cancellation, the entry D1's refresh gave (step 4) copies the undo's own
    // statement of Q's value; once both are carried out, that statement is cleared.
    add(
      `carry ${cancelled ? "cancel" : "nocancel"} D1 ${then}`,
      s,
      !cancelled && then === "executed" ? { clear: [{ step: 4, path: "proposed/0" }] } : {},
    );
  }
// Controls: only D1 (P's source) carried out, by the release or by this version. The entry D1's
// refresh gave holds Q's value, which is still present; what the undo's own statement held (P's
// value) is cleared.
for (const late of [false, true])
  add(`carry D1 alone executed ${late ? "new" : "old"}`, [
    ...CARRY,
    del("P from the tenth"),
    exec(0, late),
  ]);
add("span redelete", [
  ...SPAN_UNDO,
  del("src-two"),
  del("src-four"),
  cancel(1),
  del("src-four"),
  exec(2),
]);
add("span pending-only", [...SPAN_UNDO, del("src-two"), del("src-four"), exec(1)]);
add("span x", [
  ...SPAN_UNDO,
  del("src-two"),
  del("src-four"),
  cancel(1),
  del("src-three"),
  exec(2),
]);
add("span two-after", [
  ...SPAN_UNDO,
  del("src-four"),
  del("src-two"),
  cancel(1),
  del("src-two"),
  exec(2),
]);
add("span old-cancelled end", [...SPAN_UNDO, del("src-two"), cancel(0), del("src-four"), exec(1)]);
add("span old-cancelled three", [
  ...SPAN_UNDO,
  del("src-three"),
  cancel(0),
  del("src-eight"),
  exec(1),
]);
add("carry old-cancelled", [
  ...CARRY,
  del("P from the tenth"),
  cancel(0),
  del("Q from october"),
  exec(1),
]);
add("H1 same value", [
  w("Q", "same", "2026-10-01", "open"),
  w("P", "pval", "2026-10-10", "open"),
  w("L", "same", "2026-12-01", "open", { ack: true }),
  w("Y", "yval", "2026-10-20", "2026-10-25"),
  { undo: "Y", text: "the undo" },
  del("P"),
  del("Q"),
  exec(1),
]);
add(
  "H6 end on another field",
  [
    ...SPAN(),
    { w: "src-kk", set: { f3: "kk" }, from: "2026-11-15", to: "open" },
    { undo: "src-y", text: "the undo" },
    del("src-two"),
    del("src-four"),
    exec(1),
  ],
  { fields: [...TXT, { name: "f3", type: "text" }] },
);
add("H7 deleted start is today", [
  ...SPAN("2026-11-10"),
  { undo: "src-y", text: "the undo" },
  del("src-two"),
  del("src-four"),
  exec(1),
]);
// Confirmed by the release, carried out by this version.
for (const cancelled of [true, false]) {
  const s: Step[] = [...CARRY, del("P from the tenth")];
  if (cancelled) s.push(del("Q from october"), cancel(1));
  s.push(del("Q from october"), exec(cancelled ? 2 : 1, true));
  add(`H8 confirmed old, executed new ${cancelled ? "cancel" : "nocancel"}`, s);
}

// Review round 2.
add(
  "H2 later write refreshes the item",
  [
    w("Q", "qval", "2026-10-01", "open"),
    w("P", "pval", "2026-10-10", "open"),
    w("Y", "yval", "2026-10-20", "2026-10-25"),
    { undo: "Y", text: "U" },
    del("P"),
    w("W", "wval", "2026-10-21", "2026-10-22", { ack: true }),
    del("Q"),
    exec(1),
  ],
  { fields: [...TXT, { name: "f3", type: "text" }] },
);
add("H3 value kept by a second source", [
  w("Q", "qval", "2026-10-01", "open"),
  w("P", "pval", "2026-10-10", "open", { texts: ["P", "P again"] }),
  w("Y", "yval", "2026-10-20", "2026-10-25"),
  { undo: "Y", text: "U" },
  del("P"),
  exec(0),
]);
for (const cform of ["same-span", "inside"] as const)
  add(`H4 corroborated ${cform}`, [
    w("Q", "qval", "2026-10-01", "open"),
    cform === "same-span"
      ? w("C", "qval", "2026-10-01", "open")
      : w("C", "qval", "2026-10-05", "2026-10-30"),
    w("P", "pval", "2026-10-10", "open"),
    w("Y", "yval", "2026-10-20", "2026-10-25"),
    { undo: "Y", text: "U" },
    del("P"),
    del("Q"),
    exec(1),
  ]);
// A write (not a revert) left awaiting: it spans the change at 11-01, so it opens an item.
for (const x of ["src-two", "src-one", "src-one-closed"] as const)
  add(`H5 X=${x}`, [
    w("src-one", "one", "2026-10-01", "open"),
    w("src-two", "two", "2026-11-01", "open"),
    w("src-four", "four", "2026-11-15", "open"),
    w("src-w", "wv", "2026-10-15", "2026-11-20"),
    ...(x === "src-one-closed" ? [{ reject: true } as Step] : []),
    del(x === "src-two" ? "src-two" : "src-one"),
    exec(0),
  ]);
add(
  "H1 enum",
  [
    w("Q", "red", "2026-10-01", "open"),
    w("P", "blue", "2026-10-10", "open"),
    w("L", "red", "2026-12-01", "open", { ack: true }),
    w("Y", "green", "2026-10-20", "2026-10-25"),
    { undo: "Y", text: "U" },
    del("P"),
    del("Q"),
    exec(1),
  ],
  { fields: [{ name: "f2", type: "enum", values: ["red", "blue", "green"] }] },
);
add(
  "H1 boolean2",
  [
    w("Q", true, "2026-10-01", "open"),
    w("P", false, "2026-10-10", "open"),
    w("L", true, "2026-12-01", "open", { ack: true }),
    w("Y", true, "2026-10-20", "2026-10-25"),
    { undo: "Y", text: "U" },
    del("P"),
    del("Q"),
    exec(1),
  ],
  { fields: [{ name: "f2", type: "boolean" }] },
);
for (const v of [
  "partial-cover",
  "same-field-end",
  "other-row-same",
  "pending-same",
  "undone-same",
] as const) {
  const pend = v === "pending-same";
  const base: Step[] = [
    ...(v === "other-row-same" ? [w("R2row", "same", "2026-09-01", "open", { row: "r2" })] : []),
    w("Q", "same", "2026-10-01", "open"),
    ...(pend ? [w("Q2", "same", "2026-10-01", "open")] : []),
    w("P", "pval", "2026-10-10", "open"),
    ...(v === "partial-cover" ? [w("L", "same", "2026-10-18", "2026-10-22", { ack: true })] : []),
    ...(v === "undone-same"
      ? [w("L", "same", "2026-10-15", "2026-10-30", { ack: true }), { undo: "L", text: "UL" }]
      : []),
    ...(v === "same-field-end" ? [w("K", "kk", "2026-12-10", "2026-12-20")] : []),
    w("Y", "yval", "2026-10-20", v === "same-field-end" ? "2026-12-10" : "2026-10-25", {
      ack: true,
    }),
    { undo: "Y", text: "U" },
    del("P"),
  ];
  if (!pend) add(`H1 ${v}`, [...base, del("Q"), exec(1)]);
  else {
    // Q2 confirmed and left pending; Q carried out by the release or by this version; then Q2.
    for (const late of [false, true]) {
      const by = late ? "new" : "old";
      add(`H1 pending-same Q ${by}`, [...base, del("Q2"), del("Q"), exec(2, late)]);
      add(`H1 pending-same Q ${by}, Q2 ${by}`, [
        ...base,
        del("Q2"),
        del("Q"),
        exec(2, late),
        exec(1, late),
      ]);
    }
  }
}
for (const dp of ["pending", "executed-after"] as const) {
  add(`O-restated ${dp}`, [
    w("src-z", "z", "2026-09-01", "2026-09-10"),
    w("src-p", "pval", "2026-10-12", "open"),
    w("src-one", "one", "2026-10-01", "next"),
    w("src-three", "three", "2026-10-28", "2026-11-01", { ack: true }),
    w("src-two", "two", "2026-11-01", "open", { ack: true }),
    del("src-p"),
    w("src-y", "yval", "2026-10-20", "2026-11-10", { ack: true }),
    { undo: "src-y", text: "src-u" },
    del("src-two"),
    exec(1),
    ...(dp === "executed-after" ? [exec(0)] : []),
  ]);
  add(`O-restated2 ${dp}`, [
    w("src-z", "z", "2026-09-01", "2026-09-10"),
    w("src-p", "pval", "2026-10-12", "open"),
    w("src-one", "one", "2026-10-01", "next"),
    w("src-three", "three", "2026-10-28", "2026-11-01", { ack: true }),
    w("src-two", "two", "2026-11-01", "open", { ack: true }),
    w("src-y", "yval", "2026-10-20", "2026-10-27", { ack: true }),
    { undo: "src-y", text: "src-u" },
    del("src-p"),
    del("src-three"),
    exec(1),
    ...(dp === "executed-after" ? [exec(0)] : []),
  ]);
}
add("O-now", [
  w("src-one", "one", "2026-10-01", "open"),
  w("src-two-now", "two", undefined, "open"),
  w("src-y", "yval", "2026-10-20", "2026-11-20", { ack: true }),
  { undo: "src-y", text: "src-u" },
  del("src-one"),
  exec(0),
]);
add(
  "O-instant",
  [
    w("src-one", "one", "2026-10-01T00:00:00Z", "open"),
    w("src-two", "two", "2026-11-01T10:00:00+08:00", "open"),
    w("src-four", "four", "2026-11-15T00:00:00.000+00:00", "open"),
    w("src-y", "yval", "2026-10-20T00:00:00Z", "2026-11-20T00:00:00Z", { ack: true }),
    { undo: "src-y", text: "src-u" },
    del("src-one"),
    exec(0),
  ],
  { granularity: "instant" },
);
// Q2 confirmed while P's deletion is pending; Q carried out, then Q2, by the release or by this version.
for (const late of [false, true]) {
  const by = late ? "new" : "old";
  const base: Step[] = [
    w("Q", "same", "2026-10-01", "open"),
    w("Q2", "same", "2026-10-05", "2026-11-30", { ack: true }),
    w("P", "pval", "2026-10-10", "open", { ack: true }),
    w("Y", "yval", "2026-10-20", "2026-10-25", { ack: true }),
    { undo: "Y", text: "U" },
    del("P"),
    del("Q2"),
    del("Q"),
    exec(2, late),
  ];
  add(`PEND after Q ${by}`, base);
  add(`PEND after Q2 ${by}`, [...base, exec(1, late)]);
}

const RUN = ONLY === undefined ? H : H.filter((h) => h.name.includes(ONLY));

// ---- Running a history with the release's kernel ----

const CLOCK_START = "2026-11-10T08:00:00.000Z";
let clock = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    // Seconds apart, on one day, the same for every release.
    now: new Date(Date.parse(CLOCK_START) + 10_000 * ++clock).toISOString(),
    confirmation: null,
  });

/** A query of the log's tables, named as the release names them: `{events}`, `{content}`
 * (`events` and `content` before storage format 6). */
const qq = async (store: TenantStore, sql: string, p: unknown[] = []) =>
  store.read(async (tx) => {
    const old = (await tx.query("SELECT to_regclass('log_events') IS NULL AS old")).rows[0] as Any;
    const named = sql
      .replaceAll("{events}", old.old ? "events" : "log_events")
      .replaceAll("{content}", old.old ? "content" : "log_content");
    return (await tx.query(named, p as never)).rows as Any[];
  });

/** What a write's value block said when it was written: its path, status and stretch. */
interface Stated {
  readonly path: string;
  readonly status: string;
  readonly valid?: unknown;
}

/** The log's last `seq`. */
const logEnd = async (store: TenantStore) =>
  Number((await qq(store, "SELECT max(seq) AS m FROM {events}"))[0].m);

/**
 * Runs `h` in `slot`; its evidence texts prefixed with `prefix`. Returns the deletions left late
 * and, for each step, the `seq`s of the events its operation appended (`[first, last]`).
 */
async function run(
  store: TenantStore,
  anchor: AnchorStore,
  h: History,
  slot: string,
  prefix: string,
  allLate: boolean,
): Promise<{ late: string[]; seqs: [number, number][]; stated: (Stated | undefined)[] }> {
  const sd: Any = await schemaDraft(store, ctx(), {
    document: {
      slot,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: h.granularity ?? "date" },
          fields: h.fields.map((f) => ({ description: f.name, ...f })),
        },
      ],
    },
  } as never);
  if (sd?.error !== undefined) throw new Error(`schema ${JSON.stringify(sd)}`);
  let k = 0;
  const ents: Record<string, { entity: string; ver: string; at: string }> = {};
  const seqOf = new Map<string, number>();
  const say = async (op: Any, texts: string[]): Promise<Any> => {
    const r: Any = await write(store, ctx(), {
      sv: 1,
      idempotency_key: `${slot}-k${++k}`,
      evidence: texts.map((text) => ({ kind: "user_message", text: `${prefix}${text}` })),
      ops: [{ ...op, table: `${slot}.budget` }],
    } as never);
    if (r?.ops?.[0] === undefined) throw new Error(`write ${JSON.stringify(r)}`);
    return r;
  };
  const sourceOf = async (text: string) =>
    (
      await qq(
        store,
        "SELECT s.source_id FROM sources s JOIN {content} c ON c.seq = s.seq WHERE c.path = 'text' AND (c.body::jsonb ->> 'text') = $1",
        [`${prefix}${text}`],
      )
    )[0]?.source_id as string | undefined;
  // The row's `ver` as it is now: a confirmation of a deletion may have changed it (0.3.0 does).
  // Read at the row's first start: a row need not be in effect today.
  const current = async (e: { entity: string; ver: string; at: string }) => {
    const r: Any = await query(store, ctx(), { table: `${slot}.budget`, valid_at: e.at } as never);
    const row = (r?.rows ?? []).find((x: Any) => (x.row ?? x.entity) === e.entity);
    if (typeof row?.ver !== "string")
      throw new Error(`no ver for ${e.entity}: ${JSON.stringify(r)}`);
    e.ver = row.ver;
  };
  const ds: Any[] = [];
  const late: string[] = [];
  const seqs: [number, number][] = [];
  let h2 = 0;
  const stated: (Stated | undefined)[] = [];
  for (const s of h.steps) {
    const first = (await logEnd(store)) + 1;
    await step(s);
    const last = await logEnd(store);
    seqs.push([first, last]);
    // What a write stated, read back from its value and span blocks while they are there.
    let st: Stated | undefined;
    if ("w" in s) {
      const blocks = await qq(
        store,
        "SELECT c.path, c.body FROM {content} c JOIN {events} e ON e.seq = c.seq WHERE e.type = 'write.base' AND e.seq BETWEEN $1 AND $2 AND (c.path LIKE 'fields/%' OR c.path LIKE 'span/%') ORDER BY c.seq, c.path",
        [first, last],
      );
      const f = blocks.filter((b) => b.path.startsWith("fields/"));
      if (f.length > 1) throw new Error(`write ${s.w}: more than one value block`);
      if (f.length === 1) {
        const path = f[0].path as string;
        const span = blocks.find((b) => b.path === path.replace(/^fields/, "span"));
        st = {
          path,
          status: JSON.parse(f[0].body).status,
          ...(span === undefined ? {} : { valid: JSON.parse(span.body).valid }),
        };
      }
    }
    stated.push(st);
  }
  return { late, seqs, stated };

  async function step(s: Step) {
    if ("w" in s) {
      const row = s.row ?? "r";
      const iv: Any = {};
      if (s.from !== undefined) iv.valid_from = s.from;
      if (s.to !== undefined) iv.valid_to = s.to === "next" ? "next_change" : s.to;
      const e = ents[row];
      if (e !== undefined) await current(e);
      const r =
        e === undefined
          ? await say({ intent: "insert", table: "budget", ...iv, set: s.set }, s.texts ?? [s.w])
          : await say(
              {
                intent: "update",
                table: "budget",
                entity: e.entity,
                ver: e.ver,
                ...iv,
                set: s.set,
                ...(s.ack ? { acknowledge: ["overwrite"] } : {}),
              },
              s.texts ?? [s.w],
            );
      if (r.ops[0].target?.entity === undefined) throw new Error(`write ${JSON.stringify(r)}`);
      if (e === undefined)
        ents[row] = {
          entity: r.ops[0].target.entity,
          ver: r.ops[0].ver,
          at: s.from ?? CLOCK_START.slice(0, 10),
        };
      else if (r.ops[0].ver !== undefined) e.ver = r.ops[0].ver;
      seqOf.set(s.w, r.seq);
    } else if ("undo" in s) {
      const e = ents["r"] as { entity: string; ver: string; at: string };
      await current(e);
      const r = await say(
        {
          intent: "update",
          table: "budget",
          entity: e.entity,
          ver: e.ver,
          revert: { undo: seqOf.get(s.undo) },
        },
        [s.text],
      );
      if (r.ops[0].ver !== undefined) e.ver = r.ops[0].ver;
      seqOf.set(s.text, r.seq);
    } else if ("del" in s) {
      const ids = await Promise.all(s.del.map(sourceOf));
      if (ids.some((x) => x === undefined)) throw new Error(`no source ${s.del}`);
      const pv: Any = await previewDeletion(store, { sources: ids as string[] });
      if (pv.binding === undefined) throw new Error(`preview ${JSON.stringify(pv)}`);
      const r: Any = await confirmDeletion(store, anchor, ctx(), {
        binding: pv.binding,
        handle: `dc_${slot}_${++h2}`,
      });
      if (r?.deletion?.id === undefined) throw new Error(`confirm ${JSON.stringify(r)}`);
      ds.push(r);
    } else if ("cancel" in s) {
      const r: Any = await resolve(
        store,
        ctx(),
        { id: ds[s.cancel].deletion.id, decision: "cancel" } as never,
        { anchor } as never,
      );
      if (r?.error !== undefined) throw new Error(`cancel ${JSON.stringify(r)}`);
    } else if ("exec" in s) {
      const id = ds[s.exec].deletion.id as string;
      if (s.late === true || allLate) late.push(id);
      else
        await executeDeletion(store, anchor, {
          tenant: TENANT as never,
          id,
          now: EXECUTED_AT as never,
        });
    } else {
      // The latest item opened on this history's row (its entity is in this slot only).
      const entity = (ents["r"] as { entity: string }).entity;
      const item = (
        await qq(
          store,
          "SELECT c.body::jsonb ->> 'item' AS item FROM {content} c JOIN {events} e ON e.seq = c.seq WHERE e.type = 'item.created' AND c.path = 'target' AND (c.body::jsonb ->> 'entity') = $1 ORDER BY e.seq DESC LIMIT 1",
          [entity],
        )
      )[0]?.item as string | undefined;
      if (item === undefined) throw new Error("reject: no item opened on the row");
      const r: Any = await resolve(store, ctx(), { id: item, decision: "reject" } as never);
      if (r?.error !== undefined) throw new Error(`reject ${JSON.stringify(r)}`);
    }
  }
}

// ---- The samples ----

/**
 * A history as `histories.json` gives it: its name, schema and steps, each step with the `seq`s of
 * the events its operation appended (a write also with what its value block said when written, or
 * null when the release appended none), and the entries the rule must find owed.
 */
const described = (
  h: History,
  seqs: readonly [number, number][],
  stated: readonly (Stated | undefined)[],
) => ({
  name: h.name,
  fields: h.fields,
  ...(h.granularity === undefined ? {} : { granularity: h.granularity }),
  steps: h.steps.map((s, i) => ({
    ...s,
    seqs: seqs[i],
    ...("w" in s ? { stated: stated[i] ?? null } : {}),
  })),
  clear: h.clear ?? [],
});

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
/** Gzip with no name, time 0 and the operating system "unknown" (255), so the bytes do not say where. */
function gzip(data: Buffer): Buffer {
  const z = gzipSync(data, { level: 9 });
  z[9] = 255;
  return z;
}

/**
 * A plain ustar archive of `names` under `dir`, gzipped, the same bytes on any machine: entries in
 * name order, owned by root (0:0), mode 0644 or 0755, mtime 0, no extended attributes or
 * resource-fork entries (a system `tar` on macOS adds both, with the account's name), and a gzip
 * header without a name or time. Self-contained: this file runs in the release's own worktree.
 */
function packTarGz(dir: string, names: readonly string[], left: readonly string[] = []): Buffer {
  const files: { name: string; full: string; isDir: boolean }[] = [];
  const walk = (rel: string) => {
    if (left.includes(rel)) return;
    const full = join(dir, rel);
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push({ name: `${rel}/`, full, isDir: true });
      for (const c of readdirSync(full).sort()) walk(`${rel}/${c}`);
    } else files.push({ name: rel, full, isDir: false });
  };
  for (const n of [...names].sort()) walk(n);
  const blocks: Buffer[] = [];
  const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, "0")}\0`;
  for (const f of files) {
    const body = f.isDir ? Buffer.alloc(0) : readFileSync(f.full);
    const h = Buffer.alloc(512);
    let name = f.name;
    let prefix = "";
    if (Buffer.byteLength(name) > 100) {
      const cut = name.lastIndexOf("/", name.length - 2 > 155 ? 155 : name.length - 2);
      prefix = name.slice(0, cut);
      name = name.slice(cut + 1);
      if (Buffer.byteLength(name) > 100 || Buffer.byteLength(prefix) > 155)
        throw new Error(`a path too long for ustar: ${f.name}`);
    }
    h.write(name, 0, "utf8");
    h.write(octal(f.isDir ? 0o755 : 0o644, 8), 100, "ascii");
    h.write(octal(0, 8), 108, "ascii");
    h.write(octal(0, 8), 116, "ascii");
    h.write(octal(body.length, 12), 124, "ascii");
    h.write(octal(0, 12), 136, "ascii");
    h.write("        ", 148, "ascii");
    h.write(f.isDir ? "5" : "0", 156, "ascii");
    h.write("ustar\0", 257, "ascii");
    h.write("00", 263, "ascii");
    h.write("root", 265, "ascii");
    h.write("root", 297, "ascii");
    h.write(prefix, 345, "utf8");
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzip(Buffer.concat(blocks));
}

const git = (...args: string[]) => {
  const r = spawnSync("git", args, { cwd: REPO, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const REPO = resolvePath(import.meta.dirname, "../../..");

let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "saveslot-entries-left-make-"));
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

it.skipIf(OUT === undefined)(
  `makes the samples (${MODE})`,
  async () => {
    const out = resolvePath(OUT as string);
    mkdirSync(out, { recursive: true });
    const index: Any[] = [];
    const backend = new PgliteBackend();
    if (MODE === "export") {
      for (const [i, h] of RUN.entries()) {
        const dir = join(root, `h${i}`);
        const store = await backend.open({ kind: "pglite", dir: join(dir, "tenant") }, {
          create: true,
        } as never);
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        clock = 0;
        try {
          await createTenant(store, ctx());
          const { late, seqs, stated } = await run(store, anchor, h, "home", "", false);
          const pending = await qq(store, "SELECT id FROM deletions WHERE state = 'pending'");
          const lines: string[] = [];
          await store.read((tx) =>
            writeExport(
              tx,
              {
                exportedAt: "2026-12-01T00:00:00.000Z" as never,
                includePendingDeletion: pending.length > 0,
              },
              async (l) => {
                lines.push(l);
              },
            ),
          );
          const file = `${slug(h.name)}.ndjson.gz`;
          writeFileSync(join(out, file), gzip(Buffer.from(lines.join(""))));
          index.push({ ...described(h, seqs, stated), file, late });
        } catch (e) {
          index.push({ name: h.name, error: String(e).slice(0, 2000) });
        } finally {
          await store.close();
          rmSync(dir, { recursive: true, force: true });
        }
      }
    } else {
      const dir = join(root, "store");
      const store = await backend.open({ kind: "pglite", dir: join(dir, "tenant") }, {
        create: true,
      } as never);
      const anchor = openFileAnchorStore(join(dir, "anchor.json"));
      try {
        await createTenant(store, ctx());
        for (const [i, h] of RUN.entries()) {
          const slot = `h${String(i).padStart(2, "0")}`;
          try {
            const { late, seqs, stated } = await run(store, anchor, h, slot, `${slot} `, true);
            index.push({ ...described(h, seqs, stated), slot, late });
          } catch (e) {
            index.push({ name: h.name, slot, error: String(e).slice(0, 2000) });
          }
        }
      } finally {
        await store.close();
      }
      // Not the directory's owner file (it holds the time it was opened and a token) or its lock.
      writeFileSync(
        join(out, "store.tar.gz"),
        packTarGz(
          dir,
          ["tenant", "anchor.json"],
          ["tenant/saveslot.owner", "tenant/saveslot.lock"],
        ),
      );
    }
    writeFileSync(join(out, "histories.json"), `${JSON.stringify(index, null, 2)}\n`);
    const tag = git("describe", "--tags", "--abbrev=0", "--match", "v*");
    const changed = [
      ...git("diff", "--name-only", tag).split("\n"),
      ...git("ls-files", "--others", "--exclude-standard").split("\n"),
    ].filter((l) => l !== "");
    writeFileSync(
      join(out, "made-from.json"),
      `${JSON.stringify(
        {
          tag,
          tag_commit: git("rev-list", "-n", "1", tag),
          changed_since_tag: changed,
          uncommitted: git("status", "--porcelain", "--untracked-files=no") !== "",
          generator_sha256: createHash("sha256")
            .update(readFileSync(import.meta.filename))
            .digest("hex"),
          mode: MODE,
        },
        null,
        2,
      )}\n`,
    );
  },
  T,
);
