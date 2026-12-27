// A deletion register an earlier release filled lists the interval as written of a write given
// neither a start nor an end (`ops/<i>/valid`), which a deletion no longer lists (09-event-format
// §5.7, §5.9 `positions`). A backup made before the deletion and restored with either list gives the
// same values, while the deletion is pending and once it is carried out. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  readEvents,
  readTail,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 180_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
/** While on, a deletion lists what a release before this one listed. */
const earlier = vi.hoisted(() => ({ on: false }));
vi.mock("../../kernel/src/delete/positions.ts", async (orig) => {
  const m = (await orig()) as Any;
  return {
    ...m,
    positionsOf: (x: Any) =>
      m.positionsOf(
        earlier.on
          ? {
              ...x,
              index: {
                ...x.index,
                heads: x.index.heads.map((h: Any) => ({ ...h, unsaid: new Set() })),
              },
            }
          : x,
      ),
  };
});

const TENANT = `tn_${"4".repeat(26)}`;
let live: ReusableStore;
let restored: ReusableStore;
let dir: string;
let minute = 0;
let n = 0;
const now = (day = "2026-11-10") =>
  new Date(Date.parse(`${day}T08:00:00.000Z`) + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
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
const say = (words: string) => ({ kind: "user_message", text: words });
beforeAll(async () => {
  live = await openReusable("saveslot-restore-default-");
  restored = await openReusable("saveslot-restore-default-copy-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-restore-default-anchor-"));
}, T);
afterAll(async () => {
  await live?.close();
  await restored?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const rows = async (s: ReusableStore, sql: string, p: unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query<Any>(sql, p as never))).rows,
];
const timeline = async (s: ReusableStore) =>
  (
    (await query(s.store, ctx(), {
      table: "plans",
      valid_during: ["2026-01-01", null],
    } as never)) as Any
  ).rows.map((r: Any) => [r.valid_from, r.valid_to, r.values]);

/** Whether the confirmation in `s` lists the interval as written of the operation `op`. */
const lists = async (s: ReusableStore, op: number): Promise<boolean> => {
  const xs = await rows(
    s,
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'positions'
     WHERE e.type = 'deletion.confirmed'`,
  );
  expect(xs.length).toBe(1);
  const all = JSON.parse(xs[0].body) as { seq: number; path: string }[];
  return all.some((x) => x.seq === op && x.path === "ops/0/valid");
};

it.each([
  ["an earlier release's list, restored by this one", true, false],
  ["this release's list, restored by an earlier one", false, true],
  ["this release's list, restored by it", false, false],
])(
  "%s: the values of the live store",
  async (_, confirmedEarlier, restoredEarlier) => {
    await live.reset();
    const anchor = openFileAnchorStore(join(dir, `${++n}.json`));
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
    const put = async (evidence: string[], op: object): Promise<Any> =>
      write(live.store, ctx(), {
        sv: 1,
        evidence: evidence.map(say),
        ops: [{ table: "plans", ...op }],
      } as never);
    const a = await put(["walk in the park"], {
      intent: "insert",
      valid_from: "2026-10-01",
      set: { goal: "walk", place: "park" },
    });
    const { entity } = a.ops[0].target;
    const c = await put(["from December, run by the sea"], {
      intent: "update",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-12-01",
      set: { goal: "run", place: "sea" },
    });
    const b = await put(["I swim now", "at the lake"], {
      intent: "update",
      entity,
      ver: c.ops[0].ver,
      set: { goal: "swim", place: "lake" },
      evidence_by_field: { goal: [0], place: [1] },
    });
    const upto = Number((await live.store.read(readTail))?.seq);
    const backup = {
      events: await rows(live, "SELECT * FROM log_events ORDER BY seq"),
      content: await rows(live, "SELECT * FROM log_content ORDER BY seq, path"),
    };

    earlier.on = confirmedEarlier;
    const [source] = await rows(live, "SELECT source_id AS id FROM sources WHERE seq = $1", [
      b.seq + 1,
    ]);
    const { binding } = await previewDeletion(live.store, { sources: [source.id] });
    await confirmDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${n}` });
    try {
      for (const executed of [false, true]) {
        if (executed)
          await executeDeletion(live.store, anchor, {
            tenant: TENANT,
            id: binding.deletion,
            now: now("2027-01-20"),
          } as never);
        await restored.reset();
        await restored.store.write(async (tx) => {
          await insertRows(tx, "log_events", backup.events);
          await insertRows(tx, "log_content", backup.content);
          await applyEvents(tx, await readEvents(tx, 1 as never, upto as never));
        });
        await anchor.advanceHighWater(
          TENANT as never,
          (await live.store.read(readTail))?.seq as never,
        );
        earlier.on = restoredEarlier;
        await restoreTenant({
          store: restored.store,
          anchor,
          tenant: TENANT,
          now: now("2027-03-01"),
        } as never);
        await runDueDeletions(restored.store, anchor, {
          tenant: TENANT,
          now: now("2027-06-01"),
        } as never);
        const want = await timeline(live);
        expect(want).toEqual([
          ["2026-10-01", "2026-11-10", { goal: "walk", place: "park" }],
          ["2026-11-10", "2026-12-01", { goal: "walk", place: "lake" }],
          ["2026-12-01", null, { goal: "run", place: "sea" }],
        ]);
        expect({ executed, values: await timeline(restored) }).toEqual({ executed, values: want });
        expect([await lists(live, b.seq), await lists(restored, b.seq)]).toEqual([
          confirmedEarlier,
          restoredEarlier,
        ]);
      }
    } finally {
      earlier.on = false;
    }
  },
  T,
);
