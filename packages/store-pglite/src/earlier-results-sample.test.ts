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
  appendOperation,
  applyEvents,
  eventsOf,
  importIntoStaging,
  query,
  writeExport,
} from "@fluxvita/saveslot-kernel";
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
/** Settles the row again from its contributions, copying the block that last gave each item. */
async function settle(on: Any): Promise<number> {
  const id = on.row ?? on.entity;
  return store().write(async (tx) => {
    const given = await tx.query<{ body: string }>(
      `SELECT DISTINCT c.body, b.event_seq FROM base_sources b
       JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path
       WHERE b.row_id = $1 ORDER BY b.event_seq`,
      [id],
    );
    const blocks = given.rows.map((x) => JSON.parse(x.body)).filter((b) => "value" in b);
    expect(blocks).not.toEqual([]);
    const at = now();
    const o = await appendOperation(tx, {
      actor: USER as never,
      now: at as never,
      events: [
        {
          type: "values.resettled",
          v: 5,
          slot: (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as never,
          blocks: {
            ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
            target: {},
            "rows/0": {
              table: (
                await tx.query<{ table_id: string }>(
                  "SELECT table_id FROM row_origins WHERE row_id = $1",
                  [id],
                )
              ).rows[0]?.table_id,
              [on.row === undefined ? "entity" : "row"]: id,
              fields: [...new Set(blocks.map((b) => b.field))].sort(),
            },
            ...Object.fromEntries(blocks.map((b, k) => [`restated/${k}`, b])),
          },
        } as never,
      ],
    });
    await applyEvents(tx, eventsOf(o));
    return o.op;
  });
}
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

  it("settled again once the earlier deletion is carried out", async () => {
    const { on, from } = await imported(`${kind}-pending`);
    await carryOut(await pendingDeletion());
    const before = await readsGiving(on, "quince");
    await settle(on);
    expect(await readsGiving(on, "quince")).toEqual(before);
    await replaysTheSame();
    // The row's sources cannot be deleted from here on (09-event-format §5.9); nothing is written.
    await expect(remove(from)).rejects.toThrow("a deletion carried out touched");
    await replaysTheSame();
  }, 240_000);
});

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
