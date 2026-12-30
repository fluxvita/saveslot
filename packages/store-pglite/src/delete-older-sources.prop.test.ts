// What a deletion lists of a write's own request, over random requests citing older sources
// (`source_ref`) beside evidence of their own, with and without `evidence_by_field`: worked out
// here from the request alone (09-event-format §5.1, §5.7), not from the blocks that record what is
// cited. The fixed shapes are in delete-older-sources.test.ts.

import { write } from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { expect, it } from "vitest";
import {
  type Any,
  carryOut,
  ctx,
  remove,
  replaysTheSame,
  restart,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });
const RUNS = propRuns(40);
const SEED = Number(process.env["PROP_SEED"] ?? Math.floor(Math.random() * 2 ** 31));
useStores();

const rows = (q: string, p: unknown[] = []): Promise<Any[]> =>
  store().read(async (tx) => (await tx.query(q, p as never)).rows as Any[]);

/** Of three older sources; the fourth segment, when there, is the request's own. */
const OLDER = [901, 902, 903];
const OWN = 990;
const some = fc.uniqueArray(fc.nat({ max: 7 }), { minLength: 1, maxLength: 2 });
const op = fc.record({
  insert: fc.nat({ max: 3 }).map((n) => n === 0),
  title: fc.constantFrom("same", "same", "new"),
  word: fc.constantFrom("none", "same", "same", "new"),
  day: fc.boolean(),
  named: fc.boolean(),
  /** Which segments each key points at, taken modulo their number; absent: not pointed at. */
  by: fc.option(fc.record({ title: some, word: some, valid: some }, { requiredKeys: [] }), {
    nil: undefined,
    freq: 3,
  }),
});
const request = fc.record({
  cites: fc.uniqueArray(fc.constantFrom(...OLDER), { minLength: 1, maxLength: 3 }),
  own: fc.nat({ max: 3 }).map((n) => n > 0),
  ops: fc.array(op, { minLength: 1, maxLength: 2 }),
  /** Which segment goes; undefined: the last, the request's own where there is one. */
  deleted: fc.option(fc.nat(), { nil: undefined, freq: 1 }),
});

type Request = typeof request extends fc.Arbitrary<infer R> ? R : never;
const NOTHING = { insert: false, title: "same", word: "same", day: false, named: false } as const;
/** What must be covered, every run: together they reach each count of `seen`. */
const FIXED: readonly Request[] = [
  // An op that changes nothing beside one that does; the older source both cite goes.
  {
    cites: [901],
    own: false,
    ops: [
      { ...NOTHING, by: undefined },
      { ...NOTHING, title: "new", day: true, by: undefined },
    ],
    deleted: 0,
  },
  // The request's own source goes, the day pointed at the older one, which stays.
  {
    cites: [902],
    own: true,
    ops: [{ ...NOTHING, title: "new", day: true, by: { valid: [0], title: [1] } }],
    deleted: undefined,
  },
];

it("lists what the deleted source gave, whether or not a value rests on it", async () => {
  const none = { heads: 0, bases: 0, ownDeleted: 0, kept: 0 };
  let seen = { ...none };
  const check = async (x: Request) => {
    await restart();
    await row("state");
    const insert = (said: string, set: Any): Promise<Any> =>
      write(store(), ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: said }],
        ops: [{ table: "t", intent: "insert", valid_from: "2026-01-04", set }],
      } as never) as Any;
    const refs: Any[] = [];
    for (const n of OLDER) {
      await insert(`said ${n}.`, { title: `row ${n}` });
      const [s] = await rows("SELECT source_id AS id FROM sources ORDER BY seq DESC LIMIT 1");
      refs.push({ kind: "source_ref", id: s.id });
    }
    const at: Any[] = [];
    for (const i of [0, 1]) {
      const w = await insert(`entity ${i}`, { title: "t", word: "w" });
      at.push({ entity: w.ops[0].target.entity, ver: w.ops[0].ver });
    }
    const segments = [...x.cites, ...(x.own ? [OWN] : [])];
    const given = x.ops.map((o, i) => {
      const set: Any = {
        title: o.insert || o.title === "new" ? `title ${i}` : "t",
        ...(o.word === "none" ? {} : { word: o.word === "new" ? `word ${i}` : "w" }),
      };
      const keys = Object.entries(o.by ?? {}).filter(([k]) => (k === "valid" ? o.day : k in set));
      const by = Object.fromEntries(
        keys.map(([k, ns]) => [k, [...new Set(ns.map((n) => n % segments.length))]]),
      ) as Record<string, number[]>;
      return { o, set, by };
    });
    const w: Any = await write(store(), ctx(), {
      sv: 1,
      evidence: [
        ...x.cites.map((n) => refs[OLDER.indexOf(n)]),
        ...(x.own ? [{ kind: "user_message", text: `said ${OWN}.` }] : []),
      ],
      ops: given.map(({ o, set, by }, i) => ({
        table: "t",
        ...(o.insert ? { intent: "insert" } : { intent: "update", ...at[i] }),
        ...(o.insert && o.named ? { as: `name${i}` } : {}),
        ...(o.insert || o.day ? { valid_from: `2026-07-1${i}` } : {}),
        set,
        ...(Object.keys(by).length > 0 ? { evidence_by_field: by } : {}),
      })),
    } as never);

    const paths = (
      await rows(
        `SELECT path FROM log_content WHERE seq = $1 AND body IS NOT NULL AND (path IN ('task', 'request_key')
           OR path ~ '^ops/[0-9]+/(valid|refs|set/.*)$') ORDER BY path COLLATE "C"`,
        [w.seq],
      )
    ).map((r) => r.path as string);
    const based = new Set(
      (
        await rows(
          `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.op = $1 AND e.type = 'write.base'`,
          [w.seq],
        )
      ).map((r) => JSON.parse(r.body).op_index as number),
    );
    const gone = segments[(x.deleted ?? segments.length - 1) % segments.length] as number;
    const FIELD: Record<string, string> = { f1: "title", f2: "word" };
    const expected = paths.filter((p) => {
      const m = /^ops\/(\d+)\/(valid|refs|set\/(f\d+))$/.exec(p);
      if (m === null || m[2] === "refs") return true;
      const i = Number(m[1]);
      const { o, by } = given[i] as (typeof given)[number];
      const key = m[2] === "valid" ? "valid" : (FIELD[m[3] as string] as string);
      // An op without a base write: its own evidence clears its day, whatever it points at.
      if (key === "valid" && !based.has(i) && gone === OWN) return true;
      if (key === "valid" && !o.insert && !o.day) return false;
      const pointed = by[key];
      return pointed === undefined || pointed.some((n) => segments[n] === gone);
    });

    const d = await remove(gone);
    const [c] = await rows(
      `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'positions'
       WHERE e.type = 'deletion.confirmed'`,
    );
    const listed = (JSON.parse(c.body) as { seq: number; path: string }[])
      .filter((p) => p.seq === w.seq)
      .map((p) => p.path);
    expect(listed).toEqual(expected);
    await carryOut(d);
    await replaysTheSame();
    if (based.size < x.ops.length) seen.heads++;
    if (based.size > 0) seen.bases++;
    if (gone === OWN) seen.ownDeleted++;
    if (expected.length < paths.length) seen.kept++;
  };
  for (const x of FIXED) await check(x);
  for (const [what, n] of Object.entries(seen)) expect(n, `fixed: ${what}`).toBeGreaterThan(0);
  seen = { ...none };
  await fc.assert(fc.asyncProperty(request, check), { numRuns: RUNS, seed: SEED });
  // Only a guard against the generator degrading as a whole, for a false failure below 1e-4: of 160
  // samples 111 to 143 reached each of these three, so none of 40 does with probability 1e-20.
  // `heads` is the fixed cases' alone: 33 of the 160 did, and none of 40 would in 1 run of 10,000.
  const { bases, ownDeleted, kept } = seen;
  for (const [what, n] of Object.entries({ bases, ownDeleted, kept }))
    expect(n, `seed ${SEED}: ${what}`).toBeGreaterThan(0);
}, 600_000);
