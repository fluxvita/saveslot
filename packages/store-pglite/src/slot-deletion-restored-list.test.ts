// The deletions a whole slot's confirmation made up at a restore lists (03-deletion «Where the list
// comes from», «An entry for a whole-slot deletion»): every other deletion of the slot the log side
// has at that moment, those the restore made up first among them; the entry's own list keeps what it
// had and gains what it lacked. The due execution and the import's placeholder tombstone go by the event's list, so a
// deletion the restored log lacks (confirmed after the backup, of a source it does not hold; a
// whole-slot deletion withdrawn after it) keeps neither from its end. Each history is restored, then
// carried out when due, exported and imported both ways, and replayed. Fictional names.

import { listSlotDeletions, slotDeletionStatus } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AFTER_DUE,
  type Any,
  DeletionHistory,
  RESTORED_AT,
  TARGET,
  TENANT,
} from "./testing/deletion-history.fixture.ts";

const T = 180_000;
const h = new DeletionHistory();
beforeAll(() => h.open(), T);
afterAll(() => h.close(), T);
beforeEach(() => h.begin(), T);
afterEach(() => h.end());

const SAID = "a late walk by the river";
/** The due time of a privacy deletion confirmed on the first of December, past; a whole slot's not. */
const PRIVACY_DUE = "2026-12-02T12:00:00.000Z";

/** Carried out when due: executed, the slot and its content gone, the tenant consistent. */
async function carriedOut(w: string, listed: Record<string, string>) {
  const r = await h.due(AFTER_DUE);
  expect(r.failed).toEqual([]);
  expect(r.executed.map((x) => x.id)).toContain(w);
  expect(await h.tombstoneOf(w)).toEqual(listed);
  expect((await h.registered())[w]).toBe("executed");
  expect(await h.slotId("diary")).toBeUndefined();
  expect(await h.holds("tea at the station")).toBe(false);
  expect(await h.holds(SAID)).toBe(false);
  await h.consistent();
  expect(await h.due(AFTER_DUE)).toEqual({ executed: [], failed: [] });
}

/** The tenant as it is now exported and imported both ways: `w` ends at the target either way. */
async function importsBothWays(w: string, listed: Record<string, string>) {
  // Its content as placeholders: the import's tombstone.
  const bare = await h.imported(await h.exported(false));
  expect(await h.tombstoneOf(w, bare)).toEqual(listed);
  expect((await h.registered(TARGET))[w]).toBe("executed");
  await h.consistent(bare, TARGET);
}
async function importsPending(w: string, listed: Record<string, string>) {
  const full = await h.imported(await h.exported(true));
  expect((await h.registered(TARGET))[w]).toBe("pending");
  await h.consistent(full, TARGET);
  const r = await h.due(AFTER_DUE, full, TARGET);
  expect(r.failed).toEqual([]);
  expect(r.executed.map((x) => x.id)).toContain(w);
  expect(await h.tombstoneOf(w, full)).toEqual(listed);
  await h.consistent(full, TARGET);
}

describe("a privacy deletion of a source the restored log lacks, listed by the whole slot's", () => {
  /** Backup; a late source, its privacy deletion ended as `how`; the whole slot confirmed. */
  const history = async (how: "pending" | "cancelled" | "executed") => {
    const b = await h.backup();
    await h.note("diary.notes", "walk", SAID);
    const d = (await h.privacy(SAID)).id;
    if (how === "cancelled") await h.withdraw(d);
    if (how === "executed") expect((await h.due(PRIVACY_DUE)).executed).toHaveLength(1);
    const w = (await h.whole("diary")).id;
    expect(await h.listOf(w)).toEqual([d]);
    return { b, d, w };
  };

  it.each(["pending", "cancelled", "executed"] as const)(
    "%s: left out of the event's list, kept in the entry's; carried out when due",
    async (how) => {
      const { b, d, w } = await history(how);
      await h.restore(b, how === "executed" ? PRIVACY_DUE : RESTORED_AT);
      expect(await h.logged()).toEqual({ [w]: "pending" });
      expect(await h.listOf(w)).toEqual([]);
      expect((await h.register())[w]?.deletions).toEqual([{ deletion: d, kind: "privacy" }]);
      expect((await h.register())[d]?.absentAtRestore).toBeDefined();
      await h.consistent();
      await carriedOut(w, {});
    },
    T,
  );

  it.each(["pending", "cancelled", "executed"] as const)(
    "%s: exported as placeholders, the import puts the tombstone",
    async (how) => {
      const { b, w } = await history(how);
      await h.restore(b, how === "executed" ? PRIVACY_DUE : RESTORED_AT);
      await importsBothWays(w, {});
    },
    T,
  );

  it.each(["pending", "cancelled", "executed"] as const)(
    "%s: exported with its content, it imports pending and is carried out at the target",
    async (how) => {
      const { b, w } = await history(how);
      await h.restore(b, how === "executed" ? PRIVACY_DUE : RESTORED_AT);
      await importsPending(w, {});
    },
    T,
  );

  it.each(["pending", "cancelled", "executed"] as const)(
    "%s: carried out after the restore, then restored from a backup taken before that: the tombstone made up lists it as the register does, past the event's list",
    async (how) => {
      const { b, d, w } = await history(how);
      await h.restore(b, how === "executed" ? PRIVACY_DUE : RESTORED_AT);
      const again = await h.backup();
      await carriedOut(w, {});
      await h.restore(again, AFTER_DUE);
      expect(await h.listOf(w)).toEqual([]);
      const as = how === "cancelled" ? "cancelled" : "executed";
      expect(await h.tombstoneOf(w)).toEqual({ [d]: as });
      expect(await h.logged()).toEqual({ [w]: "executed", [d]: as });
      expect(await h.registered()).toEqual({ [w]: "executed", [d]: as });
      await h.consistent();
      // The file of that log imports too.
      const there = await h.imported(await h.exported(false));
      await h.consistent(there, TARGET);
      expect(await h.logged(there)).toEqual({ [w]: "executed", [d]: as });
    },
    T,
  );
});

describe("a privacy deletion the restore makes up first", () => {
  it.each(["pending", "cancelled", "executed"] as const)(
    "%s, its source in the backup: listed when the log side has it by then",
    async (how) => {
      await h.note("diary.notes", "walk", SAID);
      const b = await h.backup();
      const d = (await h.privacy(SAID)).id;
      if (how === "cancelled") await h.withdraw(d);
      if (how === "executed") await h.due(PRIVACY_DUE);
      const w = (await h.whole("diary")).id;
      await h.restore(b, how === "executed" ? PRIVACY_DUE : RESTORED_AT);
      // One withdrawn after the backup was never confirmed in the restored log: nothing to make up.
      const listed = how === "cancelled" ? [] : [d];
      expect(await h.listOf(w)).toEqual(listed);
      expect((await h.register())[w]?.deletions).toEqual([{ deletion: d, kind: "privacy" }]);
      await h.consistent();
      const as = Object.fromEntries(listed.map((x) => [x, "executed"]));
      await importsBothWays(w, as);
      await carriedOut(w, as);
    },
    T,
  );
});

describe("a whole-slot deletion withdrawn, listed by the later one", () => {
  it(
    "the backup before both: left out of the event's list; carried out when due, imported both ways",
    async () => {
      const b = await h.backup();
      const w1 = (await h.whole("diary")).id;
      await h.withdrawWhole(w1);
      const w2 = (await h.whole("diary")).id;
      expect(await h.listOf(w2)).toEqual([w1]);
      await h.restore(b);
      expect(await h.listOf(w2)).toEqual([]);
      expect((await h.register())[w2]?.deletions).toEqual([{ deletion: w1, kind: "slot" }]);
      await h.consistent();
      const bare = await h.exported(false);
      const full = await h.exported(true);
      await carriedOut(w2, {});
      const there = await h.imported(bare);
      expect(await h.tombstoneOf(w2, there)).toEqual({});
      await h.consistent(there, TARGET);
      expect(full.length).toBeGreaterThan(0);
    },
    T,
  );

  it(
    "the backup before both, exported with its content: pending at the target, carried out there",
    async () => {
      const b = await h.backup();
      const w1 = (await h.whole("diary")).id;
      await h.withdrawWhole(w1);
      const w2 = (await h.whole("diary")).id;
      await h.restore(b);
      await importsPending(w2, {});
    },
    T,
  );

  it(
    "restored to the backup before both, then to one taken while the first was pending: the entry's whole list lists the first again",
    async () => {
      const b0 = await h.backup();
      const w1 = (await h.whole("diary")).id;
      const b1 = await h.backup();
      await h.withdrawWhole(w1);
      const w2 = (await h.whole("diary")).id;
      await h.restore(b0);
      expect(await h.listOf(w2)).toEqual([]);
      await h.consistent();
      const r = (await h.restore(b1)) as Any;
      expect(r.deletions).toMatchObject({ cancelled: [w1], confirmed: [w2] });
      expect(await h.logged()).toEqual({ [w1]: "cancelled", [w2]: "pending" });
      expect(await h.listOf(w2)).toEqual([w1]);
      expect((await h.register())[w2]?.deletions).toEqual([{ deletion: w1, kind: "slot" }]);
      await h.consistent();
      await importsBothWays(w2, { [w1]: "cancelled" });
      await carriedOut(w2, { [w1]: "cancelled" });
    },
    T,
  );
});

describe("a deletion the log has and the register entry's list never had", () => {
  // The whole slot confirmed on a log restored to before the other deletion: neither its event nor
  // its entry lists it. A later restore, from a backup that has it, brings it back to the log.
  /** After that restore: the event and the entry both list `d`; it all ends as it should. */
  const ends = async (w: string, d: string, kind: "privacy" | "slot", state: string) => {
    expect(await h.listOf(w)).toEqual([d]);
    expect((await h.register())[w]?.deletions).toEqual([{ deletion: d, kind }]);
    await h.consistent();
    await carriedOut(w, { [d]: state });
    expect(await h.logged()).toEqual({ [w]: "executed", [d]: state });
    expect(await h.registered()).toEqual({ [w]: "executed", [d]: state });
  };

  it(
    "a whole-slot deletion withdrawn",
    async () => {
      const b0 = await h.backup();
      const w1 = (await h.whole("diary")).id;
      const b1 = await h.backup();
      await h.withdrawWhole(w1);
      await h.restore(b0);
      const w3 = (await h.whole("diary")).id;
      expect(await h.listOf(w3)).toEqual([]);
      await h.restore(b1);
      await ends(w3, w1, "slot", "cancelled");
    },
    T,
  );

  it.each(["pending", "cancelled"] as const)(
    "a privacy deletion, %s",
    async (how) => {
      const b0 = await h.backup();
      await h.note("diary.notes", "walk", SAID);
      const b1 = await h.backup();
      const d = (await h.privacy(SAID)).id;
      const b2 = await h.backup();
      if (how === "cancelled") await h.withdraw(d);
      await h.restore(b0);
      const w3 = (await h.whole("diary")).id;
      expect(await h.listOf(w3)).toEqual([]);
      await h.restore(how === "cancelled" ? b2 : b1);
      await ends(w3, d, "privacy", how === "cancelled" ? "cancelled" : "executed");
    },
    T,
  );

  it(
    "a privacy deletion pending, the whole slot carried out at once: the tombstone the restore makes up lists it executed",
    async () => {
      const b0 = await h.backup();
      await h.note("diary.notes", "walk", SAID);
      const b1 = await h.backup();
      const d = (await h.privacy(SAID)).id;
      await h.restore(b0);
      const w3 = (await h.whole("diary", { immediate: true })).id;
      expect(await h.tombstoneOf(w3)).toEqual({});
      await h.restore(b1);
      expect(await h.listOf(w3)).toEqual([d]);
      expect(await h.tombstoneOf(w3)).toEqual({ [d]: "executed" });
      expect((await h.register())[w3]?.deletions).toEqual([{ deletion: d, kind: "privacy" }]);
      expect(await h.logged()).toEqual({ [w3]: "executed", [d]: "executed" });
      expect(await h.registered()).toEqual({ [w3]: "executed", [d]: "executed" });
      expect(await h.holds(SAID)).toBe(false);
      await h.consistent();
    },
    T,
  );
});

describe("the register lost, and a backup taken while a withdrawn whole-slot deletion was pending", () => {
  it(
    "the restore is refused, nothing written; a backup from before that deletion, or from after its withdrawal, restores",
    async () => {
      const before = await h.backup();
      const w1 = (await h.whole("diary")).id;
      const during = await h.backup();
      await h.withdrawWhole(w1);
      const after = await h.backup();
      const w2 = (await h.whole("diary")).id;
      await h.restore(before);
      // The register lost: built again from the log, which has the later deletion only.
      for (const id of [w1, w2]) await h.anchor.removeDeletion(TENANT as never, id as never);
      await h.reconciled();
      expect(await h.registered()).toEqual({ [w2]: "pending" });
      const kept = await h.register();
      await expect(h.restore(during)).rejects.toMatchObject({
        code: "registry_log_impossible",
        beforeWriting: true,
      });
      expect(await h.register()).toEqual(kept);
      await h.restore(before);
      expect(await h.logged()).toEqual({ [w2]: "pending" });
      await h.consistent();
      await h.restore(after);
      expect(await h.logged()).toEqual({ [w1]: "cancelled", [w2]: "pending" });
      await h.consistent();
      await carriedOut(w2, { [w1]: "cancelled" });
    },
    T,
  );
});

describe("an entry built from the log, its list", () => {
  it(
    "the register lost after a restore made a tombstone up past the event's list: the entries come back from the tombstone, the withdrawn whole-slot deletion's with its slot, though its confirmation is not in the log; the file of that log imports",
    async () => {
      const b = await h.backup();
      const slot = await h.slotId("diary");
      const w1 = (await h.whole("diary")).id;
      await h.withdrawWhole(w1);
      const w2 = (await h.whole("diary")).id;
      await h.restore(b);
      const again = await h.backup();
      await h.due(AFTER_DUE);
      await h.restore(again, AFTER_DUE);
      expect(await h.listOf(w2)).toEqual([]);
      expect(await h.tombstoneOf(w2)).toEqual({ [w1]: "cancelled" });
      await h.consistent();
      for (const id of [w1, w2]) await h.anchor.removeDeletion(TENANT as never, id as never);
      await h.reconciled();
      const back = await h.register();
      expect(back[w1]).toMatchObject({ kind: "slot", state: "cancelled", slotId: slot });
      expect(back[w2]).toMatchObject({
        state: "executed",
        slotId: slot,
        deletions: [{ deletion: w1, kind: "slot" }],
      });
      await h.consistent();
      const there = await h.imported(await h.exported(false));
      expect(await h.registered(TARGET)).toEqual({ [w1]: "cancelled", [w2]: "executed" });
      await h.consistent(there, TARGET);
      // The whole list, once more restored to before both: the tombstone lists the first again.
      await h.restore(b, AFTER_DUE);
      expect(await h.tombstoneOf(w2)).toEqual({ [w1]: "cancelled" });
      await h.consistent();
    },
    T,
  );
});

describe("a list that names deletions, imported", () => {
  /** One privacy deletion withdrawn, one pending, both listed by the whole slot's. */
  const history = async () => {
    await h.note("diary.notes", "walk", SAID);
    const cancelled = (await h.privacy(SAID)).id;
    await h.withdraw(cancelled);
    const pending = (await h.privacy("tea at the station")).id;
    const w = (await h.whole("diary")).id;
    expect(await h.listOf(w)).toEqual([cancelled, pending]);
    return { cancelled, pending, w };
  };

  it(
    "with its content: the target's entry has the live one's list, and the tombstone there lists each in its state",
    async () => {
      const { cancelled, pending, w } = await history();
      const full = await h.imported(await h.exported(true));
      const entry = (await h.register(TARGET))[w];
      expect(entry).toEqual((await h.register())[w]);
      expect(entry?.deletions?.map((d) => d.deletion)).toEqual([cancelled, pending]);
      expect(await h.registered(TARGET)).toEqual({
        [cancelled]: "cancelled",
        [pending]: "pending",
        [w]: "pending",
      });
      await h.due(AFTER_DUE, full, TARGET);
      expect(await h.logged(full)).toEqual({
        [cancelled]: "cancelled",
        [pending]: "executed",
        [w]: "executed",
      });
      await h.consistent(full, TARGET);
    },
    T,
  );

  it(
    "as placeholders: the import's tombstone lists the withdrawn one cancelled, the pending one executed",
    async () => {
      const { cancelled, pending, w } = await history();
      const bare = await h.imported(await h.exported(false));
      const states = { [cancelled]: "cancelled", [pending]: "executed" };
      expect(await h.tombstoneOf(w, bare)).toEqual(states);
      expect(await h.logged(bare)).toEqual({ ...states, [w]: "executed" });
      expect(await h.registered(TARGET)).toEqual({ ...states, [w]: "executed" });
      await h.consistent(bare, TARGET);
    },
    T,
  );
});

// A withdrawn whole-slot deletion the restored log knows only from the later one's tombstone
// (04-contract «slots.list_deletions», «slots.deletion_status», «slots.cancel_deletion»): the log
// has neither its confirmation nor its withdrawal.
describe("a withdrawn whole-slot deletion only a tombstone lists: listed, queried, cancelled again", () => {
  const list = (p: Any = {}) => listSlotDeletions(h.store, h.ctx(), p) as Promise<Any>;
  const status = (id: string) => slotDeletionStatus(h.store, h.ctx(), { deletion: id });
  const cancelAgain = (id: string) =>
    h.withdrawWhole(id).then(
      () => "cancelled",
      (e: Any) => ({ code: e.code, ...e.detail }),
    );
  const dueOf = async (id: string) => (await h.register())[id]?.dueAt;
  /** The type of the restored log's event at the `seq` deletion `id` was confirmed at. */
  const eventAt = async (id: string) =>
    (
      await h.rows<{ type: string }>(
        "SELECT e.type FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1",
        [id],
      )
    )[0]?.type;

  it(
    "without the instants the log does not have, last in the list, each once across the pages; its cancellation item_closed (cancelled)",
    async () => {
      const slot = await h.slotId("diary");
      const b = await h.backup();
      const w1 = (await h.whole("diary")).id;
      await h.withdrawWhole(w1);
      const w2 = (await h.whole("diary")).id;
      await h.withdrawWhole(w2);
      const w3 = (await h.whole("diary", { immediate: true })).id;
      const due = { [w1]: await dueOf(w1), [w2]: await dueOf(w2) };
      await h.restore(b);
      expect(await h.tombstoneOf(w3)).toEqual({ [w1]: "cancelled", [w2]: "cancelled" });
      for (const id of [w1, w2]) expect(await eventAt(id)).toBeUndefined();
      const home = (await h.whole("home")).id;

      const all = await list();
      const bare = (id: string) => ({
        deletion: id,
        slot_id: slot,
        state: "cancelled",
        expires_at: due[id],
      });
      expect(all.total).toBe(4);
      expect(all.deletions.map((d: Any) => d.deletion)).toEqual([home, w3, ...[w1, w2].sort()]);
      expect(all.deletions.slice(2)).toEqual([w1, w2].sort().map(bare));
      for (const d of all.deletions.slice(0, 2)) expect(d.confirmed_at).toBeDefined();
      for (const id of [w1, w2]) {
        expect(await status(id)).toEqual({ kind: "slot", ...bare(id), states: [] });
        expect(await cancelAgain(id)).toEqual({ code: "item_closed", reason: "cancelled" });
      }
      expect((await list({ state: "cancelled" })).deletions).toEqual(all.deletions.slice(2));

      for (const limit of [1, 2, 3]) {
        const seen: Any[] = [];
        let position: unknown;
        do {
          const p = await list({ limit, ...(position !== undefined ? { position } : {}) });
          seen.push(...p.deletions);
          position = p.next_position;
        } while (position !== undefined && seen.length < 20);
        expect(seen).toEqual(all.deletions);
      }
      await h.consistent();
    },
    T,
  );

  it(
    "another whole-slot deletion's confirmation at its number is not taken for its own",
    async () => {
      const b = await h.backup();
      const w1 = (await h.whole("diary")).id;
      await h.withdrawWhole(w1);
      const w2 = (await h.whole("diary", { immediate: true })).id;
      await h.restore(b);
      // The restore numbers past the lost log's end, so no event takes the number: made to, here.
      const seq = (
        await h.rows<{ confirmed_seq: unknown }>(
          "SELECT confirmed_seq FROM deletions WHERE id = $1",
          [w2],
        )
      )[0]?.confirmed_seq;
      await h.store.write((tx) =>
        tx.query("UPDATE deletions SET confirmed_seq = $1 WHERE id = $2", [seq, w1] as never),
      );
      expect(await eventAt(w1)).toBe("deletion.confirmed");
      expect(await status(w1)).not.toHaveProperty("confirmed_at");
      expect(await cancelAgain(w1)).toMatchObject({ code: "item_closed", reason: "cancelled" });
      expect((await list()).deletions.map((d: Any) => d.deletion)).toEqual([w2, w1]);
    },
    T,
  );
});
