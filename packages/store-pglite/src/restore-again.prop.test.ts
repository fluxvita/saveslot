// Restores one after another (03-deletion «In the restore procedure the register is authoritative
// and fills in the log», «Absent at restore»): a random history of sentences, deletions confirmed
// and withdrawn, and backups, with two or three restores in it, each to any backup taken so far, of
// whichever timeline. The clock only goes forward. After each restore, and the due scan its opening
// runs, each deletion whose source data the log has is judged by the clock alone:
//
// - withdrawn: its content is read;
// - not due yet: it is pending, its content hidden and still in the log;
// - due: it is executed, its content gone from the log.
//
// Fictional content.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(20);
/** Fixed seeds by default; `PROP_SEED` replays one, the soak runs take a fresh one. */
const SEEDS =
  process.env["PROP_SEED"] !== undefined
    ? [Number(process.env["PROP_SEED"])]
    : process.env["PROP_COVERAGE"] === undefined
      ? [1432, 20261110, 7, 99, 314159]
      : [undefined];
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const START = Date.parse("2026-11-10T08:00:00.000Z");
const HOUR = 3_600_000;

let stores: ReusableStore[];
beforeAll(async () => {
  stores = [
    await openReusable("saveslot-restore-again-a-"),
    await openReusable("saveslot-restore-again-b-"),
  ];
}, 120_000);
afterAll(async () => {
  for (const s of stores ?? []) await s.close();
}, 120_000);

type Step =
  | { readonly do: "say" }
  | { readonly do: "backup" }
  | { readonly do: "delete"; readonly pick: number }
  | { readonly do: "cancel"; readonly pick: number }
  | { readonly do: "restore"; readonly pick: number }
  | { readonly do: "wait"; readonly hours: number };

const pick = fc.nat({ max: 1000 });
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 2, arbitrary: fc.constant({ do: "say" } as const) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("delete" as const), pick }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("cancel" as const), pick }) },
  { weight: 3, arbitrary: fc.constant({ do: "backup" } as const) },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant("wait" as const),
      hours: fc.integer({ min: 1, max: 20 }),
    }),
  },
);
const steps = fc.array(step, { minLength: 1, maxLength: 6 });
const restoreStep = fc.record({ do: fc.constant("restore" as const), pick });
/** Two or three restores, each after some steps of its own. */
const history = fc
  .array(fc.tuple(steps, restoreStep), { minLength: 2, maxLength: 3 })
  .map((parts): Step[] => [
    { do: "say" },
    { do: "backup" },
    { do: "say" },
    ...parts.flatMap(([xs, r]) => [...xs, r]),
  ]);

interface Known {
  readonly id: string;
  readonly text: string;
  readonly dueAt: number;
  withdrawn: boolean;
}

const seen = { restores: 0, waiting: 0, due: 0, withdrawn: 0, back: 0 };

async function run(todo: readonly Step[]): Promise<void> {
  let [live, spare] = stores as [ReusableStore, ReusableStore];
  await live.reset();
  const dir = mkdtempSync(join(tmpdir(), "saveslot-restore-again-anchor-"));
  const anchor: AnchorStore = openFileAnchorStore(join(dir, "anchor.json"));
  let clock = START;
  const now = () => new Date(clock).toISOString();
  const ctx = () =>
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: now(),
      confirmation: null,
    });
  const endOf = async (s: TenantStore) => (await s.read((tx) => readTail(tx)))?.seq ?? 0;
  /** Each sentence the log has: its source, state, and whether its text is still there. */
  const sentences = (s: TenantStore) =>
    s.read(async (tx) => {
      const r = await tx.query<{ source_id: string; state: string; body: unknown }>(
        `SELECT s.source_id, s.deletion_state AS state, c.body FROM sources s
         LEFT JOIN log_content c ON c.seq = s.seq AND c.path = 'text'
         WHERE s.kind = 'user_message' ORDER BY s.seq`,
      );
      return new Map(r.rows.map((x) => [x.source_id, { state: x.state, held: x.body !== null }]));
    });
  const read = async (s: TenantStore) =>
    (
      (await query(s, ctx(), { table: "lunches", limit: 100 } as never)) as unknown as {
        rows: { values: { amount: string } }[];
      }
    ).rows.map((r) => r.values.amount);

  const textOf = new Map<string, string>();
  const deletions = new Map<string, Known>();
  const backups: {
    readonly end: number;
    readonly events: readonly Record<string, unknown>[];
    readonly content: readonly Record<string, unknown>[];
  }[] = [];
  let said = 0;
  try {
    await createTenant(live.store, ctx());
    await schemaDraft(live.store, ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "lunches",
            kind: "base",
            description: "one row per lunch",
            time: { type: "none" },
            fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
          },
        ],
      },
    });
    for (const s of todo) {
      const store = live.store;
      if (s.do === "wait") {
        clock += s.hours * HOUR;
        await runDueDeletions(store, anchor, { tenant: TENANT, now: now() });
      } else if (s.do === "say") {
        const text = `lunch number ${++said}`;
        const known = new Set((await sentences(store)).keys());
        await write(store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [{ table: "lunches", intent: "insert", set: { amount: text } }],
        });
        for (const id of (await sentences(store)).keys()) if (!known.has(id)) textOf.set(id, text);
      } else if (s.do === "backup") {
        const end = await endOf(store);
        backups.push(
          await store.read(async (tx) => ({
            end,
            events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
            content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
          })),
        );
      } else if (s.do === "delete") {
        const open = [...(await sentences(store))]
          .filter(([id, x]) => x.state === "present" && !deletions.has(id))
          .map(([id]) => id);
        if (open.length === 0) continue;
        const source = open[s.pick % open.length] as string;
        const { binding } = await previewDeletion(store, { sources: [source] });
        const r = await confirmDeletion(store, anchor, ctx(), { binding, handle: `dc_${source}` });
        deletions.set(source, {
          id: r.deletion.id,
          text: textOf.get(source) as string,
          dueAt: clock + 24 * HOUR,
          withdrawn: false,
        });
      } else if (s.do === "cancel") {
        const now_ = await sentences(store);
        const open = [...deletions].filter(([id]) => now_.get(id)?.state === "pending_deletion");
        if (open.length === 0) continue;
        const d = (open[s.pick % open.length] as [string, Known])[1];
        await cancelDeletion(store, anchor, ctx(), {
          id: d.id,
          request: { content: `cancel ${d.id}` },
        });
        d.withdrawn = true;
      } else {
        const b = backups[s.pick % backups.length] as (typeof backups)[number];
        await anchor.advanceHighWater(TENANT, (await endOf(store)) as never);
        await spare.reset();
        await spare.store.write(async (tx) => {
          await insertRows(tx, "log_events", b.events);
          await insertRows(tx, "log_content", b.content);
          await applyEvents(tx, await readEvents(tx, 1, b.end as never));
        });
        [live, spare] = [spare, live];
        const back = new Set(
          (await anchor.read(TENANT)).deletions
            .filter((e) => e.absentAtRestore !== undefined && e.state === "executed")
            .map((e) => e.deletion as string),
        );
        await restoreTenant({ store: live.store, anchor, tenant: TENANT, now: now() as never });
        await runDueDeletions(live.store, anchor, { tenant: TENANT, now: now() });
        seen.restores++;
        const log = await sentences(live.store);
        const shown = new Set(await read(live.store));
        const states = new Map(
          (await anchor.read(TENANT)).deletions.map((e) => [e.deletion as string, e.state]),
        );
        for (const [source, d] of deletions) {
          const x = log.get(source);
          if (x === undefined) continue;
          const want = d.withdrawn
            ? { source: "present", held: true, shown: true, register: "cancelled" }
            : d.dueAt > clock
              ? { source: "pending_deletion", held: true, shown: false, register: "pending" }
              : { source: "removed", held: false, shown: false, register: "executed" };
          expect({
            deletion: d.id,
            source: x.state,
            held: x.held,
            shown: shown.has(d.text),
            register: states.get(d.id),
          }).toEqual({ deletion: d.id, ...want });
          if (d.withdrawn) seen.withdrawn++;
          else if (d.dueAt > clock) {
            seen.waiting++;
            if (back.has(d.id)) seen.back++;
          } else seen.due++;
        }
        expect(
          await reconcileDeletionRegistry({ store: live.store, anchor, tenant: TENANT }),
        ).toMatchObject({ kind: "agrees", corrected: [] });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it.each(SEEDS)(
  "a deletion is carried out when it is due and never before, over restores in a row (seed %s)",
  async (seed) => {
    await fc.assert(fc.asyncProperty(history, run), {
      numRuns: RUNS,
      ...(seed !== undefined ? { seed } : {}),
    });
  },
);

it("the histories above reach each outcome, a marked deletion back before it is due among them", () => {
  console.log(JSON.stringify(seen));
  if (process.env["PROP_SEED"] !== undefined) return;
  expect(seen.waiting).toBeGreaterThan(0);
  expect(seen.due).toBeGreaterThan(0);
  expect(seen.withdrawn).toBeGreaterThan(0);
  expect(seen.back).toBeGreaterThan(0);
});
