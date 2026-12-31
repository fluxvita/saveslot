// A day a write stated itself, though another write had cut it in two: a deletion must not carry a
// candidate taken past it, over a value written later (03-data-model/03-deletion.md «Carried
// values»). Through writes, a decision and the deletion; and with the deletion confirmed by an
// earlier release, which did carry it there. Fictional data.

import { logVerify, pending, query, write } from "@fluxvita/saveslot-kernel";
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
                (x) =>
                  x.status !== "candidate" || x.valid[0]?.from?.startsWith("2026-02-07") !== true,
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
  instants = false;
});

let instants = false;
/** The word on days of February: at their start, where the table holds instants. */
const words = async (...days: string[]) => {
  const out: unknown[] = [];
  for (const d of days) {
    const at = `2026-02-${d}${instants ? "T00:00:00Z" : ""}`;
    const q: Any = await query(store(), ctx(), { table: "t", valid_at: at } as never);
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
async function history(granularity: "date" | "instant" = "date") {
  const r = await row("state", undefined, granularity);
  instants = granularity === "instant";
  const at = (day: string) => `2026-${day}${instants ? "T00:00:00Z" : ""}`;
  const put = (word: string, from: string, to?: string, more: Any = {}, actor?: string) =>
    r.step(
      {
        intent: "update",
        set: { word },
        valid_from: at(from),
        ...(to === undefined ? {} : { valid_to: at(to) }),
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
async function confirmedEarlier(granularity?: "date" | "instant") {
  const h = await history(granularity);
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

// The periods such deletions covered, listed for a person to check (04-contract §17 `log.verify`).
const covered = async (listed = true) =>
  ((await logVerify(store(), ctx(), listed ? { covered: true } : {})) as Any).covered;

it("lists the days an earlier release's deletion covered, and those alone while it is pending", async () => {
  const { id } = await confirmedEarlier();
  const { total, periods } = await covered();
  expect(total).toBe(1);
  expect(periods).toMatchObject([
    {
      field: "word",
      valid: { from: "2026-02-07", to: "2026-02-11" },
      deletion: id,
      now: "one",
      covered: { value: "five" },
      certain: true,
    },
  ]);
  // Not asked for: how many are certain, and no value.
  expect(await covered(false)).toEqual({ certain: 1 });
  await cancel(id);
  expect(await covered()).toEqual({ certain: 0, total: 0, periods: [] });
});

it("lists them once it was carried out, with days that may have read so before; written again, they go", async () => {
  const { id } = await confirmedEarlier();
  await carryOutUnchecked(id);
  // Not certain: said only when asked for.
  expect(await covered(false)).toEqual({ certain: 0 });
  const { periods } = await covered();
  expect(periods).toMatchObject([
    {
      valid: { from: "2026-02-05", to: "2026-02-11" },
      deletion: id,
      now: "one",
      covered: { value: "five" },
      certain: false,
    },
  ]);
  const [p] = periods;
  await write(store(), ctx(), {
    sv: p.sv,
    evidence: [{ kind: "user_message", text: "write it again" }],
    ops: [
      {
        intent: "update",
        table: `${p.slot}.${p.table}`,
        entity: p.entity,
        ver: p.ver,
        valid_from: "2026-02-07",
        valid_to: p.valid.to,
        set: { [p.field]: p.covered.value },
      },
    ],
  } as never);
  expect(await words(...DAYS)).toEqual(["one", "one", "five", "five", "one"]);
  // What is left is what the choice covered from the start.
  expect((await covered()).periods).toMatchObject([
    { valid: { from: "2026-02-05", to: "2026-02-07" }, certain: false },
  ]);
});

it("a deletion by the rule of now covers nothing, and lists nothing while it is pending", async () => {
  const { four } = await history();
  expect(await covered()).toEqual({ certain: 0, total: 0, periods: [] });
  await remove(four);
  expect(await covered()).toEqual({ certain: 0, total: 0, periods: [] });
});

it("lists instants as a write takes them", async () => {
  const { id } = await confirmedEarlier("instant");
  const valid = { from: "2026-02-07T00:00:00.000Z", to: "2026-02-11T00:00:00.000Z" };
  const one = { now: "one", covered: { value: "five" } };
  expect((await covered()).periods).toMatchObject([{ ...one, valid, certain: true }]);
  await carryOutUnchecked(id);
  const [p] = (await covered()).periods;
  expect(p).toMatchObject({
    ...one,
    valid: { ...valid, from: "2026-02-05T00:00:00.000Z" },
    certain: false,
  });
  await write(store(), ctx(), {
    sv: p.sv,
    evidence: [{ kind: "user_message", text: "write it again" }],
    ops: [
      {
        intent: "update",
        table: `${p.slot}.${p.table}`,
        entity: p.entity,
        ver: p.ver,
        valid_from: p.valid.from,
        valid_to: p.valid.to,
        set: { [p.field]: p.covered.value },
      },
    ],
  } as never);
  expect(await covered()).toEqual({ certain: 0, total: 0, periods: [] });
});
