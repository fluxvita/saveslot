// Several timelines of one tenant restored in turn (03-deletion «Listed positions are recognized by
// their events»; 02-architecture §8): sentences said and deleted, a backup after each step, and any of
// the backups put back, with the one deletion register all of them share. A `seq` past the end of a
// backup is then one event on one timeline and another on the next, and a deletion's register entry has
// the lists of several. Every backup here is good, so for each one put back:
//
// - the restore is not refused;
// - nothing said in a sentence deleted on any timeline is left in the log or read;
// - every other sentence the backup has is there;
// - the restored log replayed into an empty store gives the same tables.
//
// Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  type WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { enoughSamples, propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clearingsAmong } from "../../kernel/src/ops/restore-deletions.ts";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(25);
// A fixed seed by default; `PROP_SEED` replays one, the soak runs (`PROP_COVERAGE` set) take a fresh one.
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261228
      : undefined;
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const START = Date.parse("2026-11-10T08:00:00.000Z");
const DAY = 86_400_000;

type Step =
  | { readonly do: "say"; readonly sentences: number }
  /** Of the sentences the log in use has: which, counted from the first, and whether the next too. */
  | { readonly do: "delete"; readonly which: number; readonly two: boolean }
  | { readonly do: "carry out" }
  /** Of the backups taken so far. */
  | { readonly do: "restore"; readonly which: number };

const say = (sentences: number): Step => ({ do: "say", sentences });
const restored = (which: number): Step => ({ do: "restore", which });

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant("say" as const),
      sentences: fc.integer({ min: 1, max: 2 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant("delete" as const),
      which: fc.nat(9),
      two: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("carry out" as const) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("restore" as const), which: fc.nat(19) }) },
);

/**
 * Two timelines from one backup before anything is deleted, which gives the same `seq`s twice (a
 * deletion advances the high water mark, past which the next restore goes on), a deletion on the
 * second, then any steps.
 */
const steps: fc.Arbitrary<readonly Step[]> = fc
  .tuple(
    fc.tuple(
      fc.integer({ min: 1, max: 2 }),
      fc.integer({ min: 1, max: 2 }),
      fc.integer({ min: 1, max: 2 }),
    ),
    fc.record({ do: fc.constant("delete" as const), which: fc.nat(9), two: fc.boolean() }),
    fc.array(step, { minLength: 3, maxLength: 9 }),
  )
  .map(([[a, b, c], first, rest]) => [say(a), say(b), restored(1), say(c), first, ...rest]);

interface Backup {
  readonly events: readonly Record<string, unknown>[];
  readonly content: readonly Record<string, unknown>[];
  /** The sentences said in it, by source ID, with the write each is in. */
  readonly said: ReadonlyMap<string, string>;
}

let one: ReusableStore;
let two: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  one = await openReusable("saveslot-restore-timelines-one-");
  two = await openReusable("saveslot-restore-timelines-two-");
  scratch = await openReusable("saveslot-restore-timelines-scratch-");
}, 120_000);
afterAll(async () => {
  await one?.close();
  await two?.close();
  await scratch?.close();
}, 120_000);

/** Runs `taken`; how many restores there were with a place listed of another event under that `seq`. */
async function run(taken: readonly Step[]): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-restore-timelines-anchor-"));
  const anchor: AnchorStore = openFileAnchorStore(join(dir, "anchor.json"));
  let [now, other] = [one, two];
  let clock = START;
  let words = 100;
  let said = new Map<string, string>();
  const deleted = new Set<string>();
  const backups: Backup[] = [];
  let parted = 0;
  const at = () => new Date(clock).toISOString() as never;
  const ctx = () =>
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: at(),
      confirmation: null,
    });
  const backup = async (store: TenantStore) =>
    backups.push(
      await store.read(async (tx) => ({
        events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows as never,
        content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows as never,
        said: new Map(said),
      })),
    );
  const carryOut = async (store: TenantStore) => {
    clock += 2 * DAY;
    await runDueDeletions(store, anchor, { tenant: TENANT, now: at() });
  };
  try {
    await now.reset();
    await createTenant(now.store, ctx());
    await schemaDraft(now.store, ctx(), {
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
    await backup(now.store);
    for (const s of taken) {
      const store = now.store;
      if (s.do === "say") {
        const texts = Array.from({ length: s.sentences }, () => `lunch was ${++words}`);
        clock += 60_000;
        await write(store, ctx(), {
          sv: 1,
          evidence: texts.map((text) => ({ kind: "user_message" as const, text })),
          ops: texts.map((text, i) => ({
            table: "lunches",
            intent: "insert",
            set: { amount: text },
            evidence_refs: [i],
          })),
        });
        const { rows } = await store.read((tx) =>
          tx.query<{ source_id: string; body: string }>(
            `SELECT s.source_id, c.body FROM sources s JOIN log_content c ON c.seq = s.seq
              WHERE c.path = 'text' AND c.body IS NOT NULL`,
          ),
        );
        for (const text of texts)
          said.set(rows.find((x) => x.body.includes(text))?.source_id as string, text);
      } else if (s.do === "delete") {
        const left = [...said.keys()].filter((id) => !deleted.has(id));
        if (left.length === 0) continue;
        const first = s.which % left.length;
        const sources = left.slice(first, first + (s.two ? 2 : 1));
        clock += 60_000;
        // Not implemented in this version, whichever timeline it is on: a sentence of a write one of
        // whose sentences had a deletion carried out.
        const preview = await previewDeletion(store, { sources }).catch((e: unknown) => {
          if ((e as WriteError).detail?.["kind"] !== "executed_deletion_on_row") throw e;
        });
        if (preview === undefined) continue;
        const { binding } = preview;
        await confirmDeletion(store, anchor, ctx(), { binding, handle: `dc_${sources.join("_")}` });
        for (const id of sources) deleted.add(id);
      } else if (s.do === "carry out") {
        await carryOut(store);
      } else {
        const from = backups[s.which % backups.length] as Backup;
        await other.reset();
        await other.store.write(async (tx) => {
          await insertRows(tx, "log_events", from.events);
          await insertRows(tx, "log_content", from.content);
          const end = (await readTail(tx))?.seq ?? 0;
          await applyEvents(tx, await readEvents(tx, 1, end));
        });
        [now, other] = [other, now];
        said = new Map(from.said);
        const hashes = new Map(
          (
            await now.store.read((tx) =>
              tx.query<{ seq: unknown; hash: string }>(
                "SELECT seq, encode(header_hash, 'hex') AS hash FROM log_events",
              ),
            )
          ).rows.map((x) => [Number(x.seq), x.hash]),
        );
        const listed = (await anchor.read(TENANT)).deletions.flatMap((e) => e.places ?? []);
        if (listed.some((x) => (hashes.get(x.seq) ?? x.hash) !== x.hash)) parted++;
        clock += 2 * DAY;
        await restoreTenant({ store: now.store, anchor, tenant: TENANT, now: at() });
        // No deletion here is a clearing of what an earlier version left.
        expect([...clearingsAmong((await anchor.read(TENANT)).deletions)]).toEqual([]);
        expect(
          await reconcileDeletionRegistry({ store: now.store, anchor, tenant: TENANT }),
        ).toMatchObject({
          kind: "agrees",
          corrected: [],
        });
        await carryOut(now.store);
        const kept = [...said].filter(([id]) => !deleted.has(id)).map(([, text]) => text);
        const { rows } = (await query(now.store, ctx(), {
          table: "lunches",
          limit: 100,
        } as never)) as unknown as {
          rows: { values: { amount: string } }[];
        };
        expect(rows.map((r) => r.values.amount).sort()).toEqual(kept.sort());
        const bodies = await now.store.read((tx) =>
          tx.query<{ body: string }>("SELECT body FROM log_content WHERE body IS NOT NULL"),
        );
        const all = bodies.rows.map((x) => x.body).join("\n");
        for (const [id, text] of said)
          expect([text, all.includes(text)]).toEqual([text, !deleted.has(id)]);
        await scratch.reset();
        expect(
          (await reconcileLog({ live: now.store, scratch: scratch.store })).mismatches,
        ).toEqual([]);
      }
      await backup(now.store);
    }
    return parted;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const deleting = (which: number, two = false): Step => ({ do: "delete", which, two });

describe("backups of several timelines restored in turn, one deletion register", () => {
  it.each<[string, readonly Step[], number]>([
    [
      "two timelines from one backup, a sentence of the second deleted there",
      // Backups: 0 the empty tenant, 1 and 2 said; 3 of 1 restored, 4 said there, 5 deleted.
      [say(1), say(2), restored(1), say(1), deleting(1), restored(2), restored(5), restored(2)],
      2,
    ],
    [
      "one sentence both have and one of the second deleted together, the backups of both by turns",
      [
        ...[say(1), say(2), restored(1), say(2), deleting(0, true)],
        ...[restored(2), restored(5), restored(6), restored(4), restored(8)],
      ],
      2,
    ],
    [
      "two sentences of one write in two deletions, one carried out again on a backup without the write",
      // Backups: 0 the empty tenant, 1 said; 2 the two said there, 3 and 4 deleted, 5 of 1 restored.
      // The deletion the restore of 1 carries out lists nothing of the write there any more.
      [say(1), say(2), deleting(0, true), deleting(0), restored(1), restored(2)],
      0,
    ],
  ])("%s", async (_, steps, least) => {
    expect(await run(steps)).toBeGreaterThanOrEqual(least);
  });

  it("any steps", async () => {
    let restores = 0;
    let parted = 0;
    await fc.assert(
      fc.asyncProperty(steps, async (all) => {
        restores += all.filter((s) => s.do === "restore").length;
        parted += await run(all);
      }),
      { numRuns: RUNS, ...(SEED === undefined ? {} : { seed: SEED }) },
    );
    console.log(`${restores} restores, ${parted} with a listed place's seq another event's`);
    // Only against the generator degrading as a whole: the fixed samples above cover it.
    const check = "a listed place whose seq is another event's";
    if (enoughSamples({ check, needs: 25, runs: RUNS })) expect(parted).toBeGreaterThan(0);
  });
});
