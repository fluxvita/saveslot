// What earlier releases left of a slot deleted whole in the record of what callers last read, removed
// when the tenant is opened (02-architecture §4 `openTenant`): the entries of rows whose first write
// a deletion had taken before. They are put back here as those releases left them. Fictional values.

import {
  confirmSlotDeletion,
  flushReads,
  previewSlotDeletion,
  query,
  repairLastRead,
  repairLeftovers,
  schemaDraft,
  type TenantStore,
  type Tx,
  write,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  anchor,
  budget,
  ctx,
  draft,
  drop,
  end,
  type Kind,
  type Op,
  rows,
  s,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const KINDS = ["state", "event", "none"] as const;
const FIRST = ["said first"] as const;
const EVERY = ["said first", "said amount", "said owner"] as const;
type Entry = Record<string, unknown>;

const entries = () => rows<Entry>("SELECT * FROM last_read ORDER BY kind, target, actor, task");
const put = (xs: readonly Entry[]) =>
  s.store.write(async (tx) => {
    for (const x of xs)
      await tx.query(
        `INSERT INTO last_read (${Object.keys(x).join(", ")})
         VALUES (${Object.keys(x)
           .map((_, i) => `$${i + 1}`)
           .join(", ")}) ON CONFLICT DO NOTHING`,
        Object.values(x) as never,
      );
  });
const progress = async () =>
  Number((await rows("SELECT tombstone_seq AS n FROM residue_progress"))[0]?.n);

/** A row given by three writes and read, then the sources `said` deleted. Its ID. */
async function readThenDeleted(kind: Kind, said: readonly string[]): Promise<string> {
  await draft([budget([AMOUNT, text("owner", { required: true })], kind)]);
  const from = (x: string) => (kind === "state" ? { valid_from: x } : {});
  const on = (x: string) => (kind === "event" ? { on: x } : {});
  const first = { amount: "1", owner: "al", ...on("2026-10-01") };
  const a = (
    await w("said first", [
      { table: "budget", intent: "insert", ...from("2026-10-01"), set: first },
    ])
  ).ops[0];
  const target = kind === "state" ? { entity: a.target.entity } : { row: a.target.row };
  const later = async (words: string, ver: string, day: string, set: Op) =>
    (await w(words, [{ table: "budget", ...target, ver, intent: "update", ...from(day), set }]))
      .ops[0].ver as string;
  const ver = await later("said amount", a.ver, "2026-10-10", { amount: "3", ...on("2026-10-02") });
  await later("said owner", ver, "2026-10-15", { owner: "ann" });
  await query(s.store, ctx(), { table: "budget", ...target } as never);
  await flushReads(s.store, { ...ctx(), trigger: "flushReads" } as never);
  await end("executed", (await drop(...said)).id);
  return (target.entity ?? target.row) as string;
}

async function deleteSlot(name: string): Promise<void> {
  const [slot] = await rows("SELECT id FROM slots WHERE name = $1", [name]);
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: slot.id });
  await confirmSlotDeletion(s.store, anchor, ctx(), {
    binding,
    handle: "dc_slot",
    immediate: true,
  } as never);
}

/** The slot `home` deleted whole, and the last-read entries of `id` as they were before. */
async function slotDeletedLeaving(id: string): Promise<void> {
  const left = (await entries()).filter((x) => x["target"] === id);
  expect(left).toHaveLength(1);
  await deleteSlot("home");
  await put(left);
}

/** A row of another slot, with entries of its own. */
async function rowElsewhere(): Promise<void> {
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "garden",
      timezone: "UTC",
      base_version: null,
      tables: [{ ...budget([AMOUNT], "none"), name: "beds" }],
    },
  } as never);
  const r: Any = await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "the bed by the wall" }],
    ops: [{ table: "garden.beds", intent: "insert", set: { amount: "2" } }],
  } as never);
  await query(s.store, ctx(), { table: "garden.beds", row: r.ops[0].target.row } as never);
  await flushReads(s.store, { ...ctx(), trigger: "flushReads" } as never);
}

/** The store, counting its write transactions; with `fail`, each fails after what it did. */
function watched(fail = false): { store: TenantStore; writes: () => number } {
  let writes = 0;
  const store = new Proxy(s.store, {
    get(of, k) {
      if (k === "write")
        return (fn: (tx: Tx) => Promise<unknown>) => {
          writes++;
          return of.write(async (tx) => {
            const r = await fn(tx as Tx);
            if (fail) throw new Error("cut off");
            return r;
          });
        };
      const v = Reflect.get(of, k);
      return typeof v === "function" ? v.bind(of) : v;
    },
  });
  return { store, writes: () => writes };
}

describe.each(KINDS)("a slot deleted whole, a row of a %s table read before", (kind) => {
  it.each([
    ["first write", FIRST],
    ["every write", EVERY],
  ] as const)(
    "its %s deleted before: its entry goes, and nothing else",
    async (_, said) => {
      const id = await readThenDeleted(kind, said);
      await rowElsewhere();
      await slotDeletedLeaving(id);
      const before = await entries();
      const others = before.filter((x) => x["target"] !== id);
      expect(others.length).toBeGreaterThan(0);
      const log = await rows("SELECT count(*)::int AS n FROM log_events");
      const [tombstone] = await rows(
        "SELECT max(seq) AS n FROM log_events WHERE type = 'deletion.executed'",
      );
      await s.store.write((tx) =>
        tx.query(
          `INSERT INTO residue_progress (id, tombstone_seq) VALUES (1, 100000)
           ON CONFLICT (id) DO UPDATE SET tombstone_seq = 100000`,
        ),
      );
      expect(await repairLeftovers(s.store)).toEqual({ repaired: [id], failed: [] });
      expect(await entries()).toEqual(others);
      // The clean-up after the opening does the slot's tombstone over; no event was written.
      expect(await progress()).toBeLessThanOrEqual(Number(tombstone.n));
      expect(await rows("SELECT count(*)::int AS n FROM log_events")).toEqual(log);
      // Opened again there is nothing to do, and the write lock is not taken.
      const again = watched();
      expect(await repairLastRead(again.store)).toEqual({ repaired: [], failed: [] });
      expect(again.writes()).toBe(0);
    },
    T,
  );
});

// The catalog has a dropped table still. Without the table there, as no operation leaves it, the row's
// slot alone tells.
it.each(["its table there", "its table dropped", "its table not in the catalog"] as const)(
  "the row of a slot that is there stays, its first write deleted too, beside another slot deleted (%s)",
  async (how) => {
    const id = await readThenDeleted("none", FIRST);
    if (how === "its table dropped")
      await draft([{ ...budget([AMOUNT], "none"), name: "plans" }], ["budget"]);
    expect(await rows("SELECT 1 FROM row_origins WHERE row_id = $1", [id])).toEqual([]);
    await rowElsewhere();
    await deleteSlot("garden");
    if (how === "its table not in the catalog")
      await s.store.write((tx) => tx.query("DELETE FROM catalog"));
    const before = await entries();
    expect(before.some((x) => x["target"] === id)).toBe(true);
    const { store, writes } = watched();
    expect(await repairLastRead(store)).toEqual({ repaired: [], failed: [] });
    expect(writes()).toBe(0);
    expect(await entries()).toEqual(before);
  },
  T,
);

it(
  "an entry whose row no header of the log names stays",
  async () => {
    const id = await readThenDeleted("none", FIRST);
    await slotDeletedLeaving(id);
    const [x] = (await entries()).filter((e) => e["target"] === id);
    const unknown = { ...x, target: `r_${"9".repeat(26)}` };
    await put([unknown]);
    expect((await repairLastRead(s.store)).repaired).toEqual([id]);
    expect((await entries()).filter((e) => e["kind"] === "ver")).toEqual([unknown]);
  },
  T,
);

it(
  "cut off before it is committed, it changes nothing, is reported, and the next opening does it",
  async () => {
    const id = await readThenDeleted("none", FIRST);
    await slotDeletedLeaving(id);
    const before = await entries();
    const r = await repairLastRead(watched(true).store);
    expect(r).toMatchObject({ repaired: [], failed: [{ id, error: { message: "cut off" } }] });
    expect(await entries()).toEqual(before);
    expect(await repairLastRead(s.store)).toEqual({ repaired: [id], failed: [] });
  },
  T,
);
