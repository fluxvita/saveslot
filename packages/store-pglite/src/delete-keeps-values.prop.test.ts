// What a deletion by source leaves of the values it was not to delete, on rows written before a
// schema switch (03-data-model/03-deletion.md «Replay rules», "Across a schema switch"), read from
// the tables and the log alone and not from the reference evaluator:
// 1. no kept value is lost: each value of a write not deleted reads, or a later kept write's value
//    reads in its place, or the log says why it does not (`excused`);
// 2. a field the preview does not list reads the same before and after the confirmation.
// Half of the histories begin with a conflict in a field group closed by a later write, another
// field of the group then removed. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  JudgeError,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { Hits, propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });
/** Drawn here when none is given, so that a run that passes can say which it was too. */
const SEED = Number(process.env["PROP_SEED"] ?? Math.floor(Math.random() * 2 ** 31));

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
type Field = "load" | "note" | "extra";
const TENANT = `tn_${"5".repeat(26)}`;
const ACTORS = [`u_${"1".repeat(26)}`, `ci_${"2".repeat(26)}`, `ci_${"3".repeat(26)}`] as const;
const DAY = "2026-04-05";

type Step =
  /** `stale`: with the version mark of the first write, not the one read now. */
  | { do: "write"; by: number; field: Field; stale: boolean }
  | { do: "drop" }
  | { do: "unit" }
  | { do: "decide"; take: boolean };
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant("write" as const),
      by: fc.nat(2),
      field: fc.constantFrom<Field>("load", "note", "note", "extra"),
      stale: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ do: "drop" }) },
  { weight: 1, arbitrary: fc.constant<Step>({ do: "unit" }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("decide" as const), take: fc.boolean() }) },
);
const OVERWRITTEN: readonly Step[] = [
  { do: "write", by: 0, field: "note", stale: false },
  { do: "write", by: 1, field: "note", stale: true },
  { do: "write", by: 1, field: "note", stale: false },
  { do: "drop" },
];
/** The two other sides of that conflict, of the later writes. */
const OTHER_SIDES = [true, false, true, ...Array<boolean>(9).fill(false)];
const history = fc.record({
  kind: fc.constantFrom("none", "event", "state"),
  steps: fc
    .tuple(fc.boolean(), fc.array(step, { minLength: 1, maxLength: 7 }))
    .map(([built, more]) => (built ? [...OVERWRITTEN, ...more.slice(0, 3)] : more)),
  /** Which of the later writes' sources are deleted. */
  gone: fc.oneof(
    fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
    fc.constant(OTHER_SIDES),
  ),
});
type History = typeof history extends fc.Arbitrary<infer H> ? H : never;

let s: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-delete-keeps-");
}, 240_000);
afterAll(async () => {
  await s?.close();
});

const rows = <R = Any>(sql: string) => s.store.read(async (tx) => (await tx.query<R>(sql)).rows);

async function run(h: { kind: string; steps: readonly Step[]; gone: readonly boolean[] }) {
  await s.reset();
  const dir = mkdtempSync(join(tmpdir(), "saveslot-delete-keeps-anchor-"));
  try {
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    let minute = 0;
    let n = 0;
    let sv = 0;
    const ctx = (actor: string = ACTORS[0]) =>
      createOpsContext({
        tenant: TENANT,
        actor,
        trigger: null,
        task: "w",
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString(),
        confirmation: null,
      });
    await createTenant(s.store, ctx());
    await registerActors(s.store, ACTORS.slice(1));
    let unit = "kg";
    let extra = true;
    /** The log's end once a field of the group was removed. */
    let dropped: number | undefined;
    const text = (name: string) => ({ name, type: "text", description: name });
    const release = async (drop = false) => {
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          timezone: "UTC",
          base_version: sv === 0 ? null : sv,
          tables: [
            {
              name: "lifts",
              kind: "base",
              description: "lifts",
              time:
                h.kind === "event"
                  ? { type: "event", field: "on" }
                  : h.kind === "state"
                    ? { type: "state", granularity: "date" }
                    : { type: "none" },
              fields: [
                ...(h.kind === "event"
                  ? [{ name: "on", type: "date", required: true, description: "the day" }]
                  : []),
                { name: "load", type: "quantity", unit, scale: 2, description: "load" },
                text("note"),
                ...(extra ? [text("extra")] : []),
              ],
              ...(extra ? { together: [["note", "extra"]] } : {}),
              ...(drop ? { drop_fields: ["extra"] } : {}),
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
      sv = Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
    };
    const send = (by: number, ops: readonly Op[]): Promise<Any> =>
      write(s.store, ctx(ACTORS[by]), {
        sv,
        evidence: [{ kind: "user_message", text: `we said word${n + 1}` }],
        idempotency_key: `k-${++n}`,
        ops,
      } as never);
    /** The one row as read now: a load in grams, whatever its unit. */
    const read = async (by = 0): Promise<{ ver: string; cells: Record<string, unknown> }> => {
      const r: Any = await query(s.store, ctx(ACTORS[by]), { table: "lifts" } as never);
      expect(r.rows).toHaveLength(1);
      const v = r.rows[0].values ?? r.rows[0];
      const load = v.load?.value ?? v.load ?? null;
      return {
        ver: r.rows[0].ver,
        cells: {
          load: load === null ? null : Math.round(Number(load) * (unit === "kg" ? 1000 : 1)),
          note: v.note ?? null,
          ...(extra ? { extra: v.extra ?? null } : {}),
        },
      };
    };

    await release();
    const first = await send(0, [
      {
        table: "lifts",
        intent: "insert",
        ...(h.kind === "state" ? { valid_from: DAY } : {}),
        set: {
          load: { value: "1", unit: "kg" },
          note: "note0",
          extra: "extra0",
          ...(h.kind === "event" ? { on: DAY } : {}),
        },
      },
    ]);
    const at = first.ops[0].target;
    /** The writes that took: what each gave, a load in grams. */
    const wrote: { seq: number; field: Field; value: unknown; n: number; stale: boolean }[] = (
      [
        ["load", 1000],
        ["note", "note0"],
        ["extra", "extra0"],
      ] as const
    ).map(([field, value]) => ({ seq: first.seq, field, value, n: 1, stale: false }));
    for (const x of h.steps) {
      if (x.do === "drop" || x.do === "unit") {
        if (x.do === "drop" && !extra) continue;
        if (x.do === "drop") extra = false;
        else unit = unit === "kg" ? "g" : "kg";
        await release(x.do === "drop");
        if (x.do === "drop")
          dropped = Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0]?.seq);
        continue;
      }
      try {
        if (x.do === "decide") {
          const [o] = await rows(
            "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict' ORDER BY id",
          );
          if (o === undefined) continue;
          const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
          const c = i.candidates?.[0]?.seq ?? i.item?.candidates?.[0]?.seq;
          await resolve(s.store, ctx(), {
            id: o.id,
            item_ver: i.item_ver ?? i.item?.item_ver,
            decision: x.take ? "take_candidate" : "keep_effective",
            ...(x.take && c !== undefined ? { candidate: c } : {}),
          } as never);
          continue;
        }
        if (x.field === "extra" && !extra) continue;
        const k = n + 1;
        const value = x.field === "load" ? 1000 + 10 * k : `${x.field}${k}`;
        const r = await send(x.by, [
          {
            table: "lifts",
            intent: "correct",
            ...(h.kind === "state" ? { entity: at.entity, valid_from: DAY } : { row: at.row }),
            ver: x.stale ? first.ops[0].ver : (await read(x.by)).ver,
            set: {
              [x.field]:
                x.field === "load"
                  ? { value: ((value as number) / 1000).toFixed(2), unit: "kg" }
                  : value,
            },
          },
        ]);
        wrote.push({ seq: r.seq, field: x.field, value, n: k, stale: x.stale });
      } catch (e) {
        // A request this history cannot make (a decision without what it needs, a version gone).
        if (!(e instanceof WriteError || e instanceof JudgeError)) throw e;
      }
    }

    const numbers = [...new Set(wrote.map((x) => x.n))].filter((k) => k > 1);
    const deleted = new Set(numbers.filter((_, i) => h.gone[i % h.gone.length]));
    if (deleted.size === 0) return undefined;
    const ids = (
      await rows<{ id: string; body: string }>(
        `SELECT s.source_id AS id, c.body FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text'`,
      )
    )
      .filter((x) => [...deleted].some((k) => new RegExp(`word${k}(?!\\d)`).test(x.body)))
      .map((x) => x.id);
    expect(ids).toHaveLength(deleted.size);
    const before = (await read()).cells;
    const p: Any = await previewDeletion(s.store, { sources: ids } as never);
    await confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle: "dc_1" } as never);
    const after = (await read()).cells;
    return { p, before, after, wrote, deleted, dropped };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What a value reads as: a load in grams, whatever unit it is told in. */
const told = (v: Any): unknown =>
  v === undefined || v === null
    ? null
    : v.unit === undefined
      ? v
      : Math.round(Number(v.value) * (v.unit === "kg" ? 1000 : 1));

type Ran = NonNullable<Awaited<ReturnType<typeof run>>>;

/** The values of the kept writes that read nowhere, with no reason for it in the log. */
async function lost({ before, after, wrote, deleted, dropped }: Ran): Promise<string[]> {
  const log = (
    await rows<{
      seq: unknown;
      op: unknown;
      type: string;
      path: string | null;
      body: string | null;
    }>(
      `SELECT e.seq, COALESCE(e.op, e.seq) AS op, e.type, c.path, c.body FROM log_events e LEFT JOIN log_content c ON c.seq = e.seq
       WHERE e.type LIKE 'item.%' OR e.type IN ('write.base', 'schema.switched') ORDER BY e.seq`,
    )
  ).map((x) => ({ ...x, seq: Number(x.seq), op: Number(x.op) }));
  const open = new Set(
    (await rows("SELECT id FROM pending_items WHERE state = 'open'")).map((x) => x.id),
  );
  // Each item's contributions, and how it was closed, by the log.
  const items = new Map<
    string,
    {
      of: Set<string>;
      decided?: true;
      switched?: true;
      overwrittenBy?: number;
      hadRead?: boolean;
    }
  >();
  const itemAt = new Map<number, string>();
  for (const x of log.filter((x) => x.type.startsWith("item.") && x.path === "target")) {
    const t = JSON.parse(x.body as string);
    itemAt.set(x.seq, t.item);
    const i = items.get(t.item) ?? { of: new Set<string>() };
    items.set(t.item, {
      ...i,
      ...(x.type === "item.resolved" ? { decided: true } : {}),
      ...(t.reason === "schema_switched" ? { switched: true } : {}),
      ...(t.reason === "overwritten"
        ? { overwrittenBy: t.by_event, hadRead: t.writer_had_read === true }
        : {}),
    });
  }
  const names: Record<string, Field> = {};
  const compiled = await rows<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled'",
  );
  for (const c of compiled)
    for (const f of JSON.parse(c.body).tables[0].fields) names[f.id] = f.name;
  for (const x of log)
    if (/^candidates\//.test(x.path ?? "")) {
      const c = JSON.parse(x.body as string);
      for (const y of c.items ?? [])
        items.get(itemAt.get(x.seq) as string)?.of.add(`${c.event}/${names[y.field]}`);
    }
  const baseOf = (seq: number) => log.find((x) => x.type === "write.base" && x.op === seq)?.seq;
  const itemsOf = (w: Ran["wrote"][number]) =>
    [...items].filter(([, i]) => i.of.has(`${baseOf(w.seq)}/${w.field}`));
  const kept = wrote.filter((w) => !deleted.has(w.n));
  const unit = (f: Field) => (f === "load" ? "load" : "note, extra");
  return kept
    .filter((w) => w.field in after && after[w.field] !== w.value)
    .filter((w) => {
      const reads = kept.find((x) => x.field === w.field && x.value === after[w.field]);
      if (reads === undefined) return true;
      // Covered by a later write.
      if (reads.seq > w.seq) return false;
      // A person chose: against it, or for what reads.
      if ([w, reads].some((x) => itemsOf(x).some(([, i]) => i.decided))) return false;
      // Its item is open, or a switch superseded it.
      if (itemsOf(w).some(([id, i]) => open.has(id) || i.switched)) return false;
      // At odds with another kept write, and one of:
      // - its item was closed by a write now deleted that had read it (it is not opened again,
      //   03-deletion «Cancelling a deletion and the grace period»);
      // - its item was closed by a kept write that had read it and gave another field of its unit,
      //   and it did not read before the deletion either;
      // - it had none and a field of its unit was then removed (superseded at that switch,
      //   03-deletion «Replay rules», "Across a schema switch").
      const its = itemsOf(w);
      const closedByDeleted = its.some(([, i]) =>
        wrote.some((x) => deleted.has(x.n) && baseOf(x.seq) === i.overwrittenBy),
      );
      const closedByKept =
        before[w.field] !== w.value &&
        its.some(
          ([, i]) =>
            i.hadRead === true &&
            kept.some(
              (x) =>
                x.field !== w.field &&
                unit(x.field) === unit(w.field) &&
                baseOf(x.seq) === i.overwrittenBy,
            ),
        );
      const removed = its.length === 0 && unit(w.field) !== "load" && w.seq < (dropped ?? 0);
      const rival = kept.some(
        (x) => unit(x.field) === unit(w.field) && x.seq < w.seq && x.seq > (kept[0]?.seq ?? 0),
      );
      return !(w.stale && rival && (closedByDeleted || closedByKept || removed));
    })
    .map((w) => `${w.field} ${w.value}, reads ${after[w.field]}`);
}

it("a deletion loses no value it was not to delete, and the preview tells of every change", async () => {
  // A hit: the conflict overwritten before the switch, with both of its other sides deleted.
  // The fixed histories make it every run; the share is only a guard against the generator degrading
  // as a whole. It is drawn in half the samples, with those sources in 0.5 + 0.5 / 8 of them, so in
  // 0.28 at most: fewer than 3 of 60 with probability 8e-7, and 5e-5 were it 0.22; fewer than 6, as
  // a share of 0.1 asked for, with 2e-4 and 5e-3.
  const h = new Hits(0.05);
  const check = async (x: History) => {
    const r = await run(x);
    const built = x.steps.slice(0, 4).every((y, i) => y === OVERWRITTEN[i]);
    h.track(() => {
      if (built && r?.deleted.has(2) && !r.deleted.has(3) && r.deleted.has(4)) h.hit();
    })();
    if (r === undefined) return;
    const [row] = r.p.preview.rows;
    // Only of the fields there are.
    const named = row === undefined ? [] : [row.after, ...(row.after?.spans ?? [])];
    for (const y of named)
      for (const f of Object.keys(y?.values ?? {}))
        expect(["on", ...Object.keys(r.after)]).toContain(f);
    for (const [f, v] of Object.entries(r.after))
      expect(`${f} ${v}`).toBe(
        `${f} ${row === undefined ? r.before[f] : told((row.after?.spans?.[0] ?? row.after)?.values?.[f])}`,
      );
    expect(await lost(r)).toEqual([]);
  };
  // The hit, every run, on each kind of table.
  for (const kind of ["none", "event", "state"] as const)
    await check({ kind, steps: [...OVERWRITTEN], gone: OTHER_SIDES });
  expect(h.hits, "by the fixed histories").toBe(3);
  h.samples = h.hits = 0;
  await fc.assert(fc.asyncProperty(history, check), { numRuns: propRuns(60), seed: SEED });
  h.check();
});

// A field group is one conflict unit: a write of `note` that had read the item closes it with the
// candidate `extra4` in it, which never read. Found with seed 1100082799 (#1852).
it.each(["none", "event", "state"])(
  "on a table of kind %s: a candidate whose item a kept write closed is not lost by a deletion",
  async (kind) => {
    const r = (await run({
      kind,
      steps: [
        { do: "write", by: 0, field: "load", stale: false },
        { do: "write", by: 0, field: "extra", stale: false },
        { do: "write", by: 2, field: "extra", stale: true },
        { do: "write", by: 2, field: "note", stale: false },
      ],
      gone: [true, false, false, false],
    })) as Ran;
    expect(r.before).toEqual({ load: 1020, note: "note5", extra: "extra3" });
    expect(r.after).toEqual({ load: 1000, note: "note5", extra: "extra3" });
    expect(await lost(r)).toEqual([]);
    // Had it read before the deletion, it would be lost by it.
    expect(await lost({ ...r, before: { ...r.before, extra: "extra4" } })).toEqual([
      "extra extra4, reads extra3",
    ]);
  },
);
