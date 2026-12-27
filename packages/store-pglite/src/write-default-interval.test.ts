// A write on a state table given neither a start nor an end (09-event-format §5.7 `valid_sources`):
// its interval, from now to the next change, is the default and nobody's words, so it has no
// source, and deleting the evidence of one field takes that field alone. Given a start, the
// interval has all the op's evidence, or what `evidence_by_field` maps `valid` to
// (03-deletion «Interval parameters»). The head's block that holds the interval as written has the
// same sources, and stays when it has none. Fictional values.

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
  query,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let live: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = (day = "2026-11-10") =>
  new Date(Date.parse(`${day}T08:00:00.000Z`) + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const text = (name: string) => ({ name, type: "text", description: name });

beforeAll(async () => {
  live = await openReusable("saveslot-default-interval-");
  scratch = await openReusable("saveslot-default-interval-scratch-");
  spare = await openReusable("saveslot-default-interval-spare-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-default-interval-anchor-"));
}, T);
afterAll(async () => {
  for (const s of [live, scratch, spare]) await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  await live.reset();
  minute = 0;
  anchor = openFileAnchorStore(join(dir, `${++n}.json`));
  await createTenant(live.store, ctx());
  await schemaDraft(live.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [text("goal"), text("place")],
        },
      ],
    },
  } as never);
}, T);

const say = (words: string) => ({ kind: "user_message", text: words });
/** A plan, walking in the park since October. */
const inserted = (): Promise<Any> =>
  write(live.store, ctx(), {
    sv: 1,
    evidence: [say("walk in the park since October")],
    ops: [
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-10-01",
        set: { goal: "walk", place: "park" },
      },
    ],
  } as never);
const idOf = (r: Any) => ({ entity: r.ops[0].target.entity, ver: r.ops[0].ver });
const on = (r: Any) => ({ intent: "update", table: "plans", ...idOf(r) });
/** A plan, then on 11-10 both fields changed on two pieces of evidence, each mapped to its field. */
async function changed(more: object = {}, map: object = {}) {
  const a = await inserted();
  const b: Any = await write(live.store, ctx(), {
    sv: 1,
    evidence: [say("I swim now"), say("at the lake")],
    ops: [
      {
        ...on(a),
        set: { goal: "swim", place: "lake" },
        evidence_by_field: { goal: [0], place: [1], ...map },
        ...more,
      },
    ],
  } as never);
  return b.seq as number;
}
const rows = (sql: string, params: unknown[] = []): Promise<Any[]> =>
  live.store.read(async (tx) => [...(await tx.query<Any>(sql, params as never)).rows]);
/** The interval's sources of the write at `op`, by where they stand in the request. */
const intervalSources = async (op: number) => {
  const blocks = await rows(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'valid_sources'",
    [op + 3],
  );
  const listed = await rows(
    "SELECT DISTINCT source_seq AS s FROM base_sources WHERE event_seq = $1 AND source_kind = 'interval' ORDER BY s",
    [op + 3],
  );
  const inBlock = blocks.flatMap((b) => JSON.parse(b.body) as number[]).map((s) => s - op - 1);
  expect(listed.map((x) => Number(x.s) - op - 1)).toEqual(inBlock);
  return inBlock;
};
const valuesOn = async (day: string) =>
  ((await query(live.store, ctx(), { table: "plans", valid_at: day } as never)) as Any).rows.map(
    (r: Any) => r.values,
  );
const replays = () => replaysAsLive(live.store, scratch, spare, { exportedAt: now() });

/** Confirms the deletion of `sources`; what carries it out. */
async function confirmed(sources: readonly string[]) {
  const { binding } = await previewDeletion(live.store, { sources: [...sources] } as never);
  await confirmDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${n}_${minute}` });
  return () =>
    executeDeletion(live.store, anchor, {
      tenant: `tn_${"4".repeat(26)}`,
      id: binding.deletion,
      now: now("2027-01-20"),
    } as never);
}
/** The evidence at `k` of the write at `op`. */
const evidenceOf = async (op: number, k: number): Promise<string> =>
  (await rows("SELECT source_id AS id FROM sources WHERE seq = $1", [op + 1 + k]))[0].id;
const pending = async (op: number, k: number) => confirmed([await evidenceOf(op, k)]);
/** Deletes `sources`; `then` holds while it is pending and once carried out. */
async function deletedAll(sources: readonly string[], then: () => Promise<void>) {
  const execute = await confirmed(sources);
  await then();
  await replays();
  await execute();
  await then();
  await replays();
}
const deleted = async (op: number, k: number, then: () => Promise<void>) =>
  deletedAll([await evidenceOf(op, k)], then);

describe("neither a start nor an end given", () => {
  it(
    "the interval has no source; one field's evidence deleted, the other field stays",
    async () => {
      const op = await changed();
      expect(await intervalSources(op)).toEqual([]);
      expect(await valuesOn("2026-11-11")).toEqual([{ goal: "swim", place: "lake" }]);
      await deleted(op, 0, async () => {
        expect(await valuesOn("2026-11-11")).toEqual([{ goal: "walk", place: "lake" }]);
        expect(await readable(op, "ops/0/valid")).toBe(true);
      });
    },
    T,
  );
});

/** Whether the head of `op` still has the block, neither cleared nor listed by a pending deletion. */
const readable = async (op: number, path: string) => {
  const [b] = await rows(
    `SELECT c.body IS NOT NULL AND p.seq IS NULL AS yes
     FROM log_content c LEFT JOIN pending_blocks p ON p.seq = c.seq AND p.path = c.path
     WHERE c.seq = $1 AND c.path = $2`,
    [op, path],
  );
  return b?.yes as boolean | undefined;
};

describe("the interval as written, in the head", () => {
  it(
    "neither end given: it stays, with one piece of the evidence deleted, and with all of it",
    async () => {
      const op = await changed();
      const both = [await evidenceOf(op, 0), await evidenceOf(op, 1)];
      await deletedAll(both, async () => {
        expect(await readable(op, "ops/0/valid")).toBe(true);
        expect(await valuesOn("2026-11-11")).toEqual([{ goal: "walk", place: "park" }]);
      });
    },
    T,
  );

  it(
    "neither end given, a later change then deleted too: the field left runs to the change after",
    async () => {
      // The place is the lake from 11-20 on another's word; the write on 11-10 stops there.
      const a = await inserted();
      const later: Any = await write(live.store, ctx(), {
        sv: 1,
        evidence: [say("from the 20th in the hall")],
        ops: [{ ...on(a), valid_from: "2026-11-20", set: { goal: "row", place: "hall" } }],
      } as never);
      const w: Any = await write(live.store, ctx(), {
        sv: 1,
        evidence: [say("I swim now"), say("at the lake")],
        ops: [
          {
            ...on(later),
            set: { goal: "swim", place: "lake" },
            evidence_by_field: { goal: [0], place: [1] },
          },
        ],
      } as never);
      expect(await valuesOn("2026-11-21")).toEqual([{ goal: "row", place: "hall" }]);
      await pending(w.seq, 0);
      expect(await readable(w.seq, "ops/0/valid")).toBe(true);
      await pending(later.seq, 0);
      expect(await valuesOn("2026-11-21")).toEqual([{ goal: "walk", place: "lake" }]);
      await replays();
    },
    T,
  );

  it(
    "a correction given neither end: it stays as well",
    async () => {
      const op = await changed({ intent: "correct" });
      expect(await intervalSources(op)).toEqual([]);
      const [head] = await rows(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/valid'",
        [op],
      );
      expect(JSON.parse(head.body)).toEqual({
        from: { mode: "corrected_span" },
        to: { mode: "corrected_span" },
      });
      await deleted(op, 0, async () => {
        expect(await readable(op, "ops/0/valid")).toBe(true);
        expect(await valuesOn("2026-11-11")).toEqual([{ goal: "walk", place: "lake" }]);
      });
    },
    T,
  );

  it.each([
    ["a start", { valid_from: "2026-11-10" }],
    ["an end", { valid_to: "2026-12-01" }],
    ["the default written out", { valid_to: "next_change" }],
  ])(
    "%s given: it goes with any of the evidence",
    async (_, more) => {
      const op = await changed(more);
      await deleted(op, 0, async () => expect(await readable(op, "ops/0/valid")).toBe(false));
    },
    T,
  );

  it(
    "every field a no-op: the log does not say whether an end was given, so it goes",
    async () => {
      const a = await inserted();
      const w: Any = await write(live.store, ctx(), {
        sv: 1,
        evidence: [say("still walking")],
        ops: [{ ...on(a), set: { goal: "walk" } }],
      } as never);
      expect(
        await rows("SELECT 1 FROM log_events WHERE op = $1 AND type = 'write.base'", [w.seq]),
      ).toEqual([]);
      expect(await readable(w.seq, "ops/0/valid")).toBe(true);
      await deleted(w.seq, 0, async () => expect(await readable(w.seq, "ops/0/valid")).toBe(false));
    },
    T,
  );
});

describe("a start or an end given", () => {
  it.each([
    ["a start", { valid_from: "2026-11-10" }],
    ["an end", { valid_to: "2026-12-01" }],
    ["the default written out", { valid_to: "next_change" }],
  ])(
    "%s: the interval has all the evidence, and any of it deleted takes the whole write",
    async (_, more) => {
      const op = await changed(more);
      expect(await intervalSources(op)).toEqual([0, 1]);
      await deleted(op, 0, async () => {
        expect(await valuesOn("2026-11-11")).toEqual([{ goal: "walk", place: "park" }]);
      });
    },
    T,
  );

  it(
    "mapped: the interval has what it is mapped to, and the other evidence deleted takes its field alone",
    async () => {
      const op = await changed({ valid_from: "2026-11-10" }, { valid: [1] });
      expect(await intervalSources(op)).toEqual([1]);
      await deleted(op, 0, async () => {
        expect(await valuesOn("2026-11-11")).toEqual([{ goal: "walk", place: "lake" }]);
      });
    },
    T,
  );
});
