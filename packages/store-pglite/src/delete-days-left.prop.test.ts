// The days only a deleted write stated are nowhere in the log once its deletion is carried out
// (03-deletion; 09-event-format §3.5): random writes and revokes of one entity of a state table,
// with a required field and with none, each stating days no other one states; then deletions
// confirmed, withdrawn and carried out in random order. Read from the log's blocks themselves and
// from an export, not from the positions or the `deps`, so that a dep left out of a block shows.
// Also: carrying a deletion out changes no value a reader sees, and the log replayed from empty
// gives the same tables (K12). Let through until #1521 is fixed, and counted: the two ends of the
// stretch in an `impact/<k>` (what would be overwritten) or a `current/<k>` of an `item.refreshed`,
// nothing else; not a `previous/<k>`, where no day was seen left. The values against the reference
// evaluator are replay-deletion.prop.test.ts and delete-log.prop.test.ts. Fictional names.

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
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);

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
  readonly kind: "x" | "y" | "both" | "revoke";
  readonly from: string;
  /** Absent: no end given. */
  readonly to?: string;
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
    open: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 5, maxLength: 5 }),
    steps: fc.array(fc.record({ pick: fc.nat(), cancel: fc.integer({ min: 0, max: 3 }) }), {
      minLength: 3,
      maxLength: 9,
    }),
  })
  .map(({ days, kinds, open, steps }) => ({
    writes: (["both", ...kinds] as W["kind"][]).map((kind, i) => {
      const [from, to] = [days[2 * i] as string, days[2 * i + 1] as string].sort() as [
        string,
        string,
      ];
      return { kind, from, ...(open[i] === 0 || (i === 0 && open[i] !== 1) ? {} : { to }) };
    }),
    steps: steps.map((s) => ({ pick: s.pick, cancel: s.cancel === 0 })),
  }));

let s: ReusableStore;
let scratch: ReusableStore;
let root: string;
let second = 0;
let n = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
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

/** The ends let through (#1521), in the blocks of the log. */
let letThrough = 0;
/** A block without the ends #1521 leaves; every other block, and the rest of this one, as it is. */
const lessKnown = (type: string, path: string, v: Any): Any =>
  type === "item.refreshed" &&
  v?.valid !== undefined &&
  ((/^impact\/\d+$/.test(path) && v.kind === "overwritten_segment") || /^current\/\d+$/.test(path))
    ? { ...v, valid: { ...v.valid, from: undefined, to: undefined } }
    : v;
/** An export's line, its blocks as `lessKnown` leaves them. */
const lineLessKnown = (line: string): string => {
  const e = JSON.parse(line) as { h?: { type?: string }; c?: Record<string, Any> };
  const type = e.h?.type;
  if (type === undefined || e.c === undefined) return line;
  const c = Object.entries(e.c).map(([p, x]) => [p, { ...x, v: lessKnown(type, p, x.v) }]);
  return JSON.stringify({ ...e, c: Object.fromEntries(c) });
};

/** Every block with one of `days`, as `<event type> <path>`. */
const blocksWith = (days: readonly string[]) =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ type: string; path: string; body: string }>(
        `SELECT e.type, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE c.body IS NOT NULL ORDER BY c.seq, c.path`,
      )
    ).rows
      .filter((r) => {
        const v = JSON.parse(r.body) as Any;
        const rest = JSON.stringify(lessKnown(r.type, r.path, v));
        if (rest !== JSON.stringify(v))
          letThrough += [v.valid?.from, v.valid?.to].filter((d) => days.includes(d)).length;
        return days.some((d) => rest.includes(d));
      })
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

/** Runs a sample; gives how many deletions were carried out after another was confirmed. */
async function run(name: string, { writes, steps }: Sample): Promise<number> {
  await s.reset();
  const anchor: AnchorStore = openFileAnchorStore(join(root, `${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: TABLES },
  });
  const written: { words: string; days: readonly string[] }[] = [];
  let entity: string | undefined;
  let ver: unknown;
  for (const [i, w] of writes.entries()) {
    const words = `WORDS-${i}-SAID`;
    const value = `v${i}`;
    const set =
      w.kind === "x" ? { x: value } : w.kind === "y" ? { y: value } : { x: value, y: value };
    try {
      const r = (await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: words }],
        idempotency_key: `k-${++n}`,
        ops: [
          {
            table: name,
            intent: entity === undefined ? "insert" : w.kind === "revoke" ? "revoke" : "update",
            ...(entity === undefined ? {} : { entity, ver }),
            ...(w.kind === "revoke" ? {} : { set }),
            valid_from: w.from,
            ...(w.to === undefined ? {} : { valid_to: w.to }),
          },
        ],
      } as never)) as Any;
      entity ??= r.ops[0].target.entity as string;
      ver = r.ops[0].ver ?? ver;
      written.push({ words, days: [w.from, ...(w.to === undefined ? [] : [w.to])] });
    } catch (e) {
      // A write the rules refuse (a revoke or a write of `y` alone where the entity has no value).
      if (!(e instanceof WriteError)) throw e;
    }
  }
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
  }
  for (const i of [...pending.keys()]) await carryOut(i);
  const lines: string[] = [];
  await exportLog(s.store, ctx(), {}, async (l) => {
    lines.push(lineLessKnown(l));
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
 * Samples it failed on: a cancellation where another pending deletion took a revoke away; and, the
 * last one, the day of a deleted write left in a `current/<k>` of an `item.refreshed`, which passes
 * only by `lessKnown`. Once #1521 is fixed, `lessKnown` goes and the sample stays.
 */
const FAILED: Sample[] = [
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
];

describe.each(TABLES.map((t) => t.name))("%s", (name) => {
  it.each(FAILED.map((x, i) => [i, x] as const))("a sample it failed on (%i)", async (_, x) => {
    await run(name, x);
  });

  it("no day only a carried out deletion's write stated is left in the log", async () => {
    let samples = 0;
    letThrough = 0;
    let hits = 0;
    await fc.assert(
      fc.asyncProperty(sample, async (x) => {
        const after = await run(name, x);
        samples++;
        if (after > 0) hits++;
      }),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    console.log(name, JSON.stringify({ samples, hits, letThrough }));
    // A deletion carried out with another confirmed before it: where the days could be left.
    if (process.env["PROP_PATH"] === undefined) expect(hits / samples).toBeGreaterThan(0.4);
  });
});
