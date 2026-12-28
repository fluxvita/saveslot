// A deletion's replay lets others have their turn (`takingTurns`): what may come in between. Another
// tenant is answered before the deletion is done; a read of the deletion's own tenant sees none of
// it or all of it (it waits for it, or, on a read-only connection, reads the snapshot from before
// it); a store lost meanwhile keeps nothing of it. Here others have a turn after every step,
// not every 20 ms, and the test says what happens in one. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  readTail,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_BACKEND } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { TEST_DURABILITY, testBackend } from "./testing/test-backend.fixture.ts";

const T = 180_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** What happens in each turn, and how many there were. */
const others = vi.hoisted(() => ({
  turns: 0,
  now: undefined as undefined | (() => Promise<unknown>),
}));
vi.mock("../../kernel/src/store/turns.ts", () => ({
  takingTurns: async (steps: Iterator<unknown, unknown>) => {
    for (;;) {
      const s = steps.next();
      if (s.done === true) return s.value;
      others.turns += 1;
      await others.now?.();
    }
  },
}));

const TENANT = `tn_${"4".repeat(26)}`;
const OTHER = `tn_${"5".repeat(26)}`;
let minute = 0;
const ctx = (tenant = TENANT) =>
  createOpsContext({
    tenant,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString(),
    confirmation: null,
  });
const draft = (store: TenantStore, tenant?: string) =>
  schemaDraft(store, ctx(tenant), {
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
          fields: [{ name: "goal", type: "text", description: "goal" }],
        },
      ],
    },
  } as never);
const put = async (store: TenantStore, words: string, op: object, tenant?: string): Promise<Any> =>
  write(store, ctx(tenant), {
    sv: 1,
    evidence: [{ kind: "user_message", text: words }],
    ops: [{ table: "plans", ...op }],
  } as never);
/** The goals of the tenant's one row, by the day each starts. */
const goals = async (store: TenantStore, tenant?: string) =>
  (
    (await query(store, ctx(tenant), {
      table: "plans",
      valid_during: ["2026-01-01", null],
    } as never)) as Any
  ).rows.map((r: Any) => [r.valid_from, r.values.goal]);
/** Three writes, each from a day of its own; the row, and the sources of the last two. */
async function filled(store: TenantStore) {
  await createTenant(store, ctx());
  await draft(store);
  let at: Any = { intent: "insert" };
  const sources: string[] = [];
  for (const [day, goal] of [
    ["2026-10-01", "walk"],
    ["2026-10-08", "swim"],
    ["2026-10-15", "run"],
  ]) {
    const r = await put(store, `${goal} from ${day}`, { ...at, valid_from: day, set: { goal } });
    at = { intent: "update", entity: r.ops[0].target.entity, ver: r.ops[0].ver };
    const { rows } = await store.read((tx) =>
      tx.query<{ id: string }>("SELECT source_id AS id FROM sources WHERE seq = $1", [r.seq + 1]),
    );
    sources.push(rows[0]?.id as string);
  }
  return { at, sources: sources.slice(1) };
}
const ALL = [
  ["2026-10-01", "walk"],
  ["2026-10-08", "swim"],
  ["2026-10-15", "run"],
];
const WITHOUT_SWIM = [
  ["2026-10-01", "walk"],
  ["2026-10-15", "run"],
];

let dir: string;
let handles = 0;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-turns-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  others.now = undefined;
  others.turns = 0;
});
const anchorOf = () => openFileAnchorStore(join(dir, `${++handles}.json`));

describe("what comes in between", () => {
  let mine: ReusableStore;
  let other: ReusableStore;
  beforeAll(async () => {
    mine = await openReusable("saveslot-delete-turns-mine-");
    other = await openReusable("saveslot-delete-turns-other-");
  }, T);
  afterAll(async () => {
    await mine?.close();
    await other?.close();
  }, T);

  it(
    "another tenant is answered, and the tenant's own read sees none of the change or all of it",
    async () => {
      const anchor = anchorOf();
      const { at, sources } = await filled(mine.store);
      await createTenant(other.store, ctx(OTHER));
      await draft(other.store, OTHER);
      let notes = 0;
      /** Runs `f`; in its first turn another tenant writes and reads, and this one's read begins. */
      const during = async <R>(f: () => Promise<R>, before: unknown, after: unknown) => {
        const from = others.turns;
        let own: Promise<unknown> | undefined;
        others.now = async () => {
          others.now = undefined;
          const goal = `note ${++notes}`;
          await put(
            other.store,
            goal,
            { intent: "insert", valid_from: "2026-10-01", set: { goal } },
            OTHER,
          );
          expect(await goals(other.store, OTHER)).toHaveLength(notes);
          own = goals(mine.store);
          // Not awaited here: on the main connection it waits for the operation; on a read-only
          // connection (PostgreSQL) it reads the snapshot from before it, without waiting.
        };
        const out = await f();
        expect(others.turns).toBeGreaterThan(from);
        expect([before, after]).toContainEqual(await own);
        expect(await goals(mine.store)).toEqual(after);
        return out;
      };
      const [swim, run] = sources;
      const { binding } = await during(
        () => previewDeletion(mine.store, { sources: [swim as string] }),
        ALL,
        ALL,
      );
      await during(
        () => confirmDeletion(mine.store, anchor, ctx(), { binding, handle: "dc_1" }),
        ALL,
        WITHOUT_SWIM,
      );
      await during(
        () =>
          cancelDeletion(mine.store, anchor, ctx(), {
            id: binding.deletion,
            request: { content: "keep it" },
          } as never),
        WITHOUT_SWIM,
        ALL,
      );
      // An ordinary write on the row while a deletion on it is pending replays it too.
      const second = await previewDeletion(mine.store, { sources: [run as string] });
      await confirmDeletion(mine.store, anchor, ctx(), {
        binding: second.binding,
        handle: "dc_2",
      });
      const [left] = ((await query(mine.store, ctx(), { table: "plans" } as never)) as Any).rows;
      const two = ALL.slice(0, 2);
      await during(
        () =>
          put(mine.store, "climb from the 22nd", {
            ...at,
            ver: left.ver,
            valid_from: "2026-10-22",
            set: { goal: "climb" },
          }),
        two,
        [...two, ["2026-10-22", "climb"]],
      );
      expect(notes).toBe(4);
    },
    T,
  );
});

describe("the store lost in a turn", () => {
  it(
    "keeps nothing of the confirmation or the cancellation, and either can be made again",
    async () => {
      const at = { kind: "pglite", dir: join(dir, "lost") } as const;
      const open = () => testBackend({ durability: TEST_DURABILITY }).open(at, { create: true });
      const anchor = anchorOf();
      let store = await open();
      // PGlite: its worker is stopped, as by a crash. PostgreSQL: its connection is cut.
      const lose = async () => {
        if (TEST_BACKEND !== "postgres") return store.terminateWorker();
        const second = await secondConnection(at.dir);
        const { rows } = await second.write((tx) =>
          tx.query(
            `SELECT pg_terminate_backend(pid, 5000) AS cut FROM pg_stat_activity
             WHERE datname = current_database() AND pid <> pg_backend_pid()
               AND backend_type = 'client backend'`,
          ),
        );
        expect(rows).toEqual([{ cut: true }]);
        await second.close();
      };
      try {
        const { sources } = await filled(store);
        const { binding } = await previewDeletion(store, { sources: [sources[0] as string] });
        const tail = async () => (await store.read(readTail))?.seq;
        const again = async (f: () => Promise<unknown>, before: unknown, after: unknown) => {
          const seq = await tail();
          others.now = async () => {
            others.now = undefined;
            await lose();
          };
          await expect(f()).rejects.toThrow();
          expect(others.now).toBe(undefined);
          await store.close();
          store = await open();
          expect([await tail(), await goals(store)]).toEqual([seq, before]);
          await f();
          expect(await goals(store)).toEqual(after);
        };
        await again(
          () => confirmDeletion(store, anchor, ctx(), { binding, handle: "dc_lost" }),
          ALL,
          WITHOUT_SWIM,
        );
        await again(
          () =>
            cancelDeletion(store, anchor, ctx(), {
              id: binding.deletion,
              request: { content: "keep it" },
            } as never),
          WITHOUT_SWIM,
          ALL,
        );
      } finally {
        await store.close();
      }
    },
    T,
  );
});
