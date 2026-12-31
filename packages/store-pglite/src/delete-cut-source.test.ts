// A day a write stated itself, though another write had cut it in two: a deletion must not carry a
// candidate taken past it, over a value written later (03-data-model/03-deletion.md «Carried
// values»). Through writes, a decision and the deletion; and with the deletion confirmed by an
// earlier release, which did carry it there. Fictional data.

import { pending, query } from "@fluxvita/saveslot-kernel";
import { beforeEach, expect, it, vi } from "vitest";

/**
 * While `on`, who states a day is worked out as earlier releases did here: the part of the write cut
 * in two that begins on 02-07 is not looked at.
 */
const earlier = vi.hoisted(() => ({ on: false }));
vi.mock("../../kernel/src/judge/repeated.ts", async (original) => {
  const real = await original<typeof import("../../kernel/src/judge/repeated.ts")>();
  const repeatedWhenWritten: typeof real.repeatedWhenWritten = (records, deleted) =>
    real.repeatedWhenWritten(
      records.map((r) =>
        earlier.on && "items" in r
          ? ({
              ...r,
              items: r.items.filter(
                (x) => x.status !== "candidate" || x.valid[0]?.from !== "2026-02-07",
              ),
            } as typeof r)
          : r,
      ),
      deleted,
    );
  return { ...real, repeatedWhenWritten };
});

import {
  type Any,
  cancel,
  carryOut,
  carryOutUnchecked,
  ctx,
  remove,
  replaysTheSame,
  requests,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

useStores();
beforeEach(() => {
  earlier.on = false;
});

/** The word on days of February. */
const words = async (...days: string[]) => {
  const out: unknown[] = [];
  for (const d of days) {
    const q: Any = await query(store(), ctx(), { table: "t", valid_at: `2026-02-${d}` } as never);
    out.push(q.rows[0]?.values?.word ?? null);
  }
  return out;
};
const DAYS = ["02", "06", "07", "10", "11"];
const KEPT = ["one", "one", "five", "five", "one"];

/**
 * "one" [02-07, 02-13), cut in two by a write undone since; a candidate for "one" up to 02-07,
 * taken; "five" on 02-05 to 02-11. The requests of the undone write and of "four" up to 02-07.
 */
async function history() {
  const r = await row("state");
  const put = (word: string, from: string, to?: string, more: Any = {}, actor?: string) =>
    r.step(
      {
        intent: "update",
        set: { word },
        valid_from: `2026-${from}`,
        ...(to === undefined ? {} : { valid_to: `2026-${to}` }),
        evidence_by_field: { word: [0] },
        acknowledge: ["overwrite"],
        ...more,
      },
      actor,
    );
  await put("one", "01-04");
  const seen = r.ver();
  const two = await put("two", "02-01", "02-11");
  const undone = requests();
  await put("one", "02-07", "02-13", { ver: seen, acknowledge: [] });
  await r.step({ acknowledge: ["overwrite"], revert: { undo: two.seq } });
  const back = r.ver();
  await put("four", "02-01", "02-07");
  const four = requests();
  const late = await put("one", "02-01", undefined, { ver: back, acknowledge: [] });
  await put("five", "02-05", "02-11", {}, r.agent);
  const id = late.pending[0].id;
  const open: Any = await pending(store(), ctx(), { id } as never);
  await r.settle({ pending: [{ id, item_ver: open.item_ver }] }, "take_candidate", {
    candidate: 0,
  });
  expect(await words(...DAYS)).toEqual(KEPT);
  return { undone, four };
}

it("the later value stays, during the grace period and after it", async () => {
  const { four } = await history();
  const id = await remove(four);
  expect(await words(...DAYS)).toEqual(KEPT);
  await replaysTheSame();
  await carryOut(id);
  expect(await words(...DAYS)).toEqual(KEPT);
  await replaysTheSame();
});

/** The deletion confirmed by the earlier rule: it covers "five" from 02-07 on. */
async function confirmedEarlier() {
  const h = await history();
  earlier.on = true;
  const id = await remove(h.four);
  expect(await words(...DAYS)).toEqual(["one", "one", "one", "one", "one"]);
  earlier.on = false;
  // What a deletion gave is what its event recorded.
  await replaysTheSame();
  expect(await words("07")).toEqual(["one"]);
  return { ...h, id };
}

it("confirmed by an earlier release, then cancelled: the later value is back", async () => {
  const { id } = await confirmedEarlier();
  await cancel(id);
  expect(await words(...DAYS)).toEqual(KEPT);
  await replaysTheSame();
});

it("confirmed by an earlier release, then another deletion on the row: refused, nothing changes", async () => {
  const { id, undone } = await confirmedEarlier();
  await expect(remove(undone)).rejects.toMatchObject({
    detail: { reason: "pending_deletion_target", deletions: [id] },
  });
  expect(await words(...DAYS)).toEqual(["one", "one", "one", "one", "one"]);
  await carryOutUnchecked(id);
  await replaysTheSame();
});
