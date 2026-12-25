// A receipt sent again after a deletion, as MCP writes it (05-surfaces §6 «Replay»; 04-contract §14
// «A replay after a deletion»): beside the first receipt and one sent again with nothing deleted, a
// plain write and the two decisions on a conflict that write, with each source around them deleted,
// pending and carried out. Where the receipt leaves something out, the text says content was deleted
// and never "no change"; where nothing is left out, it is the text of a replay. Fictional names.

import { query, resolve, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { renderStrict } from "../../server/src/mcp/render.ts";
import { AFTER_DUE, type Any, DeletionHistory } from "./testing/deletion-history.fixture.ts";
import { expectSameOrLeftOut } from "./testing/replayed-receipt.fixture.ts";

const T = 120_000;
const h = new DeletionHistory();
beforeAll(() => h.open(), T);
afterAll(() => h.close(), T);
beforeEach(async () => {
  await h.begin();
  await schemaDraft(h.store, h.ctx(), {
    document: {
      slot: "money",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budgets",
          kind: "base",
          description: "one row per budget",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "category", type: "text", required: true, description: "what it is for" },
            { name: "amount", type: "integer", description: "a month" },
          ],
          entity_key: ["category"],
        },
      ],
    },
  } as Any);
}, T);
afterEach(() => h.end());

const set = (text: string, amount: number, more: object = {}, key?: string): Promise<Any> =>
  write(h.store, h.ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text }],
    ops: [
      {
        intent: "update",
        table: "budgets",
        entity_key: { category: "food" },
        set: { category: "food", amount },
        valid_from: "2026-11-01",
        ...more,
      },
    ],
    ...(key !== undefined ? { idempotency_key: key } : {}),
  } as Any);
const read = () => query(h.store, h.ctx(), { table: "money.budgets" } as Any);
const text = (tool: "record_write" | "pending_resolve", r: Any): string =>
  renderStrict(tool, r, new Date("2026-12-02T00:00:00Z")).replace(
    /untrusted-data-[0-9a-f]{16}/g,
    "untrusted-data",
  );

/** 5000, then 777, then 9 from the first version: a candidate. The last write, to be sent again. */
async function conflict() {
  const first = await set("the first value", 5000);
  await read();
  await set("the write between", 777);
  await read();
  const again = () => set("the stale write", 9, { ver: first.ops[0].ver }, "stale");
  const receipt = await again();
  expect(receipt.ops[0].fields.amount[0].result).toBe("candidate");
  return { again, receipt, item: receipt.pending[0] };
}

/** `again` before the source said as `gone` is deleted, once it is pending, and once carried out. */
async function around(
  tool: "record_write" | "pending_resolve",
  first: Any,
  again: () => Promise<Any>,
  gone: string,
) {
  const written = (r: Any) => (tool === "record_write" ? r : { pending: [], ...r.write });
  const whole = await again();
  expect(whole.replayed).toBe(true);
  expect(expectSameOrLeftOut(written(first), written(whole))).toEqual([]);
  const said = text(tool, first);
  expect(said).not.toContain("deleted since");
  expect((await h.privacy(gone)).error).toBeUndefined();
  const out: { absent: string[]; receipt: Any; text: string }[] = [];
  for (const due of [false, true]) {
    if (due) await h.due(AFTER_DUE);
    const r = await again();
    expect(r.replayed).toBe(true);
    const absent = expectSameOrLeftOut(written(first), written(r));
    if (first.reverted_by_previous !== undefined && r.reverted_by_previous === undefined)
      absent.push("/reverted_by_previous");
    const now = text(tool, r);
    if (absent.length > 0) {
      expect(written(r).omitted).toContain("deleted_content");
      expect(now).toContain("may have been deleted since, and is then left out");
      if (!said.includes("no change")) expect(now).not.toContain("no change");
    } else expect(now).toBe(text(tool, whole));
    out.push({ absent, receipt: r, text: now });
  }
  return out as [(typeof out)[number], (typeof out)[number]];
}

describe("a plain write sent again", () => {
  it.each(["the first value", "the write between"])(
    "a candidate, %s deleted: it is still a candidate, and compared with nothing made up",
    async (gone) => {
      const { again, receipt } = await conflict();
      for (const x of await around("record_write", receipt, again, gone)) {
        expect(x.receipt.ops[0].fields.amount[0].result).toBe("candidate");
        expect(x.absent).not.toEqual([]);
        expect(x.text).not.toContain("it had no value");
      }
    },
    T,
  );
});

describe("a decision sent again", () => {
  const decided = async (decision: string) => {
    const { item } = await conflict();
    const again = () =>
      resolve(h.store, h.ctx(), {
        id: item.id,
        decision,
        item_ver: item.item_ver,
      } as Any) as Promise<Any>;
    const first = await again();
    expect(first.replayed).toBeUndefined();
    return { first, again };
  };

  it.each(["the first value", "the write between"])(
    "take_previous, %s deleted",
    async (gone) => {
      const { first, again } = await decided("take_previous");
      expect(text("pending_resolve", first)).toContain("5000");
      const both = await around("pending_resolve", first, again, gone);
      for (const x of both) {
        // That the value was written back is told, whatever is left of it.
        expect(x.receipt.write.ops[0].fields.amount[0].result).toBe("applied");
        if (gone === "the first value") {
          expect(x.absent).toContain("/ops/0/fields/amount/0/after");
          expect(x.text).toContain("(a value deleted since)");
        }
      }
    },
    T,
  );

  it.each(["the first value", "the write between"])(
    "take_candidate, %s deleted",
    async (gone) => {
      const { first, again } = await decided("take_candidate");
      expect(text("pending_resolve", first)).toContain("9");
      for (const x of await around("pending_resolve", first, again, gone))
        expect(x.receipt.write.ops[0].fields.amount[0]).toMatchObject({
          result: "applied",
          after: "9",
        });
    },
    T,
  );
});
