// The register reconciled with the log before each confirmation of a deletion and before the
// due-time scan, not only at the opening (03-deletion «The deletion register: restoring a backup
// does not bring deletions back»). A confirmation whose transaction did not commit, the process
// going on, leaves its entry `intent`; the next confirmation removes it before it writes its own, so
// that no restore makes up a deletion never confirmed beside one that was. One that committed with
// its answer lost is taken as pending, never removed. A cancellation reconciles nothing: it goes
// through with the anchor out of reach or another deletion mismatched, and is refused only when the
// register has that same deletion closed. The scan corrects what
// differs without a write transaction where nothing does. Fictional names.

import {
  type AnchorStore,
  cancelDeletion,
  cancelSlotDeletion,
  type RegistryMismatch,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AFTER_DUE,
  type CommitFault,
  DeletionHistory,
  faulty,
  TENANT,
} from "./testing/deletion-history.fixture.ts";

const T = 180_000;
const h = new DeletionHistory();
beforeAll(() => h.open(), T);
afterAll(() => h.close(), T);
beforeEach(async () => {
  await h.begin();
  await h.note("diary.notes", "rain", RAIN);
}, T);
afterEach(() => h.end());

const RAIN = "it rained all day";
const TEA = "tea at the station";
const SOUP = "soup at noon";
const MINUTE = 60_000;
const later = (at: string, ms: number) => new Date(Date.parse(at) + ms).toISOString();

/** A privacy deletion in the diary whose confirmation ends as `fault`, the process going on. */
const privacyFailing = async (text: string, fault: CommitFault = "not_committed") => {
  const d = await h.privacy(text, faulty(h.store, fault));
  expect(d.error).toBeInstanceOf(Error);
  expect((await h.registered())[d.id]).toBe("intent");
  return d.id;
};
const wholeFailing = async (fault: CommitFault = "not_committed") => {
  const w = await h.whole("diary", { store: faulty(h.store, fault) });
  expect(w.error).toBeInstanceOf(Error);
  expect((await h.registered())[w.id]).toBe("intent");
  return w.id;
};
/** Confirmed and committed. */
const done = async (p: Promise<{ id: string; error?: unknown }>) => {
  const r = await p;
  expect(r.error).toBeUndefined();
  return r.id;
};
/** The anchor with `write` in place of its register writes. */
const anchorWith = (over: Partial<AnchorStore>): AnchorStore =>
  new Proxy(h.anchor, {
    get(target, k) {
      const v = Reflect.get(over, k) ?? Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
/** `run` with `anchor` in place of the history's. */
async function through<R>(anchor: AnchorStore, run: () => Promise<R>): Promise<R> {
  const own = h.anchor;
  h.anchor = anchor;
  try {
    return await run();
  } finally {
    h.anchor = own;
  }
}

describe("a confirmation that never committed, then another", () => {
  it(
    "a privacy deletion in the slot, then the whole slot: the entry removed; a backup of the grace period restores",
    async () => {
      const d = await privacyFailing(RAIN);
      const w = await done(h.whole("diary"));
      expect(await h.registered()).toEqual({ [w]: "pending" });
      const b = await h.backup();
      const r = await h.restore(b);
      expect(r.deletions).toMatchObject({ confirmed: [], executed: [] });
      expect(await h.logged()).toEqual({ [w]: "pending" });
      await h.consistent();
      expect((await h.due(AFTER_DUE)).executed.map((x) => x.id)).toEqual([w]);
      await h.consistent();
      expect(d).not.toBe(w);
    },
    T,
  );

  it(
    "the same, restored from a backup before both: only the whole slot's made up, carried out when due, the replay the same",
    async () => {
      const b = await h.backup();
      await privacyFailing(RAIN);
      const w = await done(h.whole("diary"));
      await h.restore(b);
      expect(await h.logged()).toEqual({ [w]: "pending" });
      await h.consistent();
      expect((await h.due(AFTER_DUE)).executed.map((x) => x.id)).toEqual([w]);
      expect(await h.registered()).toEqual({ [w]: "executed" });
      expect(await h.holds(RAIN)).toBe(false);
      await h.consistent();
    },
    T,
  );

  it(
    "the same, the whole slot's immediate: carried out, then made up again from a backup before both",
    async () => {
      const b = await h.backup();
      await privacyFailing(RAIN);
      const w = await done(h.whole("diary", { immediate: true }));
      expect(await h.registered()).toEqual({ [w]: "executed" });
      await h.restore(b);
      expect(await h.logged()).toEqual({ [w]: "executed" });
      await h.consistent();
      expect(await h.due(AFTER_DUE)).toEqual({ executed: [], failed: [] });
    },
    T,
  );

  it.each(["in the grace period", "before both"] as const)(
    "a whole slot's, confirmed again and withdrawn: the entry removed; a backup %s restores",
    async (when) => {
      const before = await h.backup();
      const w0 = await wholeFailing();
      const w1 = await done(h.whole("diary"));
      expect(await h.registered()).toEqual({ [w1]: "pending" });
      const during = await h.backup();
      await h.withdrawWhole(w1);
      await h.restore(when === "before both" ? before : during);
      expect((await h.registered())[w0]).toBeUndefined();
      expect(await h.registered()).toEqual({ [w1]: "cancelled" });
      expect(await h.slotId("diary")).toBeDefined();
      await h.consistent();
    },
    T,
  );

  it(
    "a whole slot's, then confirmed again as immediate, a backup taken after: nothing made up on the slot deleted",
    async () => {
      await wholeFailing();
      const w1 = await done(h.whole("diary", { immediate: true }));
      await h.restore(await h.backup());
      expect(await h.logged()).toEqual({ [w1]: "executed" });
      expect(await h.registered()).toEqual({ [w1]: "executed" });
      await h.consistent();
    },
    T,
  );

  it(
    "a whole slot's, then a privacy deletion in the slot: the entry removed",
    async () => {
      await wholeFailing();
      const d = await done(h.privacy(RAIN));
      expect(await h.registered()).toEqual({ [d]: "pending" });
      await h.consistent();
    },
    T,
  );
});

describe("a confirmation that committed, its answer lost", () => {
  it(
    "a privacy deletion's: the next confirmation takes it as pending, and the whole slot's lists it",
    async () => {
      const d = await privacyFailing(RAIN, "answer_lost");
      const w = await done(h.whole("diary"));
      expect(await h.registered()).toEqual({ [d]: "pending", [w]: "pending" });
      expect(await h.listOf(w)).toEqual([d]);
      await h.consistent();
    },
    T,
  );

  it(
    "a whole slot's: the next confirmation, in another slot, takes it as pending; carried out when due",
    async () => {
      const w = await wholeFailing("answer_lost");
      const d = await done(h.privacy(SOUP));
      expect(await h.registered()).toEqual({ [d]: "pending", [w]: "pending" });
      expect((await h.due(AFTER_DUE)).executed.map((x) => x.id).sort()).toEqual([d, w].sort());
      await h.consistent();
    },
    T,
  );
});

describe("a register the log cannot have reached", () => {
  /** An entry pending of a deletion the log never had. */
  const ghost = async () => {
    const d = await done(h.privacy(SOUP));
    const entry = (await h.register())[d];
    if (entry === undefined) throw new Error("no entry");
    const id = `pi_${"G".repeat(16)}`;
    await h.anchor.putDeletion(TENANT as never, { ...entry, deletion: id as never });
    return { d, id };
  };

  it(
    "either confirmation is refused, nothing written",
    async () => {
      const { d, id } = await ghost();
      const before = await h.register();
      const end = (await h.backup()).upto;
      for (const r of [await h.privacy(RAIN), await h.whole("diary")])
        expect(r.error).toMatchObject({ code: "internal", detail: { reason: "inconsistent" } });
      expect(await h.register()).toEqual(before);
      expect((await h.backup()).upto).toBe(end);
      expect(await h.logged()).toEqual({ [d]: "pending" });
      expect(id).toBeDefined();
    },
    T,
  );

  it(
    "either cancellation goes through",
    async () => {
      const p = await done(h.privacy(RAIN));
      const w = await done(h.whole("diary"));
      const { id } = await ghost();
      await h.withdrawWhole(w);
      await h.withdraw(p);
      expect(await h.registered()).toMatchObject({
        [w]: "cancelled",
        [p]: "cancelled",
        [id]: "pending",
      });
    },
    T,
  );
});

describe("a cancellation of a deletion the register has closed, pending in the log", () => {
  /** The cancellation of `id`, and what it told its host. */
  const cancel = async (kind: "privacy" | "slot", id: string) => {
    const told: (readonly RegistryMismatch[])[] = [];
    const o = { onRegistryMismatch: (m: readonly RegistryMismatch[]) => told.push(m) };
    const error = await (kind === "slot"
      ? cancelSlotDeletion(h.store, h.anchor, h.ctx(), { deletion: id }, o)
      : cancelDeletion(h.store, h.anchor, h.ctx(), {
          id,
          request: { content: `cancel ${id}` },
          ...o,
        })
    ).then(
      () => undefined,
      (e: unknown) => e,
    );
    return { error, told };
  };
  const closed = async (kind: "privacy" | "slot", state: "executed" | "cancelled") => {
    const id = await done(kind === "slot" ? h.whole("diary") : h.privacy(RAIN));
    const entry = (await h.register())[id];
    if (entry === undefined) throw new Error("no entry");
    await h.anchor.putDeletion(TENANT as never, { ...entry, state });
    return { id, slot: entry.slotId === undefined ? {} : { slotId: entry.slotId } };
  };
  const cases = [
    ["privacy", "executed"],
    ["privacy", "cancelled"],
    ["slot", "executed"],
    ["slot", "cancelled"],
  ] as const;

  it.each(cases)(
    "%s, %s: refused, the host told which, nothing written",
    async (kind, state) => {
      const { id, slot } = await closed(kind, state);
      const before = await h.anchor.read(TENANT as never);
      const end = (await h.backup()).upto;
      const r = await cancel(kind, id);
      expect(r.error).toMatchObject({ code: "internal", detail: { reason: "inconsistent" } });
      expect(r.told).toEqual([[{ deletion: id, registry: state, log: "pending", kind, ...slot }]]);
      expect(await h.anchor.read(TENANT as never)).toEqual(before);
      expect((await h.backup()).upto).toBe(end);
      expect(await h.logged()).toEqual({ [id]: "pending" });
    },
    T,
  );

  it.each(["privacy", "slot"] as const)(
    "%s, executed, the register not to be read before the commit: cancelled in the log, the entry stays executed and is reported",
    async (kind) => {
      const { id } = await closed(kind, "executed");
      let reads = 0;
      const late = anchorWith({
        read: async (tenant) => {
          if (reads++ === 0) throw new Error("the anchor is out of reach");
          return own.read(tenant);
        },
      });
      const own = h.anchor;
      const r = await through(late, () => cancel(kind, id));
      expect(r).toEqual({ error: undefined, told: [] });
      expect(reads).toBeGreaterThan(1);
      expect(await h.logged()).toEqual({ [id]: "cancelled" });
      expect(await h.registered()).toEqual({ [id]: "executed" });
      // The next confirmation finds them apart.
      expect((await h.privacy(SOUP)).error).toMatchObject({ code: "internal" });
    },
    T,
  );
});

describe("a cancellation with the anchor out of reach", () => {
  it(
    "either goes through; the next reconciliation moves the entries to cancelled",
    async () => {
      const p = await done(h.privacy(RAIN));
      const w = await done(h.whole("diary"));
      const down = async () => {
        throw new Error("the anchor is out of reach");
      };
      await through(anchorWith({ read: down, putDeletion: down }), async () => {
        await h.withdrawWhole(w);
        await h.withdraw(p);
      });
      expect(await h.logged()).toEqual({ [p]: "cancelled", [w]: "cancelled" });
      expect(await h.registered()).toEqual({ [p]: "pending", [w]: "pending" });
      expect(await h.due(AFTER_DUE)).toEqual({ executed: [], failed: [] });
      expect(await h.registered()).toEqual({ [p]: "cancelled", [w]: "cancelled" });
      await h.consistent();
    },
    T,
  );
});

describe("the due-time scan", () => {
  /** `h.store`, counting the write transactions it is asked for. */
  const counting = () => {
    const n = { writes: 0 };
    const store = new Proxy(h.store, {
      get(target, k) {
        if (k === "write") n.writes++;
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as TenantStore;
    return { n, store };
  };

  it(
    "nothing to correct: no write transaction, with no deletion, with one pending, with an intent in passage",
    async () => {
      const { n, store } = counting();
      expect(await h.due(h.now(), store)).toEqual({ executed: [], failed: [] });
      const d = await done(h.privacy(SOUP));
      const w = await wholeFailing("answer_lost");
      expect(await h.due(h.now(), store)).toEqual({ executed: [], failed: [] });
      expect(n.writes).toBe(0);
      expect(await h.registered()).toEqual({ [d]: "pending", [w]: "intent" });
    },
    T,
  );

  it(
    "an entry left by a confirmation that never committed: removed",
    async () => {
      const d = await privacyFailing(RAIN);
      expect(await h.due(h.now())).toEqual({ executed: [], failed: [] });
      expect((await h.registered())[d]).toBeUndefined();
      await h.consistent();
    },
    T,
  );

  it(
    "a combination normal running cannot reach: it alone is reported, the others carried out",
    async () => {
      const bad = await done(h.privacy(SOUP));
      const good = await done(h.privacy(RAIN));
      const entry = (await h.register())[bad];
      if (entry === undefined) throw new Error("no entry");
      await h.anchor.putDeletion(TENANT as never, { ...entry, state: "cancelled" });
      const r = await h.due(AFTER_DUE);
      expect(r.executed.map((x) => x.id)).toEqual([good]);
      expect(r.failed).toEqual([{ id: bad, reason: "registry_mismatch" }]);
      expect((await h.registered())[bad]).toBe("cancelled");
      expect((await h.logged())[bad]).toBe("pending");
    },
    T,
  );

  it(
    "an intent in passage corrected along with another entry, carried out, then set back to pending by the confirming process: the next run settles it, one tombstone",
    async () => {
      const stale = await privacyFailing(SOUP);
      // The confirming process stops between its commit and its move to pending; the scan runs
      // there, corrects the other entry and this one with it, and carries the deletion out.
      let scanned: Awaited<ReturnType<typeof h.due>> | undefined;
      const real = h.anchor;
      const pausing = anchorWith({
        putDeletion: async (tenant, entry) => {
          if (entry.state === "pending" && scanned === undefined)
            scanned = await through(real, async () => {
              // The entry the confirmation's own reconciliation removed, as another process's
              // confirmation in passage would leave one again.
              const left = { ...entry, deletion: stale as never, state: "intent" as const };
              await real.putDeletion(tenant, left);
              return h.due(later(h.now(), MINUTE));
            });
          return real.putDeletion(tenant, entry);
        },
      });
      const w = await through(pausing, () => done(h.whole("diary", { immediate: true })));
      expect(scanned?.executed.map((x) => x.id)).toEqual([w]);
      expect(await h.registered()).toEqual({ [w]: "pending" });
      expect(await h.logged()).toEqual({ [w]: "executed" });
      expect(await h.due(AFTER_DUE)).toEqual({ executed: [], failed: [] });
      expect(await h.registered()).toEqual({ [w]: "executed" });
      expect(
        await h.rows("SELECT seq FROM log_events WHERE type = 'deletion.executed'"),
      ).toHaveLength(1);
      expect(await h.holds(TEA)).toBe(false);
      await h.consistent();
    },
    T,
  );
});
