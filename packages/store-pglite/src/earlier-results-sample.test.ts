// Logs 0.6.1 wrote with an earlier deletion on the row, pending or cancelled, whose blocks keep the
// value a write-back took from another write (earlier-results-sample-make.test.ts made
// packages/test-backend/fixtures/earlier-results/v0.6.1/): a deletion of that write made from now
// on leaves the value nowhere, and its cancellation puts everything back. So it does with the row
// settled again in between (09-event-format §5.14 `values.resettled`), which waits for the earlier
// deletion to end.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  importIntoStaging,
  pending,
  query,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { valuesLeftBehind } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import {
  type Any,
  cancel,
  cancelSlot,
  carryOut,
  ctx,
  holding,
  KINDS,
  now,
  pendingDeletion,
  readsGiving,
  remove,
  removeSlot,
  replaysTheSame,
  restart,
  store,
  TENANT,
  USER,
  useStores,
} from "./testing/carried-value.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { settleAgain } from "./testing/settle-again.fixture.ts";

const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/earlier-results/v0.6.1");
useStores();

/** The sample imported into the emptied store, ten minutes after it began. */
async function imported(name: string): Promise<{ on: Any; from: number }> {
  await restart(600);
  const lines = gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const { manifest } = await importIntoStaging({ staging: store(), body: bodyOf(lines) });
  await appendImportEvent(store(), {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: now() as never,
  });
  return JSON.parse(readFileSync(join(SAMPLES, "rows.json"), "utf8"))[name];
}
const wordNow = async (on: Any): Promise<unknown> =>
  ((await query(store(), ctx(), { table: "t", ...on } as never)) as Any).rows[0]?.values.word;
const settle = (on: Any, value?: string) =>
  settleAgain(store(), on, { actor: USER, at: now(), value });
const exported = async (): Promise<string> => {
  const out: string[] = [];
  await store().read((tx) =>
    writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
      out.push(l);
    }),
  );
  return out.join("");
};

describe.each(KINDS)("a log of 0.6.1, a table of kind %s", (kind) => {
  it.each(["pending", "cancelled"])(
    "the earlier deletion %s",
    async (state) => {
      const { on, from } = await imported(`${kind}-${state}`);
      const held = (await holding("quince")).map((x) => x.at);
      expect(held.some((at: string) => at.startsWith("deletion.confirmed results/"))).toBe(true);
      const before = await readsGiving(on, "quince");
      const earlier = state === "pending" ? [await pendingDeletion()] : [];
      const first = await remove(from);
      expect(await readsGiving(on, "quince")).toEqual([]);
      await cancel(first);
      expect(await readsGiving(on, "quince")).toEqual(before);
      await replaysTheSame();
      const last = await remove(from);
      // The deletion 0.6.1 confirmed leaves copies of its own word ("medlar"): it listed fewer blocks.
      for (const id of [...earlier, last])
        await carryOut(id, state === "pending" ? "earlier" : undefined);
      expect(await holding("quince")).toEqual([]);
      expect(await readsGiving(on, "quince")).toEqual([]);
      expect(await exported()).not.toContain("quince");
      await replaysTheSame();
    },
    240_000,
  );

  it("settled again once the earlier deletion is withdrawn, then the source deleted", async () => {
    const { on, from } = await imported(`${kind}-pending`);
    const earlier = await pendingDeletion();
    await expect(settle(on)).rejects.toThrow(
      `rows/0: ${on.row ?? on.entity} is touched by a pending deletion (${earlier})`,
    );
    await cancel(earlier);
    const before = await readsGiving(on, "quince");
    await settle(on);
    await replaysTheSame();
    const first = await remove(from);
    expect(await readsGiving(on, "quince")).toEqual([]);
    await cancel(first);
    expect(await readsGiving(on, "quince")).toEqual(before);
    await carryOut(await remove(from));
    expect(await holding("quince")).toEqual([]);
    await replaysTheSame();
  }, 240_000);

  it("not settled again while the whole slot is to be deleted, and again once that is withdrawn", async () => {
    const { on } = await imported(`${kind}-pending`);
    await cancel(await pendingDeletion());
    const before = await readsGiving(on, "quince");
    const whole = await removeSlot();
    await expect(settle(on)).rejects.toThrow(`is to be deleted whole (${whole})`);
    await cancelSlot(whole);
    await settle(on);
    expect(await readsGiving(on, "quince")).toEqual(before);
    await replaysTheSame();
  }, 240_000);

  it("a deleted value the event copies is reported with those left behind", async () => {
    const { on } = await imported(`${kind}-pending`);
    // The deletion of "medlar", which leaves copies of it.
    await carryOut(await pendingDeletion(), "earlier");
    const found = () => store().read((tx) => valuesLeftBehind(tx));
    const { left } = await found();
    const op = await settle(on, "medlar");
    const after = await found();
    expect(after.untold).toEqual([]);
    expect(after.left).toEqual(expect.arrayContaining([...left]));
    const more = after.left.filter((x) => x.seq === op);
    expect(more).toContainEqual({ seq: op, path: "restated/0", copy: "restated" });
    expect(after.left).toHaveLength(left.length + more.length);
  }, 240_000);

  it("settled again once the earlier deletion is carried out", async () => {
    const { on, from } = await imported(`${kind}-pending`);
    await carryOut(await pendingDeletion(), "earlier");
    const before = await readsGiving(on, "quince");
    await settle(on);
    expect(await readsGiving(on, "quince")).toEqual(before);
    await replaysTheSame();
    // The row's sources cannot be deleted from here on (09-event-format §5.9); nothing is written.
    await expect(remove(from)).rejects.toThrow("a deletion carried out touched");
    await replaysTheSame();
  }, 240_000);
});

// What an earlier version wrote in the item is not what this one is compared with: a decision being
// made on the item still holds. Not of kind state: there what the item shows does change.
it.each(["none", "event"])(
  "a log of 0.6.1, an open item on a table of kind %s: keeps its version when a value overwritten long before it is deleted, and when that is cancelled",
  async (kind) => {
    await imported(`${kind}-cancelled`);
    const item = async () => {
      const { rows } = await store().read((tx) =>
        tx.query<{ id: string }>(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict'",
        ),
      );
      expect(rows).toHaveLength(1);
      return (await pending(store(), ctx(), { id: rows[0]?.id as string } as never)) as Any;
    };
    const before = await item();
    // The first word, overwritten before the version the conflict's candidate saw.
    const id = await remove(2);
    expect(before.effective.exists).toBe(true);
    const during = await item();
    expect(during.blocked.deletions).toEqual([id]);
    // All it shows, but for the decisions the pending deletion holds back meanwhile.
    const shows = (x: Any) => {
      const { blocked: _b, decisions: _d, user_session_only: _u, ...rest } = x;
      return rest;
    };
    expect(shows(during)).toEqual(shows(before));
    await cancel(id);
    expect(await item()).toEqual(before);
    await replaysTheSame();
  },
  240_000,
);

// Before 0.6.2 an item was not restated when one it carries was: the last write-back keeps the
// block the deletion of "medlar" gave it, by the first "quince", though the write-back it takes its
// value from is on the later "quince" again. The deletion of the first lists the block, and has to
// give the item again.
describe.each(["none", "event"])(
  "a log of 0.6.1, a chain of write-backs, a table of kind %s",
  (kind) => {
    it.each(["the earlier deletion first", "the new deletion first"])(
      "%s",
      async (order) => {
        const { on, from } = await imported(`chain-${kind}`);
        const earlier = await pendingDeletion();
        const before = await wordNow(on);
        expect(before).toBe("quince");
        const last = await remove(from);
        await replaysTheSame();
        const both = [earlier, last];
        for (const id of order.startsWith("the new") ? both.reverse() : both) {
          await carryOut(id);
          await replaysTheSame();
        }
        expect(await wordNow(on)).toBe(before);
      },
      240_000,
    );
  },
);

// Settled again with the earlier deletion pending, the event would copy that block, and the deletion
// of the first "quince" clear the block and leave the copy: no replay gets past such an event.
it.each(["none", "event"])(
  "a log of 0.6.1, a chain of write-backs settled again, a table of kind %s",
  async (kind) => {
    const { on, from } = await imported(`chain-${kind}`);
    const earlier = await pendingDeletion();
    await expect(settle(on)).rejects.toThrow(
      `rows/0: ${on.row} is touched by a pending deletion (${earlier})`,
    );
    await cancel(earlier);
    expect(await wordNow(on)).toBe("medlar");
    await settle(on);
    await replaysTheSame();
    const last = await remove(from);
    await replaysTheSame();
    await carryOut(last);
    expect(await wordNow(on)).toBe("medlar");
    await replaysTheSame();
  },
  240_000,
);
