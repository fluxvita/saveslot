// A write on a state table given neither a start nor an end (09-event-format §5.7 `valid_sources`):
// its interval, from now to the next change, is the default and nobody's words, so it has no
// source, and deleting the evidence of one field takes that field alone. Given a start, the
// interval has all the op's evidence, or what `evidence_by_field` maps `valid` to
// (03-deletion «Interval parameters»). Fictional values.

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
/** A plan, then on 11-10 both fields changed on two pieces of evidence, each mapped to its field. */
async function changed(more: object = {}, map: object = {}) {
  const a: Any = await write(live.store, ctx(), {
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
  const b: Any = await write(live.store, ctx(), {
    sv: 1,
    evidence: [say("I swim now"), say("at the lake")],
    ops: [
      {
        intent: "update",
        table: "plans",
        entity: a.ops[0].target.entity,
        ver: a.ops[0].ver,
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

/** Deletes the evidence at `k` of the write at `op`; `then` holds while it is pending and once carried out. */
async function deleted(op: number, k: number, then: () => Promise<void>) {
  const [source] = await rows("SELECT source_id AS id FROM sources WHERE seq = $1", [op + 1 + k]);
  const { binding } = await previewDeletion(live.store, { sources: [source.id] });
  await confirmDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${n}` });
  await then();
  await replays();
  await executeDeletion(live.store, anchor, {
    tenant: `tn_${"4".repeat(26)}`,
    id: binding.deletion,
    now: now("2027-01-20"),
  } as never);
  await then();
  await replays();
}

describe("neither a start nor an end given", () => {
  it(
    "the interval has no source; one field's evidence deleted, the other field stays",
    async () => {
      const op = await changed();
      expect(await intervalSources(op)).toEqual([]);
      expect(await valuesOn("2026-11-11")).toEqual([{ goal: "swim", place: "lake" }]);
      await deleted(op, 0, async () => {
        expect(await valuesOn("2026-11-11")).toEqual([{ goal: "walk", place: "lake" }]);
      });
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
