// What every anchor store implementation must do (docs/zh-CN/spec/02-architecture.md §8 «Anchor storage»;
// the port in ./anchor.ts), as a reusable suite: call `anchorStoreConformance` from a test file
// with a factory for the implementation under test. The file implementation runs it here; the
// control plane implementation of the service is meant to run it too.

import { describe, expect, it } from "vitest";
import type { AnchorStore, AnchorStoreErrorCode, DeletionEntry, PrincipalEntry } from "./anchor.ts";

export interface AnchorStoreSubject {
  /** A store with nothing in it. */
  readonly store: AnchorStore;
  /** Another instance over the same storage, when the implementation persists: checks durability. */
  readonly reopen?: () => AnchorStore | Promise<AnchorStore>;
}

const TENANT = `tn_${"1".repeat(26)}`;
const SOURCE_ID = `s_${"1".repeat(16)}`;
const OTHER = `tn_${"2".repeat(26)}`;

/** A deletion entry; `n` makes the ID and seqs distinct. */
export function deletionEntry(n: number, patch: Partial<DeletionEntry> = {}): DeletionEntry {
  return {
    deletion: `pi_${String(n).padStart(16, "0")}`,
    kind: "privacy",
    state: "pending",
    dueAt: "2026-11-11T04:00:00.000Z",
    confirmedSeq: 100 + n,
    sources: [10 + n],
    positions: [{ seq: 20 + n, path: "text" }],
    ...patch,
  };
}

/**
 * A whole slot's entry (03-deletion «An entry for a whole-slot deletion»): no sources or positions,
 * its slot and its list of the slot's other deletions.
 */
export function slotDeletionEntry(n: number, patch: Partial<DeletionEntry> = {}): DeletionEntry {
  return {
    ...deletionEntry(n),
    kind: "slot",
    sources: [],
    positions: [],
    slotId: `sl_${String(n).padStart(16, "0")}`,
    deletions: [
      { deletion: `pi_${String(n + 1000).padStart(16, "0")}`, kind: "privacy" },
      { deletion: `pi_${String(n + 2000).padStart(16, "0")}`, kind: "slot" },
    ],
    ...patch,
  };
}

/** A connection state entry; `n` makes the ID distinct. Revoked, two slots. */
export function principalEntry(n: number, patch: Partial<PrincipalEntry> = {}): PrincipalEntry {
  return {
    principal: `ci_${String(n).padStart(26, "0")}`,
    state: "revoked",
    scopes: ["saveslot.read", "saveslot.write"],
    slots: [`sl_${"A".repeat(26)}`, `sl_${"B".repeat(26)}`],
    ...patch,
  };
}

/** Expects the promise to reject with an AnchorStoreError of `code`. */
async function refuses(p: Promise<unknown>, code: AnchorStoreErrorCode): Promise<void> {
  await expect(p).rejects.toMatchObject({ name: "AnchorStoreError", code });
}

export function anchorStoreConformance(
  name: string,
  make: () => AnchorStoreSubject | Promise<AnchorStoreSubject>,
): void {
  describe(`anchor store conformance: ${name}`, () => {
    it("reads the empty anchor for a tenant never written", async () => {
      const { store } = await make();
      expect(await store.read(TENANT)).toEqual({
        deletions: [],
        principals: [],
        highWater: 0,
        restoreCount: 0,
      });
    });

    describe("putPrincipals", () => {
      it("adds entries in order and replaces the one of a connection as a whole", async () => {
        const { store } = await make();
        await store.putPrincipals(TENANT, [principalEntry(1)]);
        await store.putPrincipals(TENANT, [principalEntry(2, { state: "active", slots: [] })]);
        const replaced = principalEntry(1, { state: "active" });
        const { slots: _, ...all } = replaced;
        await store.putPrincipals(TENANT, [all]);
        expect((await store.read(TENANT)).principals).toEqual([
          all,
          principalEntry(2, { state: "active", slots: [] }),
        ]);
        expect((await store.read(OTHER)).principals).toEqual([]);
      });

      it("writes several at once, all of them or none", async () => {
        const { store } = await make();
        const first = principalEntry(1);
        await store.putPrincipals(TENANT, [first]);
        const again = principalEntry(1, { state: "active" });
        const bad = { ...principalEntry(3), state: "paused" } as unknown as PrincipalEntry;
        await refuses(store.putPrincipals(TENANT, [again, bad]), "invalid_entry");
        await refuses(store.putPrincipals(TENANT, [again, first]), "invalid_entry");
        expect((await store.read(TENANT)).principals).toEqual([first]);
        await store.putPrincipals(TENANT, []);
        expect((await store.read(TENANT)).principals).toEqual([first]);
        await store.putPrincipals(TENANT, [principalEntry(2), again, principalEntry(3)]);
        expect((await store.read(TENANT)).principals).toEqual([
          again,
          principalEntry(2),
          principalEntry(3),
        ]);
      });

      it("keeps every state of the port, apart from the deletion entries", async () => {
        const { store } = await make();
        await store.putDeletion(TENANT, deletionEntry(1));
        const states = ["active", "revoked", "disabled"] as const;
        for (const [i, state] of states.entries())
          await store.putPrincipals(TENANT, [principalEntry(i, { state })]);
        const a = await store.read(TENANT);
        expect(a.principals.map((e) => e.state)).toEqual(states);
        expect(a.deletions).toEqual([deletionEntry(1)]);
      });

      it.each<[string, Partial<Record<keyof PrincipalEntry, unknown>> | "extra"]>([
        ["an empty ID", { principal: "" }],
        ["an unknown state", { state: "paused" }],
        ["scopes not a list", { scopes: "saveslot.read" }],
        ["a scope listed twice", { scopes: ["saveslot.read", "saveslot.read"] }],
        ["slots not ascending", { slots: [`sl_${"B".repeat(26)}`, `sl_${"A".repeat(26)}`] }],
        ["an empty slot ID", { slots: [""] }],
        ["an extra key", "extra"],
      ])("refuses an entry with %s and stores nothing", async (_, patch) => {
        const { store } = await make();
        const bad =
          patch === "extra"
            ? { ...principalEntry(1), name: "phone" }
            : { ...principalEntry(1), ...patch };
        await refuses(store.putPrincipals(TENANT, [bad as PrincipalEntry]), "invalid_entry");
        expect((await store.read(TENANT)).principals).toEqual([]);
      });
    });

    describe("putDeletion and removeDeletion", () => {
      it("adds entries in order and replaces an entry with the same ID as a whole", async () => {
        const { store } = await make();
        await store.putDeletion(TENANT, deletionEntry(1, { state: "intent" }));
        await store.putDeletion(TENANT, deletionEntry(2));
        const replaced = deletionEntry(1, { state: "executed", sources: [], positions: [] });
        await store.putDeletion(TENANT, replaced);
        expect((await store.read(TENANT)).deletions).toEqual([replaced, deletionEntry(2)]);
      });

      it("keeps every state and kind of the port", async () => {
        const { store } = await make();
        const states = ["intent", "pending", "cancelled", "executed"] as const;
        for (const [i, state] of states.entries())
          await store.putDeletion(TENANT, deletionEntry(i, { state }));
        expect((await store.read(TENANT)).deletions.map((e) => e.state)).toEqual(states);
      });

      it('keeps an entry\'s "absent at restore" mark, across a reopen, and drops it when replaced without', async () => {
        const subject = await make();
        let { store } = subject;
        const marked = deletionEntry(1, { state: "executed", absentAtRestore: 3 });
        await store.putDeletion(TENANT, marked);
        await store.putDeletion(
          TENANT,
          deletionEntry(2, { state: "cancelled", absentAtRestore: 1 }),
        );
        const whole = slotDeletionEntry(3, { state: "executed", absentAtRestore: 3 });
        await store.putDeletion(TENANT, whole);
        expect((await store.read(TENANT)).deletions).toEqual([
          marked,
          deletionEntry(2, { state: "cancelled", absentAtRestore: 1 }),
          whole,
        ]);
        // A reopen closes the store it replaces: the writes below go to the reopened one.
        if (subject.reopen !== undefined) {
          store = await subject.reopen();
          expect((await store.read(TENANT)).deletions[0]).toEqual(marked);
          expect((await store.read(TENANT)).deletions[2]).toEqual(whole);
        }
        await store.putDeletion(TENANT, deletionEntry(1, { state: "executed" }));
        const [first] = (await store.read(TENANT)).deletions;
        expect(first).toEqual(deletionEntry(1, { state: "executed" }));
        expect(first).not.toHaveProperty("absentAtRestore");
      });

      it("keeps the IDs of an entry's sources, of all or some, across a reopen, and drops them when replaced without", async () => {
        const subject = await make();
        let { store } = subject;
        const some = deletionEntry(1, { sources: [7, 8], sourceIds: [{ seq: 8, id: SOURCE_ID }] });
        await store.putDeletion(TENANT, some);
        expect((await store.read(TENANT)).deletions).toEqual([some]);
        if (subject.reopen !== undefined) {
          store = await subject.reopen();
          expect((await store.read(TENANT)).deletions).toEqual([some]);
        }
        await store.putDeletion(TENANT, deletionEntry(1));
        expect((await store.read(TENANT)).deletions[0]).not.toHaveProperty("sourceIds");
      });

      it("keeps the events of an entry's positions, two of one seq too, across a reopen, and drops them when replaced without", async () => {
        const subject = await make();
        let { store } = subject;
        const some = deletionEntry(1, {
          places: [
            { seq: 21, hash: "a".repeat(64), paths: ["fields/a", "text"] },
            { seq: 21, hash: "b".repeat(64), paths: ["text"] },
          ],
        });
        await store.putDeletion(TENANT, some);
        expect((await store.read(TENANT)).deletions).toEqual([some]);
        if (subject.reopen !== undefined) {
          store = await subject.reopen();
          expect((await store.read(TENANT)).deletions).toEqual([some]);
        }
        await store.putDeletion(TENANT, deletionEntry(1));
        expect((await store.read(TENANT)).deletions[0]).not.toHaveProperty("places");
      });

      it("keeps the restore that confirmed an intent entry again, across a reopen, and drops it when replaced without", async () => {
        const subject = await make();
        let { store } = subject;
        const marked = deletionEntry(1, { state: "intent", confirmedAtRestore: 2 });
        await store.putDeletion(TENANT, marked);
        expect((await store.read(TENANT)).deletions).toEqual([marked]);
        if (subject.reopen !== undefined) {
          store = await subject.reopen();
          expect((await store.read(TENANT)).deletions).toEqual([marked]);
        }
        await store.putDeletion(TENANT, deletionEntry(1, { state: "pending" }));
        const [first] = (await store.read(TENANT)).deletions;
        expect(first).toEqual(deletionEntry(1, { state: "pending" }));
        expect(first).not.toHaveProperty("confirmedAtRestore");
      });

      it("keeps until when a held deletion waits, across a reopen and another entry's write, and drops it when replaced without", async () => {
        const subject = await make();
        let { store } = subject;
        const held = deletionEntry(1, { heldUntil: "2026-11-18T04:00:00.000Z" });
        await store.putDeletion(TENANT, held);
        await store.putDeletion(TENANT, deletionEntry(2));
        expect((await store.read(TENANT)).deletions).toEqual([held, deletionEntry(2)]);
        if (subject.reopen !== undefined) {
          store = await subject.reopen();
          expect((await store.read(TENANT)).deletions).toEqual([held, deletionEntry(2)]);
        }
        await store.putDeletion(TENANT, deletionEntry(1));
        expect((await store.read(TENANT)).deletions[0]).not.toHaveProperty("heldUntil");
      });

      it.each<[string, DeletionEntry]>([
        ["not an instant", deletionEntry(1, { heldUntil: "tomorrow" })],
        [
          "on an entry not pending",
          deletionEntry(1, { state: "executed", heldUntil: "2026-11-18T04:00:00.000Z" }),
        ],
        [
          "on a whole slot's entry",
          slotDeletionEntry(1, { heldUntil: "2026-11-18T04:00:00.000Z" }),
        ],
      ])("refuses a heldUntil %s and stores nothing", async (_, bad) => {
        const { store } = await make();
        await refuses(store.putDeletion(TENANT, bad), "invalid_entry");
        expect((await store.read(TENANT)).deletions).toEqual([]);
      });

      describe("a whole slot's entry (03-deletion «An entry for a whole-slot deletion»)", () => {
        it("refuses a privacy deletion's entry carrying a whole slot's keys", async () => {
          const { store } = await make();
          await refuses(
            store.putDeletion(TENANT, { ...deletionEntry(1), deletions: [] }),
            "invalid_entry",
          );
          expect((await store.read(TENANT)).deletions).toEqual([]);
        });

        describe("accepted", () => {
          it("keeps a whole slot's entry, its slot and its list in their order, across a reopen", async () => {
            const subject = await make();
            let { store } = subject;
            const entry = slotDeletionEntry(1, { state: "intent" });
            await store.putDeletion(TENANT, entry);
            await store.putDeletion(TENANT, slotDeletionEntry(2, { deletions: [] }));
            const both = [entry, slotDeletionEntry(2, { deletions: [] })];
            expect((await store.read(TENANT)).deletions).toEqual(both);
            if (subject.reopen !== undefined) {
              store = await subject.reopen();
              expect((await store.read(TENANT)).deletions).toEqual(both);
            }
            await store.putDeletion(TENANT, { ...entry, state: "pending" });
            expect((await store.read(TENANT)).deletions[0]).toEqual({ ...entry, state: "pending" });
          });

          it.each<[string, Record<string, unknown>]>([
            ["no slot", { slotId: undefined }],
            ["no list", { deletions: undefined }],
            ["an empty slot ID", { slotId: "" }],
            ["a slot ID not of a slot", { slotId: "diary" }],
            [
              "a listed deletion ID not of an item",
              { deletions: [{ deletion: "d2", kind: "privacy" }] },
            ],
            ["sources", { sources: [11] }],
            ["positions", { positions: [{ seq: 21, path: "text" }] }],
            ["a list that is not one", { deletions: `pi_${"2".repeat(16)}` }],
            [
              "a listed deletion of an unknown kind",
              { deletions: [{ deletion: `pi_${"2".repeat(16)}`, kind: "x" }] },
            ],
            [
              "a listed deletion with an extra key",
              {
                deletions: [
                  { deletion: `pi_${"2".repeat(16)}`, kind: "privacy", state: "pending" },
                ],
              },
            ],
            [
              "a deletion listed twice",
              {
                deletions: [
                  { deletion: `pi_${"2".repeat(16)}`, kind: "privacy" },
                  { deletion: `pi_${"2".repeat(16)}`, kind: "privacy" },
                ],
              },
            ],
            ["events of positions", { places: [] }],
            [
              "its own deletion listed",
              { deletions: [{ deletion: deletionEntry(1).deletion, kind: "slot" }] },
            ],
          ])("refuses a whole slot's entry with %s and stores nothing", async (_, patch) => {
            const { store } = await make();
            const bad = Object.fromEntries(
              Object.entries({ ...slotDeletionEntry(1), ...patch }).filter(
                ([, v]) => v !== undefined,
              ),
            );
            await refuses(
              store.putDeletion(TENANT, bad as unknown as DeletionEntry),
              "invalid_entry",
            );
            expect((await store.read(TENANT)).deletions).toEqual([]);
          });
        });
      });

      it("removes an entry, and does nothing for an ID not there", async () => {
        const { store } = await make();
        await store.putDeletion(TENANT, deletionEntry(1));
        await store.putDeletion(TENANT, deletionEntry(2));
        await store.removeDeletion(TENANT, deletionEntry(1).deletion);
        await store.removeDeletion(TENANT, deletionEntry(9).deletion);
        expect((await store.read(TENANT)).deletions).toEqual([deletionEntry(2)]);
      });

      it.each<[string, Partial<Record<keyof DeletionEntry, unknown>> | "extra"]>([
        ["an empty ID", { deletion: "" }],
        ["an ID with U+0000", { deletion: "pi_\u0000" }],
        ["an unknown kind", { kind: "evidence" }],
        ["an unknown state", { state: "done" }],
        ["a due time not an instant", { dueAt: "2026-11-11" }],
        ["a confirmation seq of 0", { confirmedSeq: 0 }],
        ["a fractional seq", { confirmedSeq: 1.5 }],
        ["a source seq of 0", { sources: [0] }],
        ["a position without a path", { positions: [{ seq: 1, path: "" }] }],
        ["a position with an extra key", { positions: [{ seq: 1, path: "a", body: "x" }] }],
        ["a mark with a restore count of 0", { absentAtRestore: 0 }],
        ["a mark with a fractional restore count", { absentAtRestore: 1.5 }],
        ["a mark that is not a number", { absentAtRestore: "2" }],
        ["a confirming restore of count 0", { confirmedAtRestore: 0 }],
        ["a confirming restore that is not a number", { confirmedAtRestore: "1" }],
        ["source IDs that are not a list", { sourceIds: "s" }],
        ["a source ID of a seq it does not list", { sourceIds: [{ seq: 999_999, id: SOURCE_ID }] }],
        ["a source's ID that is none", { sources: [7], sourceIds: [{ seq: 7, id: "x" }] }],
        [
          "a source ID with an extra key",
          { sources: [7], sourceIds: [{ seq: 7, id: SOURCE_ID, text: "x" }] },
        ],
        [
          "source IDs not ascending",
          {
            sources: [7, 8],
            sourceIds: [
              { seq: 8, id: SOURCE_ID },
              { seq: 7, id: SOURCE_ID.replace(/1$/, "2") },
            ],
          },
        ],
        [
          "a source ID listed twice",
          {
            sources: [7, 8],
            sourceIds: [
              { seq: 7, id: SOURCE_ID },
              { seq: 8, id: SOURCE_ID },
            ],
          },
        ],
        ["events of positions that are not a list", { places: "x" }],
        [
          "an event whose hash is none",
          { places: [{ seq: 1, hash: "A".repeat(64), paths: ["a"] }] },
        ],
        ["an event of seq 0", { places: [{ seq: 0, hash: "a".repeat(64), paths: ["a"] }] }],
        ["an event without paths", { places: [{ seq: 1, hash: "a".repeat(64), paths: [] }] }],
        [
          "an event with an extra key",
          { places: [{ seq: 1, hash: "a".repeat(64), paths: ["a"], text: "x" }] },
        ],
        [
          "an event's paths not ascending",
          { places: [{ seq: 1, hash: "a".repeat(64), paths: ["b", "a"] }] },
        ],
        [
          "an event listed twice",
          {
            places: [
              { seq: 1, hash: "a".repeat(64), paths: ["a"] },
              { seq: 1, hash: "a".repeat(64), paths: ["b"] },
            ],
          },
        ],
        [
          "events not ascending",
          {
            places: [
              { seq: 2, hash: "a".repeat(64), paths: ["a"] },
              { seq: 1, hash: "a".repeat(64), paths: ["a"] },
            ],
          },
        ],
        ["an extra key", "extra"],
        ["a slot on a privacy deletion's entry", { slotId: `sl_${"1".repeat(16)}` }],
        ["a list on a privacy deletion's entry", { deletions: [] }],
      ])("refuses an entry with %s and stores nothing", async (_, patch) => {
        const { store } = await make();
        const bad =
          patch === "extra"
            ? { ...deletionEntry(1), note: "x" }
            : { ...deletionEntry(1), ...patch };
        await refuses(store.putDeletion(TENANT, bad as DeletionEntry), "invalid_entry");
        expect((await store.read(TENANT)).deletions).toEqual([]);
      });

      it("refuses a tenant ID with U+0000 and stores nothing", async () => {
        const { store } = await make();
        await refuses(store.putDeletion("tn_\u0000", deletionEntry(1)), "invalid_entry");
        await refuses(store.advanceHighWater("tn_\u0000", 5), "invalid_entry");
        await refuses(store.read("tn_\u0000"), "invalid_entry");
      });

      it.each(["constructor", "__proto__", "toString"])(
        "takes %s as a tenant like any other",
        async (tenant) => {
          const { store } = await make();
          expect(await store.read(tenant)).toEqual({
            deletions: [],
            principals: [],
            highWater: 0,
            restoreCount: 0,
          });
          await store.advanceHighWater(tenant, 5);
          await store.putDeletion(tenant, deletionEntry(1));
          expect(await store.read(tenant)).toEqual({
            deletions: [deletionEntry(1)],
            principals: [],
            highWater: 5,
            restoreCount: 0,
          });
          expect(await store.read(TENANT)).toEqual({
            deletions: [],
            principals: [],
            highWater: 0,
            restoreCount: 0,
          });
        },
      );

      it("refuses a tenant ID that is not one", async () => {
        const { store } = await make();
        for (const t of ["", "\ud800"]) {
          await refuses(store.read(t), "invalid_entry");
          await refuses(store.advanceHighWater(t, 1), "invalid_entry");
          await refuses(store.beginImport(t, "im_1"), "invalid_entry");
        }
      });

      it("keeps tenants apart", async () => {
        const { store } = await make();
        await store.putDeletion(TENANT, deletionEntry(1));
        await store.advanceHighWater(OTHER, 5);
        expect(await store.read(TENANT)).toEqual({
          deletions: [deletionEntry(1)],
          principals: [],
          highWater: 0,
          restoreCount: 0,
        });
        expect(await store.read(OTHER)).toEqual({
          deletions: [],
          principals: [],
          highWater: 5,
          restoreCount: 0,
        });
      });

      it("returns copies: changing what was read or given changes nothing stored", async () => {
        const { store } = await make();
        const given = deletionEntry(1);
        await store.putDeletion(TENANT, given);
        (given.sources as number[]).push(99);
        const read = await store.read(TENANT);
        (read.deletions as DeletionEntry[]).pop();
        expect((await store.read(TENANT)).deletions).toEqual([deletionEntry(1)]);
      });

      it("applies concurrent writes one after another, losing none", async () => {
        const { store } = await make();
        await Promise.all(
          Array.from({ length: 20 }, (_, i) => store.putDeletion(TENANT, deletionEntry(i))),
        );
        const ids = (await store.read(TENANT)).deletions.map((e) => e.deletion).sort();
        expect(ids).toEqual(Array.from({ length: 20 }, (_, i) => deletionEntry(i).deletion).sort());
      });
    });

    describe("advanceHighWater", () => {
      it("only increases", async () => {
        const { store } = await make();
        await store.advanceHighWater(TENANT, 10);
        await store.advanceHighWater(TENANT, 7);
        await store.advanceHighWater(TENANT, 10);
        expect((await store.read(TENANT)).highWater).toBe(10);
        await store.advanceHighWater(TENANT, 11);
        expect((await store.read(TENANT)).highWater).toBe(11);
      });

      it("refuses a value that is not a seq", async () => {
        const { store } = await make();
        await refuses(store.advanceHighWater(TENANT, -1), "invalid_entry");
        await refuses(store.advanceHighWater(TENANT, 1.5), "invalid_entry");
        expect((await store.read(TENANT)).highWater).toBe(0);
      });
    });

    describe("restore", () => {
      it("begins: sets the marker and adds one to the count", async () => {
        const { store } = await make();
        const a = await store.beginRestore(TENANT, "rs_1");
        expect(a).toEqual({
          deletions: [],
          principals: [],
          highWater: 0,
          restoreCount: 1,
          restoreInProgress: "rs_1",
        });
        expect(await store.read(TENANT)).toEqual(a);
      });

      it("begins again while in progress: returns the anchor unchanged, whatever the ID", async () => {
        const { store } = await make();
        await store.beginRestore(TENANT, "rs_1");
        const again = await store.beginRestore(TENANT, "rs_2");
        expect(again).toEqual({
          deletions: [],
          principals: [],
          highWater: 0,
          restoreCount: 1,
          restoreInProgress: "rs_1",
        });
        expect(await store.read(TENANT)).toEqual(again);
      });

      it("ends: clears the marker and never lowers the high water mark", async () => {
        const { store } = await make();
        await store.advanceHighWater(TENANT, 50);
        await store.beginRestore(TENANT, "rs_1");
        await store.endRestore(TENANT, "rs_1", 40);
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 50,
          restoreCount: 1,
        });
        await store.beginRestore(TENANT, "rs_2");
        await store.endRestore(TENANT, "rs_2", 60);
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 60,
          restoreCount: 2,
        });
      });

      it("refuses to end a restore not in progress", async () => {
        const { store } = await make();
        await refuses(store.endRestore(TENANT, "rs_1", 1), "not_in_progress");
        await store.beginRestore(TENANT, "rs_1");
        await refuses(store.endRestore(TENANT, "rs_2", 1), "not_in_progress");
        expect((await store.read(TENANT)).restoreInProgress).toBe("rs_1");
      });
    });

    describe("import", () => {
      it("begins on an empty anchor", async () => {
        const { store } = await make();
        await store.beginImport(TENANT, "im_1");
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 0,
          restoreCount: 0,
          importInProgress: "im_1",
        });
      });

      it("begins with a high water mark: it is not part of the emptiness test", async () => {
        const { store } = await make();
        await store.advanceHighWater(TENANT, 1);
        await store.beginImport(TENANT, "im_1");
        expect((await store.read(TENANT)).importInProgress).toBe("im_1");
      });

      it.each<[string, (s: AnchorStore) => Promise<unknown>]>([
        ["a deletion entry", (s) => s.putDeletion(TENANT, deletionEntry(1))],
        ["a connection state", (s) => s.putPrincipals(TENANT, [principalEntry(1)])],
        [
          "a restore count",
          async (s) => {
            await s.beginRestore(TENANT, "rs_1");
            await s.endRestore(TENANT, "rs_1", 0);
          },
        ],
        ["a restore in progress", (s) => s.beginRestore(TENANT, "rs_1")],
        ["another import in progress", (s) => s.beginImport(TENANT, "im_0")],
        ["this import in progress", (s) => s.beginImport(TENANT, "im_1")],
      ])("refuses to begin on an anchor with %s, changing nothing", async (_, setUp) => {
        const { store } = await make();
        await setUp(store);
        const before = await store.read(TENANT);
        await refuses(store.beginImport(TENANT, "im_1"), "import_refused");
        expect(await store.read(TENANT)).toEqual(before);
      });

      it("ends: writes the entries, the high water mark and the count, clears the marker", async () => {
        const { store } = await make();
        await store.advanceHighWater(TENANT, 3);
        await store.beginImport(TENANT, "im_1");
        await store.endImport(TENANT, "im_1", {
          deletions: [deletionEntry(1), deletionEntry(2, { state: "intent" })],
          highWater: 80,
          restoreCount: 4,
        });
        expect(await store.read(TENANT)).toEqual({
          deletions: [deletionEntry(1), deletionEntry(2, { state: "intent" })],
          principals: [],
          highWater: 80,
          restoreCount: 4,
        });
      });

      it("ends without lowering the high water mark", async () => {
        const { store } = await make();
        await store.advanceHighWater(TENANT, 90);
        await store.beginImport(TENANT, "im_1");
        await store.endImport(TENANT, "im_1", { deletions: [], highWater: 80, restoreCount: 1 });
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 90,
          restoreCount: 1,
        });
      });

      it("refuses to end an import not in progress", async () => {
        const { store } = await make();
        const r = { deletions: [], highWater: 1, restoreCount: 1 };
        await refuses(store.endImport(TENANT, "im_1", r), "not_in_progress");
        await store.beginImport(TENANT, "im_1");
        await refuses(store.endImport(TENANT, "im_2", r), "not_in_progress");
        expect(await store.read(TENANT)).toMatchObject({
          importInProgress: "im_1",
          restoreCount: 0,
        });
      });

      it("refuses to end with invalid entries, keeping the marker", async () => {
        const { store } = await make();
        await store.beginImport(TENANT, "im_1");
        const bad = [
          [deletionEntry(1), deletionEntry(1)],
          [deletionEntry(1, { state: "gone" as never })],
        ];
        for (const deletions of bad) {
          await refuses(
            store.endImport(TENANT, "im_1", { deletions, highWater: 1, restoreCount: 1 }),
            "invalid_entry",
          );
        }
        await refuses(
          store.endImport(TENANT, "im_1", { deletions: [], highWater: -1, restoreCount: 1 }),
          "invalid_entry",
        );
        await refuses(
          store.endImport(TENANT, "im_1", { deletions: [], highWater: 1, restoreCount: 0.5 }),
          "invalid_entry",
        );
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 0,
          restoreCount: 0,
          importInProgress: "im_1",
        });
      });

      it("aborts: clears only the marker; nothing when none; refuses another import's", async () => {
        const { store } = await make();
        await store.abortImport(TENANT, "im_1");
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 0,
          restoreCount: 0,
        });
        await store.advanceHighWater(TENANT, 2);
        await store.beginImport(TENANT, "im_1");
        await refuses(store.abortImport(TENANT, "im_2"), "not_in_progress");
        await store.abortImport(TENANT, "im_1");
        await store.abortImport(TENANT, "im_1");
        expect(await store.read(TENANT)).toEqual({
          deletions: [],
          principals: [],
          highWater: 2,
          restoreCount: 0,
        });
      });
    });

    it("keeps everything for another instance over the same storage", async () => {
      const { store, reopen } = await make();
      if (reopen === undefined) return;
      await store.putDeletion(TENANT, deletionEntry(1));
      await store.putPrincipals(TENANT, [principalEntry(1)]);
      await store.advanceHighWater(TENANT, 7);
      await store.beginRestore(TENANT, "rs_1");
      await store.beginImport(OTHER, "im_1");
      const again = await reopen();
      expect(await again.read(TENANT)).toEqual({
        deletions: [deletionEntry(1)],
        principals: [principalEntry(1)],
        highWater: 7,
        restoreCount: 1,
        restoreInProgress: "rs_1",
      });
      expect(await again.read(OTHER)).toMatchObject({ importInProgress: "im_1" });
    });
  });
}
