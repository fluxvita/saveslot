// The deletions that fall due, carried out (02-architecture §L6 `maintenance`, «Background tasks», §4
// `openTenant` step 5; 03-deletion «deletion register»): `dueDeletions` plans by "now" against the due time;
// `runDueDeletions` carries out each one still pending and due, its registry entry pending too, and
// reports the rest. Two runs reaching the same deletion carry it out once. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  dueDeletions,
  previewDeletion,
  type ReadTx,
  runDueDeletions,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const CONFIRMED_AT = "2026-11-10T08:00:00.000Z";
/** The grace period is 24 hours: due at 2026-11-11T08:00:00Z. */
const BEFORE_DUE = "2026-11-11T07:59:59.000Z";
const DUE = "2026-11-11T08:00:00.000Z";

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
const ctx = (now = CONFIRMED_AT) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
/** A lunch said as `text`, its words deleted: the deletion's ID. */
async function deletedLunch(text: string): Promise<string> {
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text }],
    ops: [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
  });
  const source = (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.["source_id"] as string;
  const { binding } = await previewDeletion(s.store, { sources: [source] });
  const r = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${text}` });
  return r.deletion.id;
}
const run = (now: string) => runDueDeletions(s.store, anchor, { tenant: TENANT as never, now });
const stateOf = async (id: string) =>
  (await rows("SELECT state FROM deletions WHERE id = $1", [id]))[0]?.["state"];
const tombstones = async () =>
  (await rows("SELECT count(*)::int AS n FROM log_events WHERE type = 'deletion.executed'"))[0]?.[
    "n"
  ];

beforeAll(async () => {
  s = await openReusable("saveslot-delete-due-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-due-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the deletions that fall due", () => {
  it(
    "planned by now against the due time: not before it, at it and after",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      const plan = (now: string) => s.store.read((tx) => dueDeletions(tx, now));
      expect(await plan(BEFORE_DUE)).toEqual([]);
      expect((await plan(DUE)).map((x) => x.id)).toEqual([id]);
      expect((await plan("2026-12-01T00:00:00.000Z")).map((x) => x.id)).toEqual([id]);
    },
    T,
  );

  it(
    "carried out once due, and only then; its registry entry executed",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      expect(await run(BEFORE_DUE)).toEqual({ executed: [], failed: [] });
      expect(await stateOf(id)).toBe("pending");
      const r = await run(DUE);
      expect(r.failed).toEqual([]);
      expect(r.executed.map((x) => x.id)).toEqual([id]);
      expect(await stateOf(id)).toBe("executed");
      expect(
        (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === id)?.state,
      ).toBe("executed");
      // Run again: nothing left to do.
      expect(await run(DUE)).toEqual({ executed: [], failed: [] });
      expect(await tombstones()).toBe(1);
    },
    T,
  );

  it(
    "two runs at once reaching the same deletion carry it out once",
    async () => {
      const a = await deletedLunch("a lunch of 12");
      const b = await deletedLunch("a lunch of 15");
      const [r1, r2] = await Promise.all([run(DUE), run(DUE)]);
      const done = [...r1.executed, ...r2.executed].map((x) => x.id).sort();
      expect(done).toEqual([a, b].sort());
      expect([...r1.failed, ...r2.failed]).toEqual([]);
      expect(await tombstones()).toBe(2);
    },
    T,
  );

  const HELD = "2026-11-18T08:00:00.000Z";
  const entryOf = async (id: string) =>
    (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === id);
  /** Written into the register by hand: this release never holds a deletion. */
  const hold = async (id: string, heldUntil = HELD) => {
    const entry = await entryOf(id);
    if (entry === undefined) throw new Error("no registry entry");
    await anchor.putDeletion(TENANT as never, { ...entry, heldUntil });
  };

  it(
    "held: not carried out nor reported before heldUntil, the others carried out; at it, carried out, the key gone",
    async () => {
      const held = await deletedLunch("a lunch of 12");
      const other = await deletedLunch("a lunch of 15");
      await hold(held);
      const r = await run(DUE);
      expect(r.failed).toEqual([]);
      expect(r.executed.map((x) => x.id)).toEqual([other]);
      expect(await run("2026-11-18T07:59:59.999Z")).toEqual({ executed: [], failed: [] });
      expect(await stateOf(held)).toBe("pending");
      // A new deletion is confirmed meanwhile, and the hold stays.
      await deletedLunch("a lunch of 20");
      expect(await entryOf(held)).toMatchObject({ state: "pending", heldUntil: HELD });
      expect((await run(HELD)).executed.map((x) => x.id)).toContain(held);
      const after = await entryOf(held);
      expect(after?.state).toBe("executed");
      expect(after).not.toHaveProperty("heldUntil");
    },
    T,
  );

  it.each([
    ["far later than 7 days after its due time", "9999-12-31T23:59:59.999Z"],
    ["a month and a day that do not exist", "2026-13-45T08:00:00.000Z"],
    ["a day that does not exist, before its due time", "2026-11-00T08:00:00.000Z"],
    ["the 30th of February", "2026-02-30T08:00:00.000Z"],
  ])(
    "held until a wrong value, %s: carried out 7 days after its due time",
    async (_, wrong) => {
      const id = await deletedLunch("a lunch of 12");
      await hold(id, wrong);
      expect(await run("2026-11-18T07:59:59.999Z")).toEqual({ executed: [], failed: [] });
      expect((await run(HELD)).executed.map((x) => x.id)).toEqual([id]);
      expect(await entryOf(id)).not.toHaveProperty("heldUntil");
    },
    T,
  );

  it(
    "held after the run read the register: read again under the lock, not carried out",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      let writes = 0;
      const store = new Proxy(s.store, {
        get(target, key) {
          const v = Reflect.get(target, key, target);
          if (key === "write")
            return async (fn: never) => {
              writes += 1;
              if (writes === 1) await hold(id);
              return target.write(fn);
            };
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      expect(await runDueDeletions(store, anchor, { tenant: TENANT as never, now: DUE })).toEqual({
        executed: [],
        failed: [],
      });
      expect(writes).toBe(1);
      expect(await stateOf(id)).toBe("pending");
    },
    T,
  );

  it(
    "the register not readable under the lock: nothing carried out, reported; the next run carries it out",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      const boom = new Error("the register cannot be read");
      let reads = 0;
      const failing = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key, target);
          if (key === "read")
            return (tenant: never) => {
              reads += 1;
              return reads === 2 ? Promise.reject(boom) : target.read(tenant);
            };
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const r = await runDueDeletions(s.store, failing, { tenant: TENANT as never, now: DUE });
      expect(r).toEqual({ executed: [], failed: [{ id, reason: "error", error: boom }] });
      expect(await stateOf(id)).toBe("pending");
      expect((await run(DUE)).executed.map((x) => x.id)).toEqual([id]);
    },
    T,
  );

  it(
    "held and cancelled before its due time: the key gone from the register",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      await hold(id);
      await cancelDeletion(s.store, anchor, ctx("2026-11-10T09:00:00.000Z"), {
        id,
        request: { content: `cancel ${id}` },
      });
      const after = await entryOf(id);
      expect(after?.state).toBe("cancelled");
      expect(after).not.toHaveProperty("heldUntil");
      expect(await run(HELD)).toEqual({ executed: [], failed: [] });
    },
    T,
  );

  it(
    "held, its state behind the log: reconciling moves it on without the key",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      const pending = await entryOf(id);
      if (pending === undefined) throw new Error("no registry entry");
      await run(DUE);
      await anchor.putDeletion(TENANT as never, { ...pending, heldUntil: HELD });
      expect(await run(DUE)).toEqual({ executed: [], failed: [] });
      const after = await entryOf(id);
      expect(after?.state).toBe("executed");
      expect(after).not.toHaveProperty("heldUntil");
    },
    T,
  );

  it(
    "a registry entry not pending: left as it is and reported, the others carried out",
    async () => {
      const a = await deletedLunch("a lunch of 12");
      const b = await deletedLunch("a lunch of 15");
      const entry = (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === a);
      if (entry === undefined) throw new Error("no registry entry");
      await anchor.putDeletion(TENANT as never, { ...entry, state: "cancelled" });
      const r = await run(DUE);
      expect(r.failed).toEqual([{ id: a, reason: "registry_mismatch" }]);
      expect(r.executed.map((x) => x.id)).toEqual([b]);
      expect(await stateOf(a)).toBe("pending");
    },
    T,
  );

  it(
    "a registry entry pending that the log has executed: the run reconciles it, nothing reported",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      await run(DUE);
      const entry = (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === id);
      if (entry === undefined) throw new Error("no registry entry");
      // The registry's write after the tombstone failed (left to reconciliation).
      await anchor.putDeletion(TENANT as never, { ...entry, state: "pending" });
      expect(await run(DUE)).toEqual({ executed: [], failed: [] });
      expect(
        (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === id)?.state,
      ).toBe("executed");
      expect(await tombstones()).toBe(1);
    },
    T,
  );

  it(
    "a registry entry pending that reconciling cannot settle: reported, the others carried out",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      const entry = (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === id);
      if (entry === undefined) throw new Error("no registry entry");
      // An entry the log has no deletion for.
      const stray = `${id.slice(0, -1)}${id.endsWith("Z") ? "Y" : "Z"}`;
      await anchor.putDeletion(TENANT as never, { ...entry, deletion: stray as never });
      const r = await run(DUE);
      expect(r.failed.map((x) => [x.id, x.reason])).toEqual([[stray, "registry_mismatch"]]);
      expect(r.executed.map((x) => x.id)).toEqual([id]);
    },
    T,
  );

  it(
    "carried out by another run between this run's reading of the log and of the registry: not reported",
    async () => {
      const id = await deletedLunch("a lunch of 12");
      // This run reads the log (pending), then the registry; the other run carries the deletion
      // out, and writes its registry entry, in between.
      let reads = 0;
      const racing = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key, target);
          if (key === "read")
            return async (tenant: never) => {
              reads += 1;
              if (reads === 1) expect((await run(DUE)).executed.map((x) => x.id)).toEqual([id]);
              return target.read(tenant);
            };
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const r = await runDueDeletions(s.store, racing, { tenant: TENANT as never, now: DUE });
      expect(r).toEqual({ executed: [], failed: [] });
      expect(await stateOf(id)).toBe("executed");
      expect(await tombstones()).toBe(1);
    },
    T,
  );

  it(
    "a deletion whose transaction throws: reported, still pending, the others carried out; the next run carries it out",
    async () => {
      const a = await deletedLunch("a lunch of 12");
      const b = await deletedLunch("a lunch of 15");
      const boom = new Error("the write failed");
      let writes = 0;
      const store = new Proxy(s.store, {
        get(target, key) {
          const v = Reflect.get(target, key, target);
          if (key === "write")
            return (fn: never) => {
              writes += 1;
              return writes === 1 ? Promise.reject(boom) : target.write(fn);
            };
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const first = [a, b].sort()[0] as string;
      const second = [a, b].sort()[1] as string;
      const r = await runDueDeletions(store, anchor, { tenant: TENANT as never, now: DUE });
      expect(r.failed).toEqual([{ id: first, reason: "error", error: boom }]);
      expect(r.executed.map((x) => x.id)).toEqual([second]);
      expect(await stateOf(first)).toBe("pending");
      expect((await run(DUE)).executed.map((x) => x.id)).toEqual([first]);
      expect(await tombstones()).toBe(2);
    },
    T,
  );
});
