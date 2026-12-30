// Which filled stretches a deletion takes (03-data-model/03-deletion.md «Other», the row for the
// constant `backfill`), told by the days alone: every request states days of its own, so each end
// of a stretch says whose it is. Random writes, some by one who had not seen the last, decisions
// and undos on one entity of a state table; a schema switch fills a constant where a field has no
// value; more writes; then some of the requests are deleted. A stretch goes when one of its
// ends is a day of a deleted request, and besides only where an item of one ends there; carried out, nothing those requests said, days included, is
// anywhere in the database; cancelled, everything reads as before; and the log replays the same at
// each step. Fictional data.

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
  JudgeError,
  pending,
  previewDeletion,
  resolve,
  schemaDraft,
  WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { constantsNamedForTests } from "@fluxvita/saveslot-kernel/testing";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  checkEndsNow,
  endsMayBeUnnamed,
} from "../../test-backend/src/interval-ends-off.fixture.ts";
import { takeFilledRows } from "./testing/filled-rows-taken.fixture.ts";
import { listedOfOtherRows } from "./testing/listed-rows.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 260_000 });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
fc.configureGlobal({
  interruptAfterTimeLimit: 240_000,
  markInterruptAsFailure: true,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
});

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
takeFilledRows();
let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let root: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const rows = <R = Any>(sql: string, p: readonly unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, p as never)).rows);
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-filled-prop-"));
  s = await openReusable("saveslot-filled-prop-");
  ra = await openReusable("saveslot-filled-prop-a-");
  rb = await openReusable("saveslot-filled-prop-b-");
}, 240_000);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
  rmSync(root, { recursive: true, force: true });
}, 240_000);

const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });
async function draft(base_version: number | null, owner: Op) {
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
          time: { type: "state", granularity: "date" },
          fields: [text("amount", { required: true }), text("owner", owner), text("note")],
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
}

const step = fc.record({
  how: fc.constantFrom("write", "write", "write", "stale", "take", "undo"),
  at: fc.nat({ max: 11 }),
  days: fc.option(fc.integer({ min: 1, max: 6 }), { nil: undefined }),
  set: fc.uniqueArray(fc.constantFrom("amount", "owner", "note"), { minLength: 1, maxLength: 2 }),
  clear: fc.boolean(),
});
type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;
/** The days of request `j`: no other request has one of them, nor the clock (a deletion's due day). */
const dayOf = (slot: number, j: number, end: 0 | 1) =>
  new Date(Date.UTC(2020, 0, 1 + slot * 40 + j * 2 + end)).toISOString().slice(0, 10);
/** The first undo and what it took back deleted: the filled stretch ends where theirs stopped. */
const change = (how: Step["how"], at: number, set: Step["set"] = []): Step => ({
  how,
  at,
  days: undefined,
  set,
  clear: false,
});
const UNDONE_TWICE: [
  { owner: boolean; at: number; split: "none" },
  Step[],
  Step[],
  number[],
  "executed",
  boolean,
] = [
  { owner: false, at: 1, split: "none" },
  [change("write", 0, ["amount"]), change("undo", 1), change("stale", 4, ["note", "owner"])],
  [change("undo", 2)],
  [1, 2],
  "executed",
  false,
];
/** Refused by the rules: the request leaves nothing. */
const refused = (e: unknown) => {
  if (!(e instanceof WriteError || e instanceof JudgeError)) throw e;
};

// `ending`: the last two requests undo one from before the switch and write with no end given, by one
// who had not seen it, so that many end where a filled stretch does; half of them written as releases
// before 0.7.0 did, the constant named itself (09-event-format §3.5). A seed of its own.
const property = (ending: boolean) => async () => {
  /** Runs in which a write named the constant itself. */
  let named = 0;
  // Told apart: a deletion that takes one filled stretch and leaves another.
  let apart = 0;
  let skipped = 0;
  /** Undos that waited and were confirmed. */
  let undone = 0;
  const said = new Map<number, { words: string; days: string[]; seq: number }>();
  const run = async (
    first: { owner: boolean; at: number; split: "none" | "any" | "first" },
    before: readonly Step[],
    after: readonly Step[],
    picks: readonly number[],
    how: "executed" | "cancelled",
    old: boolean,
  ) => {
    await s.reset();
    minute = 0;
    said.clear();
    anchor = openFileAnchorStore(join(root, `anchor-${++n}.json`));
    await createTenant(s.store, ctx());
    await draft(null, {});
    let sv = 1;
    let j = 0;
    let entity: string | undefined;
    const vers: string[] = [];
    const seqs: number[] = [];
    const put = async (op: Op, days: string[]) => {
      const words = `word${String(j).padStart(2, "0")}said`;
      const r: Any = await write(s.store, ctx(), {
        sv,
        evidence: [{ kind: "user_message", text: words }],
        ops: [{ table: "budget", ...op }],
      } as never);
      said.set(j, { words, days, seq: r.seq });
      const o = r.ops[0];
      entity ??= o.target.entity;
      if (o.ver !== undefined) vers.push(o.ver);
      seqs.push(r.seq);
    };
    const zero = dayOf(first.at, 0, 0);
    await put(
      {
        intent: "insert",
        valid_from: zero,
        set: {
          amount: "a00",
          ...(first.owner && first.split === "none" ? { owner: "o00" } : {}),
        },
      },
      [zero],
    );
    // Another entity, which no deletion here takes anything from: filled in three stretches, on days
    // no other request has, and after the switch a write in each, by one who had not seen the last.
    const beside = { entity: "", seen: "" };
    const besides = async (words: string, op: Op) => {
      const r: Any = await write(s.store, ctx(), {
        sv,
        evidence: [{ kind: "user_message", text: words }],
        ops: [
          {
            table: "budget",
            ...(beside.entity === ""
              ? { intent: "insert" }
              : { entity: beside.entity, ver: beside.seen, intent: "update" }),
            ...op,
          },
        ],
      } as never);
      return r.ops[0];
    };
    const made = await besides("beside", {
      valid_from: "2018-01-01",
      set: { amount: "b", owner: "b" },
    });
    beside.entity = made.target.entity;
    beside.seen = made.ver;
    for (const month of ["03", "06", "09"])
      beside.seen = (
        await besides(`beside ${month}`, {
          valid_from: `2018-${month}-02`,
          valid_to: `2018-${month}-22`,
          set: { owner: null },
        })
      ).ver;
    const nameBeside = async () => {
      for (const month of ["03", "06", "09"])
        for (const from of ["12", "07"])
          await besides(`beside ${month} ${from}`, {
            valid_from: `2018-${month}-${from}`,
            valid_to: from === "12" ? "next_change" : `2018-${month}-15`,
            set: { owner: `b${from}` },
          });
    };
    const take = async (x: Step) => {
      j++;
      if (x.how === "take") {
        const open = await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict' AND target_row = $1 ORDER BY id",
          [entity],
        );
        const id = open[x.at % Math.max(1, open.length)]?.id;
        if (id === undefined) return;
        const i: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), {
          id,
          item_ver: i.item_ver,
          decision: "take_candidate",
          candidate: 0,
        } as never);
        return;
      }
      if (x.how === "undo") {
        await put({ entity, revert: { undo: seqs[x.at % seqs.length] } }, []);
        // One that takes days' values away waits: confirmed.
        for (const { id } of await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'awaiting_confirmation' AND target_row = $1",
          [entity],
        )) {
          const i: Any = await pending(s.store, ctx(), { id } as never);
          await resolve(s.store, ctx(), {
            id,
            item_ver: i.item_ver,
            decision: "confirm",
          } as never);
          undone++;
        }
        return;
      }
      const from = dayOf(x.at, j, 0);
      const to = x.days === undefined ? undefined : dayOf(x.at + x.days, j, 1);
      const nn = String(j).padStart(2, "0");
      await put(
        {
          entity,
          intent: "update",
          ver: x.how === "stale" ? vers[0] : vers.at(-1),
          valid_from: from,
          ...(to === undefined ? {} : { valid_to: to }),
          set: Object.fromEntries(
            x.set.map((f) => [f, x.clear && f !== "amount" ? null : `${f[0]}${nn}`]),
          ),
        },
        [from, ...(to === undefined ? [] : [to])],
      );
    };
    // Two filled stretches, told apart by construction: the field given on a part in the middle only;
    // `first`: and the request deleted states the beginning of the earlier one alone.
    if (first.split !== "none")
      await take({ how: "write", at: first.at + 3, days: 2, set: ["owner"], clear: false });
    for (const x of before) await take(x).catch(refused);
    await draft(1, { required: true, backfill: { const: "unset" } });
    sv = 2;
    const filled = (
      await rows<{ path: string; body: string }>(
        "SELECT path, body FROM log_content WHERE path LIKE 'backfill/%' ORDER BY path",
      )
    )
      .filter((x) => JSON.parse(x.body).entity === entity)
      .map((x) => ({ path: x.path, ends: Object.values(JSON.parse(x.body).valid) as string[] }));
    if (ending && old) {
      constantsNamedForTests(true);
      endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them, naming the constant");
    }
    try {
      await nameBeside();
      for (const x of after) await take(x).catch(refused);
      if (ending) {
        const at = picks[0] as number;
        await take(change("undo", 1 + (at % Math.max(1, seqs.length - 1)))).catch(refused);
        await take(change("stale", at % 12, ["owner"])).catch(refused);
      }
    } finally {
      constantsNamedForTests(false);
    }
    if (
      (
        await rows(
          `SELECT 1 FROM block_deps d JOIN log_content c ON c.seq = d.dep_event
             JOIN log_events e ON e.seq = d.seq
           WHERE c.path LIKE 'backfill/%' AND d.path LIKE 'span/%' AND e.target_row = $1`,
          [entity],
        )
      ).length > 0
    )
      named++;

    const table = async () =>
      (
        await rows<{ r: Any }>(
          `SELECT to_jsonb(x) - 'last_ver' AS r FROM "${
            (
              await rows(
                "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
              )
            ).map((x) => JSON.parse(x.body).tables[0].physical.table)[0]
          }" x`,
        )
      )
        .map((x) => (typeof x.r === "string" ? x.r : JSON.stringify(x.r)))
        .sort();
    const was = await table();
    const all = [...said.values()];
    const chosen = first.split === "first" ? [0] : picks;
    const gone = [...new Set(chosen.map((p) => all[p % all.length] as (typeof all)[number]))];
    const sources = await rows<{ id: string }>(
      `SELECT DISTINCT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND (${gone.map((_, i) => `c.body LIKE $${i + 1}`).join(" OR ")})`,
      gone.map((x) => `%${x.words}%`),
    );
    expect(sources).toHaveLength(gone.length);
    let d: Any;
    try {
      const { binding } = await previewDeletion(s.store, {
        sources: sources.map((x) => x.id),
      } as never);
      d = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${n}` } as never);
    } catch (e) {
      // Still refused whole (07-scope-v1 «7. Deletion»): an undo made after the switch of a write
      // the constant lay over, which gives something back only once the constant is gone; and a
      // write the deletion turns into a conflict's candidate, which would open an item.
      const kind = (e as Any)?.detail?.kind;
      if (kind !== "item_numbered_anew" && kind !== "succeeded_as_conflict") throw e;
      skipped++;
      return;
    }
    expect(await s.store.read(listedOfOtherRows)).toEqual([]);
    const [p] = await rows<{ body: string }>(
      "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions'",
    );
    const listed = (JSON.parse(p?.body as string) as { path: string }[])
      .map((x) => x.path)
      .filter((x) => x.startsWith("backfill/"));
    // Every stretch with a day the requests stated; and besides, only one with a day an item of theirs
    // has as an end, where it stopped at another's (03-deletion «Other», its sources).
    const days = new Set(gone.flatMap((x) => x.days));
    const endingOn = (ds: ReadonlySet<string>) =>
      filled.filter((x) => x.ends.some((e) => ds.has(e))).map((x) => x.path);
    const ended = new Set(days);
    for (const { body } of await rows<{ body: string }>(
      `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.op = ANY($1) AND c.body IS NOT NULL`,
      [gone.map((x) => x.seq)],
    ))
      for (const day of body.match(/\d{4}-\d{2}-\d{2}/g) ?? []) ended.add(day);
    expect(listed).toEqual(expect.arrayContaining(endingOn(days)));
    expect(endingOn(ended)).toEqual(expect.arrayContaining(listed));
    if (listed.length > 0 && listed.length < filled.length) apart++;
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
    if (how === "cancelled") {
      await cancelDeletion(s.store, anchor, ctx(), {
        id: d.deletion.id,
        request: { content: "cancel" },
      } as never);
      expect(await table()).toEqual(was);
    } else {
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d.deletion.id,
        now: now(),
      } as never);
      const tables = await rows<{ t: string }>(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
      );
      for (const m of gone.flatMap((x) => [x.words, ...x.days]))
        for (const { t } of tables)
          expect(
            await rows(`SELECT x::text AS x FROM "${t}" x WHERE x::text LIKE $1 LIMIT 1`, [
              `%${m}%`,
            ]),
            `${m} in ${t}`,
          ).toEqual([]);
    }
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
  };
  const checked = async (...history: Parameters<typeof run>) => {
    // One that failed before this has left its findings: they are not this one's.
    await checkEndsNow().catch(() => {});
    await run(...history);
    await checkEndsNow();
  };
  const runs = propRuns(ending ? 20 : 30);
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        owner: fc.boolean(),
        at: fc.nat({ max: 11 }),
        split: fc.constantFrom("none" as const, "any" as const, "first" as const),
      }),
      fc.array(step, { minLength: 1, maxLength: 6 }),
      fc.array(step, { maxLength: 2 }),
      fc.array(fc.nat(), { minLength: 1, maxLength: 2 }),
      fc.constantFrom("executed" as const, "cancelled" as const),
      fc.boolean(),
      checked,
    ),
    {
      numRuns: runs,
      ...(ending && SEED === undefined ? { seed: 908 } : {}),
      examples: ending ? [] : [UNDONE_TWICE],
    },
  );
  expect(apart).toBeGreaterThanOrEqual(runs * 0.05);
  expect(undone).toBeGreaterThanOrEqual(runs * 0.05);
  if (ending) expect(named).toBeGreaterThanOrEqual(runs * 0.1);
  else expect(named).toBe(0);
  expect(skipped).toBeLessThanOrEqual(runs * 0.1);
};
it(
  "a filled stretch goes with the requests that stated its ends, and those ending there",
  property(false),
);
it("and with later requests that end where a filled stretch does", property(true));
