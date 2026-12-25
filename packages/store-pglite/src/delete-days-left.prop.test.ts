// The days only a deleted write stated are nowhere in the log once its deletion is carried out
// (03-deletion; 09-event-format §3.5): random writes and revokes of one entity of a state table,
// with a required field and with none, each stating days no other one states; then deletions
// confirmed, withdrawn and carried out in random order. Read from the log's blocks themselves and
// from an export, not from the positions or the `deps`, so that a dep left out of a block shows.
// Also: carrying a deletion out changes no value a reader sees, and the log replayed from empty
// gives the same tables (K12). The values against the reference evaluator are
// replay-deletion.prop.test.ts and delete-log.prop.test.ts. Fictional names.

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
  exportLog,
  previewDeletion,
  query,
  reconcileLog,
  schemaDraft,
  WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(60);
/** Drawn here when none is given, so that a run that passes can say which it was too. */
const SEED = Number(process.env["PROP_SEED"] ?? Math.floor(Math.random() * 2 ** 31));

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const TENANT = `tn_${"4".repeat(26)}`;
const table = (name: string, x: Record<string, unknown>) => ({
  name,
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "x", type: "text", description: "one line", ...x },
    { name: "y", type: "text", description: "another line" },
  ],
});
const TABLES = [table("none_required", {}), table("one_required", { required: true })];

/** Days the writes draw from, each at most once in a sample; the clock is in another year. */
const POOL = Array.from(
  { length: 27 },
  (_, i) => `2025-${String(1 + Math.floor(i / 3)).padStart(2, "0")}-${["04", "13", "22"][i % 3]}`,
);

interface W {
  readonly kind: "x" | "y" | "both" | "revoke" | "undo";
  readonly from: string;
  /** Absent: no end given. */
  readonly to?: string;
  /** `acknowledge`: it overwrites what it meets, and keeps that; `stale`: with the first `ver`. */
  readonly how?: "acknowledge" | "stale";
  /** By another writer: a revoke or an undo of what the others wrote waits for a confirmation. */
  readonly other?: boolean;
  /** An undo: of which of the writes before it. It states no day. */
  readonly undo?: number;
}
interface Sample {
  readonly writes: readonly W[];
  /** Whose deletion each step is about, and what it does if the deletion is pending. */
  readonly steps: readonly { readonly pick: number; readonly cancel: boolean }[];
}

const sample: fc.Arbitrary<Sample> = fc
  .record({
    days: fc.shuffledSubarray(POOL, { minLength: 10, maxLength: 10 }),
    kinds: fc.array(fc.constantFrom<W["kind"]>("x", "x", "y", "both", "revoke"), {
      minLength: 2,
      maxLength: 4,
    }),
    /** Then, more often than not, an undo of one of them. */
    undo: fc.option(fc.record({ of: fc.nat(), other: fc.boolean() }), { nil: undefined, freq: 3 }),
    others: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 5, maxLength: 5 }),
    how: fc.array(fc.constantFrom(undefined, undefined, "acknowledge", "stale"), {
      minLength: 5,
      maxLength: 5,
    }),
    open: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 5, maxLength: 5 }),
    steps: fc.array(fc.record({ pick: fc.nat(), cancel: fc.integer({ min: 0, max: 3 }) }), {
      minLength: 3,
      maxLength: 9,
    }),
  })
  .map(({ days, kinds, undo, others, how, open, steps }) => ({
    writes: [
      ...(["both", ...kinds] as W["kind"][]).map((kind, i) => {
        const [from, to] = [days[2 * i] as string, days[2 * i + 1] as string].sort() as [
          string,
          string,
        ];
        const as = i === 0 ? undefined : (how[i] as W["how"]);
        return {
          kind,
          from,
          ...(open[i] === 0 || (i === 0 && open[i] !== 1) ? {} : { to }),
          ...(as === undefined || (kind === "revoke" && as === "acknowledge") ? {} : { how: as }),
          ...(i > 0 && others[i] === 0 ? { other: true } : {}),
        };
      }),
      ...(undo === undefined
        ? []
        : [{ kind: "undo" as const, from: "", undo: undo.of, other: undo.other }]),
    ],
    steps: steps.map((s) => ({ pick: s.pick, cancel: s.cancel === 0 })),
  }));

let s: ReusableStore;
let scratch: ReusableStore;
let root: string;
let second = 0;
let n = 0;
const ctx = (other = false) =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${(other ? "2" : "1").repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  } as never);
beforeAll(async () => {
  s = await openReusable("saveslot-days-left-prop-");
  scratch = await openReusable("saveslot-days-left-prop-scratch-");
  root = mkdtempSync(join(tmpdir(), "saveslot-days-left-prop-anchor-"));
}, 120_000);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(root, { recursive: true, force: true });
}, 120_000);

/** Every block with one of `days`, as `<event type> <path>`. */
const blocksWith = (days: readonly string[]) =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ type: string; path: string; body: string }>(
        `SELECT e.type, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE c.body IS NOT NULL ORDER BY c.seq, c.path`,
      )
    ).rows
      .filter((r) => days.some((d) => r.body.includes(d)))
      .map((r) => `${r.type} ${r.path}`),
  );

const sourceOf = (words: string) =>
  s.store.read(
    async (tx) =>
      (
        await tx.query<{ source_id: string }>(
          `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${words}%`],
        )
      ).rows[0]?.source_id as string,
  );

/** A shape this version refuses to delete or withdraw (04-contract): the step is left out. */
const unlessRefused = async <R>(f: () => Promise<R>): Promise<R | undefined> => {
  try {
    return await f();
  } catch (e) {
    if (e instanceof WriteError && e.message.includes("is not implemented")) return undefined;
    throw e;
  }
};

/** The kinds of block that keep a stretch, seen with a day of a write whose deletion was then carried out. */
const kept: Record<string, number> = {};
const KEEP =
  /^(write\.base ack|item\.\w+ (?:impact|current|previous|proposed|scope_valid)|deletion\.\w+ (?:results|restated))\b/;

/**
 * Every kind of block that keeps a day, and how a day in it leads to the write that stated it
 * (09 §3.5). A kind that is in none of the lists fails: a block added later has to be placed.
 * - `said`: the caller's own words, cleared with their source;
 * - `named`: the write that stated the day is in the block's own `deps`;
 * - `chain`: a contribution's own interval, naming what gives its ends directly: the write is
 *   reached link by link, through the intervals the log gave the contributions named.
 * Known and not made here: `backfill/…` of `schema.switched` and `ops/<i>/premise_valid/<j>` of
 * `write.head` name what gives their ends directly, and a deletion on a row with one is refused
 * (`schema_const`, `premise`), so nothing is left by it; `duplicate` keeps no day.
 */
const DAY_KINDS: readonly (readonly [RegExp, "said" | "named" | "chain"])[] = [
  [/^write\.head ops\/\d+\/valid$/, "said"],
  [/^write\.base ack\/\d+$/, "named"],
  [
    /^item\.(created|merged|refreshed) (scope_valid|(current|previous|impact|proposed|candidates)\/\d+)$/,
    "named",
  ],
  [/^deletion\.(confirmed|cancelled) results\//, "named"],
  [/^write\.base span\//, "chain"],
  [/^deletion\.(confirmed|cancelled) restated\/\d+$/, "chain"],
];
/** The kinds of block, as counted, whose days are another write's. */
const KINDS = [
  "write.base ack",
  "write.base span",
  "item.created candidates",
  "item.created current",
  "item.created impact",
  "item.created previous",
  "item.created proposed",
  "item.created scope_valid",
  "item.merged scope_valid",
  "item.refreshed scope_valid",
  "deletion.confirmed results",
  "deletion.confirmed restated",
  "deletion.cancelled results",
  "deletion.cancelled restated",
];
/** Those of them the fixed samples leave with the day of a deleted write until it is carried out. */
const KEPT = [
  "write.base ack",
  ...["item.created", "item.merged", "item.refreshed"].flatMap((e) =>
    ["current", "impact", "previous"].map((b) => `${e} ${b}`),
  ),
  "item.refreshed scope_valid",
  "deletion.confirmed results",
  "deletion.confirmed restated",
];
const reset = () => {
  for (const x of [kept, checked]) for (const k of Object.keys(x)) delete x[k];
};
/** How often a day of another write was looked for in each kind of block. */
const checked: Record<string, number> = {};

/** Each day in the log leads to the write that stated it, by `DAY_KINDS`. */
async function eachDayNamed(written: readonly { days: readonly string[]; seq: number }[]) {
  const blocks = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ seq: unknown; op: unknown; type: string; path: string; body: string }>(
          `SELECT c.seq, e.op, e.type, c.path, c.body
           FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE c.body IS NOT NULL ORDER BY c.seq, c.path`,
        )
      ).rows,
  );
  const opOf = new Map(blocks.map((b) => [Number(b.seq), Number(b.op ?? b.seq)]));
  // Every interval the log gives a contribution: `<event>/<field>/<k>`, its body and its `deps`.
  const given = new Map<string, { body: string; deps: string[] }[]>();
  const ref = (d: Any): string =>
    d.existence !== undefined
      ? `${d.event}/existence/${d.existence}`
      : `${d.event}/${d.field}/${d.k}`;
  const refs = (body: string): string[] => ((JSON.parse(body) as Any).deps ?? []).map(ref);
  for (const b of blocks) {
    const span = /^span\/(\w+)\/(\d+)$/.exec(b.path);
    const x = /^restated\/\d+$/.test(b.path) ? (JSON.parse(b.body) as Any) : undefined;
    const item =
      span !== null
        ? `${Number(b.seq)}/${span[1]}/${span[2]}`
        : x !== undefined
          ? ref(x)
          : undefined;
    if (item === undefined) continue;
    given.set(item, [...(given.get(item) ?? []), { body: b.body, deps: refs(b.body) }]);
  }
  for (const b of blocks) {
    for (const w of written) {
      for (const day of w.days.filter((d) => b.body.includes(d))) {
        const at = `${b.type} ${b.path}`;
        const how = DAY_KINDS.find(([re]) => re.test(at))?.[1];
        expect(how, `a kind of block with a day, not in the list: ${at}`).toBeDefined();
        if (how === "said") continue;
        const byWrite = (r: string) => opOf.get(Number(r.split("/")[0])) === w.seq;
        // The write's own interval, as written or restated.
        const own = how === "chain" && /^span\//.test(b.path) ? `${Number(b.seq)}` : undefined;
        const restates = b.path.startsWith("restated/") ? (JSON.parse(b.body) as Any).event : own;
        if (restates !== undefined && byWrite(`${restates}`)) continue;
        const kind = at.replace(/\/.*$/, "");
        checked[kind] = (checked[kind] ?? 0) + 1;
        const seen = new Set<string>();
        const next = refs(b.body);
        let found = next.some(byWrite);
        while (!found && how === "chain" && next.length > 0) {
          const r = next.pop() as string;
          if (seen.has(r)) continue;
          seen.add(r);
          for (const g of given.get(r) ?? []) if (g.body.includes(day)) next.push(...g.deps);
          found = next.some(byWrite);
        }
        expect(found, `${day} of write ${w.seq} in ${at} of event ${b.seq}: ${b.body}`).toBe(true);
      }
    }
  }
}

/** Runs a sample; gives how many deletions were carried out after another was confirmed. */
async function run(name: string, { writes, steps }: Sample): Promise<number> {
  await s.reset();
  const anchor: AnchorStore = openFileAnchorStore(join(root, `${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: TABLES },
  });
  const written: { words: string; days: readonly string[]; seq: number }[] = [];
  let entity: string | undefined;
  let ver: unknown;
  let first: unknown;
  for (const [i, w] of writes.entries()) {
    const words = `WORDS-${i}-SAID`;
    const value = `v${i}`;
    const set =
      w.kind === "x" ? { x: value } : w.kind === "y" ? { y: value } : { x: value, y: value };
    try {
      const undone = w.kind === "undo" ? written[(w.undo ?? 0) % written.length] : undefined;
      const r = (await write(s.store, ctx(w.other), {
        sv: 1,
        evidence: [{ kind: "user_message", text: words }],
        idempotency_key: `k-${++n}`,
        ops: [
          {
            table: name,
            intent: entity === undefined ? "insert" : w.kind === "revoke" ? "revoke" : "update",
            ...(entity === undefined ? {} : { entity, ver: w.how === "stale" ? first : ver }),
            ...(w.kind === "revoke" ? {} : undone ? { revert: { undo: undone.seq } } : { set }),
            ...(w.how === "acknowledge" ? { acknowledge: ["overwrite"] } : {}),
            ...(undone ? {} : { valid_from: w.from }),
            ...(w.to === undefined ? {} : { valid_to: w.to }),
          },
        ],
      } as never)) as Any;
      entity ??= r.ops[0].target.entity as string;
      ver = r.ops[0].ver ?? ver;
      first ??= ver;
      const days = undone ? [] : [w.from, ...(w.to === undefined ? [] : [w.to])];
      written.push({ words, days, seq: r.seq });
    } catch (e) {
      // A write the rules refuse (a revoke or a write of `y` alone where the entity has no value).
      if (!(e instanceof WriteError)) throw e;
    }
  }
  await eachDayNamed(written);
  const pending = new Map<number, string>();
  const out = new Set<number>();
  let confirmed = 0;
  let after = 0;
  const rows = async () =>
    JSON.stringify(
      (
        (await query(s.store, ctx(), {
          table: name,
          valid_during: ["2024-01-01", null],
        } as never)) as Any
      ).rows.map((r: Any) => [r.values, r.valid_from, r.valid_to]),
    );
  const carryOut = async (i: number) => {
    const was = await rows();
    for (const b of await blocksWith(written[i]?.days ?? [])) {
      const k = KEEP.exec(b)?.[1];
      if (k !== undefined) kept[k] = (kept[k] ?? 0) + 1;
    }
    await executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id: pending.get(i) as string,
      now: ctx().now,
    });
    pending.delete(i);
    out.add(i);
    if (confirmed > 1) after++;
    expect(await rows()).toBe(was);
  };
  for (const { pick, cancel } of steps) {
    const i = pick % written.length;
    const id = pending.get(i);
    if (out.has(i)) continue;
    if (id === undefined) {
      const source = await sourceOf(written[i]?.words as string);
      const d = await unlessRefused(async () => {
        const { binding } = await previewDeletion(s.store, { sources: [source] });
        return (await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: `dc_${++n}`,
        })) as Any;
      });
      if (d === undefined) continue;
      pending.set(i, d.deletion.id);
      confirmed++;
    } else if (cancel) {
      const done = await unlessRefused(async () => {
        await cancelDeletion(s.store, anchor, ctx() as never, {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        });
        return true;
      });
      if (done === true) pending.delete(i);
    } else await carryOut(i);
    await eachDayNamed(written.filter((_, j) => !out.has(j)));
  }
  for (const i of [...pending.keys()]) await carryOut(i);
  const lines: string[] = [];
  await exportLog(s.store, ctx(), {}, async (l) => {
    lines.push(l);
  });
  const file = lines.join("\n");
  for (const i of out) {
    const days = written[i]?.days ?? [];
    expect({
      deleted: i,
      blocks: await blocksWith(days),
      exported: days.filter((d) => file.includes(d)),
    }).toEqual({ deleted: i, blocks: [], exported: [] });
  }
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
  return after;
}

/**
 * Samples it failed on: a cancellation where another pending deletion took a revoke away; then the
 * day of a deleted write left in a `current/<k>` of an `item.refreshed`; and in an `impact/<k>` of
 * one, a gap an undo of a revoke leaves up to a write of another field.
 */
const FAILED: Sample[] = [
  {
    // An undo of a revoke, written back in two stretches that meet where a write in the hole of an
    // earlier revoke ends: that write gives the end (seed 1106224202).
    writes: [
      { kind: "both", from: "2025-01-22" },
      { kind: "revoke", from: "2025-03-04", other: true },
      { kind: "x", from: "2025-03-22", to: "2025-05-13", other: true },
      { kind: "revoke", from: "2025-04-13", to: "2025-07-22", other: true },
      { kind: "undo", from: "", undo: 3 },
    ],
    steps: [2, 2].map((pick) => ({ pick, cancel: false })),
  },
  {
    writes: [
      { kind: "both", from: "2025-04-22" },
      { kind: "x", from: "2025-09-04" },
      { kind: "x", from: "2025-01-04" },
      { kind: "revoke", from: "2025-01-13" },
    ],
    steps: [0, 492820813, 638463771, 0].map((pick) => ({ pick, cancel: true })),
  },
  {
    writes: [
      { kind: "both", from: "2025-01-04" },
      { kind: "x", from: "2025-01-22" },
      { kind: "x", from: "2025-03-04" },
      { kind: "revoke", from: "2025-02-22" },
    ],
    steps: [1137751422, 269210471, 0, 0, 0].map((pick) => ({ pick, cancel: true })),
  },
  {
    writes: [
      { kind: "both", from: "2025-04-22", to: "2025-07-04" },
      { kind: "x", from: "2025-03-13" },
      { kind: "x", from: "2025-07-22" },
      { kind: "revoke", from: "2025-06-04" },
      { kind: "x", from: "2025-01-22" },
    ],
    steps: [0, 662653274, 232471063, 1534224489].map((pick) => ({ pick, cancel: true })),
  },
  {
    writes: [
      { kind: "both", from: "2025-04-22" },
      { kind: "x", from: "2025-05-22" },
      { kind: "both", from: "2025-02-22" },
      { kind: "both", from: "2025-02-04", to: "2025-09-13" },
    ],
    steps: [0, 972299577, 0].map((pick) => ({ pick, cancel: true })),
  },
  {
    writes: [
      { kind: "both", from: "2025-07-04" },
      { kind: "revoke", from: "2025-01-04", other: true },
      { kind: "y", from: "2025-02-13", to: "2025-02-22", other: true },
      { kind: "x", from: "2025-04-13", other: true },
      { kind: "x", from: "2025-02-04", to: "2025-06-22", other: true },
      { kind: "undo", from: "", undo: 1 },
    ],
    steps: [2, 2].map((pick) => ({ pick, cancel: false })),
  },
];

const FIRST_TO_LAST = [0, 1, 2, 3, 0, 1, 2, 3].map((pick) => ({ pick, cancel: false }));
/** Samples that make every kind of block with another write's day, whatever is drawn. */
const EVERY_KIND: Sample[] = [
  // An undo waiting for a confirmation, its write-back ending two writes away.
  {
    writes: [
      { kind: "both", from: "2025-03-22" },
      { kind: "x", from: "2025-02-04", to: "2025-09-13" },
      { kind: "y", from: "2025-04-22" },
      { kind: "undo", from: "", undo: 2 },
    ],
    steps: FIRST_TO_LAST,
  },
  // The same, the first deletion withdrawn while the second one is pending.
  {
    writes: [
      { kind: "both", from: "2025-03-22" },
      { kind: "x", from: "2025-02-04", to: "2025-09-13" },
      { kind: "y", from: "2025-04-22" },
      { kind: "revoke", from: "2025-04-13", to: "2025-07-22" },
      { kind: "undo", from: "", undo: 2 },
    ],
    steps: [0, 1, 0].map((pick) => ({ pick, cancel: true })),
  },
  // Two stale writes in one conflict; and what an acknowledged one overwrote.
  {
    writes: [
      { kind: "both", from: "2025-05-04" },
      { kind: "x", from: "2025-04-04" },
      { kind: "x", from: "2025-03-04", to: "2025-06-04", how: "stale" },
      { kind: "x", from: "2025-02-04", to: "2025-07-04", how: "stale" },
      { kind: "x", from: "2025-01-04", to: "2025-08-04", how: "acknowledge" },
    ],
    steps: FIRST_TO_LAST,
  },
];

/**
 * Samples where a block names a write only by following an end to it: with `endOrigins` giving back
 * what it is given, each fails, by one of the kinds named. None was found where an `ack/<j>` or a
 * `previous/<k>` would: the first names what gives a stop point at its ends already, and the unit
 * tests of the entries hold the second.
 */
const FOLLOWED: Record<string, Sample> = {
  "item.created impact": {
    writes: [
      { kind: "both", from: "2025-04-22" },
      { kind: "x", from: "2025-05-22" },
      { kind: "both", from: "2025-02-22" },
      { kind: "both", from: "2025-02-04", to: "2025-09-13" },
    ],
    steps: [],
  },
  "item.refreshed current and impact, deletion.confirmed results": {
    writes: [
      { kind: "both", from: "2025-02-04" },
      { kind: "x", from: "2025-03-04" },
      { kind: "x", from: "2025-04-13" },
      { kind: "both", from: "2025-02-13" },
      { kind: "y", from: "2025-02-20", to: "2025-05-20", how: "stale" },
    ],
    steps: [1, 0, 2].map((pick) => ({ pick, cancel: false })),
  },
  "deletion.confirmed results, the last one withdrawn": {
    writes: [
      { kind: "both", from: "2025-02-04" },
      { kind: "x", from: "2025-03-04" },
      { kind: "x", from: "2025-04-13" },
      { kind: "both", from: "2025-02-13" },
    ],
    // The third one confirmed and withdrawn, over the row the first two left.
    steps: [1, 0, 2, 2].map((pick) => ({ pick, cancel: true })),
  },
};

describe.each(TABLES.map((t) => t.name))("%s", (name) => {
  it.each(Object.entries(FOLLOWED))("an end followed: %s", async (_, x) => {
    await run(name, x);
  });

  it("every kind of block that keeps a day, made and looked at", async () => {
    reset();
    for (const x of EVERY_KIND) await run(name, x);
    const kinds = Object.keys(checked);
    for (const k of KINDS) expect(kinds, k).toContain(k);
    for (const k of KEPT) expect(kept[k] ?? 0, k).toBeGreaterThan(0);
  });

  it.each(FAILED.map((x, i) => [i, x] as const))("a sample it failed on (%i)", async (_, x) => {
    await run(name, x);
  });

  it("no day only a carried out deletion's write stated is left in the log", async () => {
    reset();
    let samples = 0;
    let hits = 0;
    await fc.assert(
      fc.asyncProperty(sample, async (x) => {
        const after = await run(name, x);
        samples++;
        if (after > 0) hits++;
      }),
      {
        numRuns: RUNS,
        seed: SEED,
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    console.log(name, JSON.stringify({ seed: SEED, samples, hits, kept, checked }));
    // A deletion carried out with another confirmed before it: where the days could be left.
    // Which kinds of block a seed's few samples make is chance; the fixed samples above make them.
    if (process.env["PROP_PATH"] === undefined) expect(hits / samples).toBeGreaterThan(0.4);
  });
});
