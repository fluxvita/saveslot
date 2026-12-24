// Restores one after another, with whole slots' deletions (03-deletion «An entry for a whole-slot
// deletion», «Absent at restore»): a random history of slots made, sentences, deletions of a sentence
// and of a whole slot, confirmed and withdrawn, and backups, with two to four restores in it, each to
// any backup taken so far, of whichever timeline, one from before a slot among them. The clock only
// goes forward. After each restore, and the due scan its opening runs, each slot and sentence the
// backup had is judged by the clock alone:
//
// - a slot whose deletion is due: gone, with every sentence of it;
// - one whose deletion is not due: there, frozen by it; one with none, or withdrawn: there, open;
// - a sentence of a slot there: its text gone from the log where its own deletion is due, else held.
//
// Fictional content.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  applyEvents,
  cancelDeletion,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  previewSlotDeletion,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  wholeSlotTombstones,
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
      ? [1455, 20261110, 7, 99, 314159]
      : [undefined];
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const START = Date.parse("2026-11-10T08:00:00.000Z");
const HOUR = 3_600_000;

let stores: ReusableStore[];
beforeAll(async () => {
  stores = [
    await openReusable("saveslot-restore-again-slots-a-"),
    await openReusable("saveslot-restore-again-slots-b-"),
  ];
}, 120_000);
afterAll(async () => {
  for (const s of stores ?? []) await s.close();
}, 120_000);

type Step =
  | { readonly do: "slot" | "backup" }
  | {
      readonly do: "say" | "delete" | "cancel" | "delete_slot" | "cancel_slot" | "restore";
      readonly pick: number;
    }
  | { readonly do: "wait"; readonly hours: number };

const pick = fc.nat({ max: 1000 });
const picked = <K extends "say" | "delete" | "cancel" | "delete_slot" | "cancel_slot" | "restore">(
  k: K,
) => fc.record({ do: fc.constant(k), pick });
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 2, arbitrary: fc.constant({ do: "slot" } as const) },
  { weight: 3, arbitrary: fc.constant({ do: "backup" } as const) },
  { weight: 3, arbitrary: picked("say") },
  { weight: 2, arbitrary: picked("delete") },
  { weight: 1, arbitrary: picked("cancel") },
  { weight: 4, arbitrary: picked("delete_slot") },
  { weight: 3, arbitrary: picked("cancel_slot") },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant("wait" as const),
      hours: fc.integer({ min: 1, max: 150 }),
    }),
  },
);
const steps = fc.array(step, { minLength: 2, maxLength: 8 });
/** Two to four restores, each after some steps, a backup after each; the first backup has no slot. */
const history = fc
  .array(fc.tuple(steps, picked("restore")), { minLength: 2, maxLength: 4 })
  .map((parts): Step[] => [
    { do: "backup" },
    { do: "slot" },
    { do: "say", pick: 0 },
    { do: "backup" },
    ...parts.flatMap(([xs, r]): Step[] => [...xs, r, { do: "backup" }]),
  ]);

interface Known {
  readonly id: string;
  /** The sentence's text, or the slot's ID. */
  readonly of: string;
  readonly dueAt: number;
  withdrawn: boolean;
}

/** How often a history's restores found a deletion in each state (`back`: `waiting`, marked before). */
interface Reached {
  waiting: number;
  due: number;
  withdrawn: number;
  back: number;
}
const NONE: Reached = { waiting: 0, due: 0, withdrawn: 0, back: 0 };
/** The random histories, and those of them that reached each. */
const seen = { histories: 0, ...NONE };

async function run(todo: readonly Step[]): Promise<Reached> {
  const reached = { ...NONE };
  let [live, spare] = stores as [ReusableStore, ReusableStore];
  await live.reset();
  const dir = mkdtempSync(join(tmpdir(), "saveslot-restore-again-slots-anchor-"));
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
  /** The slots there, by ID: the deletion each is frozen by. */
  const slotsOf = async (s: TenantStore) =>
    new Map(
      (
        await s.read((tx) =>
          tx.query<{ id: string; name: string; frozen_by: string | null }>(
            "SELECT id, name, frozen_by FROM slots ORDER BY id",
          ),
        )
      ).rows.map((x) => [x.id, x]),
    );
  /** The sentences whose text the log holds. */
  const held = async (s: TenantStore) =>
    new Set(
      (
        await s.read((tx) =>
          tx.query<{ body: string }>(
            "SELECT body FROM log_content WHERE path = 'text' AND body IS NOT NULL",
          ),
        )
      ).rows.flatMap((x) => /sentence number \d+/.exec(x.body) ?? []),
    );
  const sourceOf = async (s: TenantStore, text: string) =>
    (
      await s.read((tx) =>
        tx.query<{ source_id: string; state: string }>(
          `SELECT s.source_id, s.deletion_state AS state FROM sources s
           JOIN log_content c ON c.seq = s.seq AND c.path = 'text' WHERE c.body LIKE $1`,
          [`%${text}.%`],
        ),
      )
    ).rows[0];

  /** Every sentence said, by its text: its slot. */
  const slotOfText = new Map<string, string>();
  const deletions: Known[] = [];
  const active = (of: string) => deletions.find((d) => d.of === of && !d.withdrawn);
  /** What the live timeline has had: its slots and sentences. */
  let had = { slots: [] as string[], texts: [] as string[] };
  const backups: {
    readonly end: number;
    readonly had: typeof had;
    readonly events: readonly Record<string, unknown>[];
    readonly content: readonly Record<string, unknown>[];
  }[] = [];
  let made = 0;
  let said = 0;
  try {
    await createTenant(live.store, ctx());
    for (const s of todo) {
      const store = live.store;
      const open = [...(await slotsOf(store)).values()].filter((x) => x.frozen_by === null);
      if (s.do === "wait") {
        clock += s.hours * HOUR;
        await runDueDeletions(store, anchor, { tenant: TENANT, now: now() });
      } else if (s.do === "slot") {
        const name = `slot_${++made}`;
        await schemaDraft(store, ctx(), {
          document: {
            slot: name,
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "notes",
                kind: "base",
                description: "one row per note",
                time: { type: "none" },
                fields: [{ name: "what", type: "text", required: true, description: "its text" }],
              },
            ],
          },
        });
        for (const x of (await slotsOf(store)).values()) if (x.name === name) had.slots.push(x.id);
      } else if (s.do === "say") {
        if (open.length === 0) continue;
        const at = open[s.pick % open.length] as { id: string; name: string };
        const text = `sentence number ${++said}`;
        await write(store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: `${text}.` }],
          ops: [{ table: `${at.name}.notes`, intent: "insert", set: { what: text } }],
        });
        slotOfText.set(text, at.id);
        had.texts.push(text);
      } else if (s.do === "backup") {
        const end = await endOf(store);
        backups.push(
          await store.read(async (tx) => ({
            end,
            had: structuredClone(had),
            events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
            content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
          })),
        );
      } else if (s.do === "delete" || s.do === "cancel") {
        const of: { text: string; source: string }[] = [];
        for (const text of had.texts) {
          if (!open.some((x) => x.id === slotOfText.get(text))) continue;
          if (s.do === "delete" && deletions.some((d) => d.of === text)) continue;
          const x = await sourceOf(store, text);
          if (x?.state === (s.do === "delete" ? "present" : "pending_deletion"))
            of.push({ text, source: x.source_id });
        }
        if (of.length === 0) continue;
        const { text, source } = of[s.pick % of.length] as (typeof of)[number];
        if (s.do === "delete") {
          const { binding } = await previewDeletion(store, { sources: [source] });
          const r = await confirmDeletion(store, anchor, ctx(), {
            binding,
            handle: `dc_${source}`,
          });
          deletions.push({
            id: r.deletion.id,
            of: text,
            dueAt: clock + 24 * HOUR,
            withdrawn: false,
          });
        } else {
          const d = active(text) as Known;
          await cancelDeletion(store, anchor, ctx(), {
            id: d.id,
            request: { content: `cancel ${d.id}` },
          });
          d.withdrawn = true;
        }
      } else if (s.do === "delete_slot") {
        if (open.length === 0) continue;
        const at = open[s.pick % open.length] as { id: string };
        const { binding } = await previewSlotDeletion(store, ctx(), { slot_id: at.id });
        const r = await confirmSlotDeletion(store, anchor, ctx(), {
          binding,
          handle: `dc_${at.id}_${deletions.length}`,
        });
        deletions.push({
          id: r.deletion.id,
          of: at.id,
          dueAt: clock + 7 * 24 * HOUR,
          withdrawn: false,
        });
      } else if (s.do === "cancel_slot") {
        const frozen = [...(await slotsOf(store)).values()].filter((x) => x.frozen_by !== null);
        if (frozen.length === 0) continue;
        const d = active((frozen[s.pick % frozen.length] as { id: string }).id) as Known;
        await cancelSlotDeletion(store, anchor, ctx(), { deletion: d.id });
        d.withdrawn = true;
      } else if (s.do === "restore") {
        const b = backups[s.pick % backups.length] as (typeof backups)[number];
        await anchor.advanceHighWater(TENANT, (await endOf(store)) as never);
        await spare.reset();
        await spare.store.write(async (tx) => {
          await insertRows(tx, "log_events", b.events);
          await insertRows(tx, "log_content", b.content);
          await applyEvents(tx, await readEvents(tx, 1, b.end as never), {
            deletedSlots: await wholeSlotTombstones(tx),
          });
        });
        [live, spare] = [spare, live];
        had = structuredClone(b.had);
        const marked = new Set(
          (await anchor.read(TENANT)).deletions
            .filter((e) => e.absentAtRestore !== undefined && e.state === "executed")
            .map((e) => e.deletion as string),
        );
        await restoreTenant({ store: live.store, anchor, tenant: TENANT, now: now() as never });
        await runDueDeletions(live.store, anchor, { tenant: TENANT, now: now() });
        const there = await slotsOf(live.store);
        const texts = await held(live.store);
        const due = (d: Known | undefined) => d !== undefined && d.dueAt <= clock;
        const want = { slots: {} as Record<string, unknown>, texts: [] as string[] };
        for (const id of had.slots) {
          const d = active(id);
          want.slots[id] = due(d) ? "gone" : (d?.id ?? "open");
          if (d === undefined) {
            if (deletions.some((x) => x.of === id)) reached.withdrawn++;
          } else if (due(d)) reached.due++;
          else {
            reached.waiting++;
            if (marked.has(d.id)) reached.back++;
          }
        }
        for (const t of had.texts)
          if (!due(active(t)) && !due(active(slotOfText.get(t) as string))) want.texts.push(t);
        expect({
          slots: Object.fromEntries(
            had.slots.map((id) => {
              const x = there.get(id);
              return [id, x === undefined ? "gone" : (x.frozen_by ?? "open")];
            }),
          ),
          texts: had.texts.filter((t) => texts.has(t)),
        }).toEqual(want);
        expect([...there.keys()].filter((id) => !had.slots.includes(id))).toEqual([]);
        expect(
          await reconcileDeletionRegistry({ store: live.store, anchor, tenant: TENANT }),
        ).toMatchObject({ kind: "agrees", corrected: [] });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return reached;
}

async function randomRun(todo: readonly Step[]): Promise<void> {
  const reached = await run(todo);
  seen.histories++;
  for (const k of Object.keys(NONE) as (keyof Reached)[]) if (reached[k] > 0) seen[k]++;
}

/**
 * Each outcome by a history made for it, so that none depends on what the random ones happen to
 * reach. Backup 0 has no slot, backup 1 the slot with its deletion confirmed.
 */
const deleted: readonly Step[] = [
  { do: "backup" },
  { do: "slot" },
  { do: "say", pick: 0 },
  { do: "delete_slot", pick: 0 },
  { do: "backup" },
];
it.each<[string, readonly Step[], Partial<Reached>]>([
  ["not due yet", [{ do: "restore", pick: 1 }], { waiting: 1 }],
  [
    "due",
    [
      { do: "wait", hours: 169 },
      { do: "restore", pick: 1 },
    ],
    { due: 1 },
  ],
  [
    "withdrawn",
    [
      { do: "cancel_slot", pick: 0 },
      { do: "restore", pick: 1 },
    ],
    { withdrawn: 1 },
  ],
  [
    "marked, back before it is due, and again when it is due",
    [
      { do: "restore", pick: 0 },
      { do: "restore", pick: 1 },
      { do: "wait", hours: 169 },
      { do: "restore", pick: 1 },
    ],
    { waiting: 1, back: 1, due: 1 },
  ],
  [
    "marked, back before it is due, withdrawn, then absent and back again",
    [
      { do: "restore", pick: 0 },
      { do: "backup" },
      { do: "restore", pick: 1 },
      { do: "cancel_slot", pick: 0 },
      { do: "restore", pick: 2 },
      { do: "restore", pick: 1 },
    ],
    { waiting: 1, back: 1, withdrawn: 1 },
  ],
])("a whole slot's deletion %s", async (_, then, want) => {
  expect(await run([...deleted, ...then])).toEqual({ ...NONE, ...want });
});

it.each(SEEDS)(
  "a whole slot's deletion is carried out when it is due and never before, over restores in a row (seed %s)",
  async (seed) => {
    await fc.assert(fc.asyncProperty(history, randomRun), {
      numRuns: RUNS,
      ...(seed !== undefined ? { seed } : {}),
    });
  },
);

// Guards the generator as a whole; each outcome is reached by the histories made for it above.
it("the random histories still have deletions waiting at a restore", () => {
  console.log(JSON.stringify(seen));
  if (process.env["PROP_SEED"] !== undefined) return;
  expect(seen.waiting).toBeGreaterThan(0);
});
