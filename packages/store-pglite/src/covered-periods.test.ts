// The periods where a deletion let a choice made in a conflict stand over another write, as
// `log.verify` lists them (04-contract-types §8.4): which are certain, the days given, and the value
// written again. Fictional data.

import {
  appendImportEvent,
  exportLog,
  importIntoStaging,
  logVerify,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { afterAll, expect, it } from "vitest";
import { type Any, cancel, ctx, store, useStores } from "./testing/carried-value.fixture.ts";
import { type Entity, entity } from "./testing/covered.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

useStores();

const brief = (xs: Any[]) =>
  xs.map((x) => [x.valid.from, x.valid.to, x.now, x.covered.value, x.certain]);

/** 1 from January; 2 on June to December; 1 on February to December, not having seen it; 2 on April to July. */
async function conflict(settled: "take_candidate" | "take_previous" = "take_candidate") {
  const e = await entity();
  await e.put("1", "2026-01-01", null);
  const b = await e.put("2", "2026-06-01", "2026-12-01");
  const d = await e.put("1", "2026-02-01", "2026-12-01", 1);
  await e.put("2", "2026-04-01", "2026-07-01");
  await e.settle(d.items[0].id, settled);
  return { e, b: b.said };
}

it("a day only the deleted write stated is not given: the period is longer, and not certain", async () => {
  const { e, b } = await conflict();
  await e.drop(b);
  // The preview may say it, before anything is deleted.
  expect(e.foretold).toMatchObject([{ from: "2026-04-01", to: "2026-06-01" }]);
  expect(brief(await e.listed())).toEqual([["2026-04-01", "2026-07-01", "1", "2", false]]);
});

it("take_previous is listed too", async () => {
  const { e, b } = await conflict("take_previous");
  await e.drop(b);
  expect(e.foretold.length).toBeGreaterThan(0);
  expect(brief(await e.listed())).toEqual([["2026-04-01", "2026-07-01", "1", "2", false]]);
});

it("days somebody spoke of since the choice are not listed", async () => {
  const { e, b } = await conflict();
  await e.put("1", "2026-04-10", "2026-04-20");
  await e.drop(b);
  expect(brief(await e.listed())).toEqual([
    ["2026-04-01", "2026-04-10", "1", "2", true],
    ["2026-04-20", "2026-07-01", "1", "2", false],
  ]);
});

it("a later write deleted with it: neither its days nor a certain period", async () => {
  const { e, b } = await conflict();
  const x = await e.put("9", "2026-06-10", "2026-06-20");
  await e.drop(b, x.said);
  const periods = await e.listed();
  expect(JSON.stringify(periods)).not.toMatch(/06-10|06-20/);
  expect(periods.filter((p) => p.certain)).toEqual([]);
});

async function twoDeletions(e: Entity) {
  await e.put("1", "2026-01-01", null);
  const b = await e.put("2", "2026-02-01", "2026-03-01");
  const c = await e.put("2", "2026-06-01", "2026-07-01");
  const d = await e.put("1", "2026-02-01", "2026-07-01", 1);
  await e.put("2", "2026-02-15", "2026-06-15");
  await e.settle(d.items[0].id, "take_candidate");
  return { b: b.said, c: c.said };
}
it("another deletion cancelled since does not take a period off the list", async () => {
  const e = await entity();
  const { b, c } = await twoDeletions(e);
  const first = await e.drop(b);
  await e.drop(c);
  await cancel(first);
  expect((await e.listed()).length).toBeGreaterThan(0);
});

it("the value written again to a period with no end stays on all of it", async () => {
  const e = await entity();
  await e.put("1", "2026-01-01", null);
  const b = await e.put("2", "2026-06-01", "2026-12-01");
  const d = await e.put("1", "2026-02-01", null, 1);
  await e.put("2", "2026-11-01", null);
  await e.settle(d.items[0].id, "take_candidate");
  await e.put("1", "2026-12-10", "2026-12-20");
  await e.drop(b.said);
  const last = (await e.listed()).find((p) => p.valid.to === null);
  expect(last.valid.from).toBe("2026-12-20");
  await e.again(last);
  expect(await e.at("2026-12-20")).toBe("2");
  expect(await e.at("2027-05-01")).toBe("2");
  expect((await e.listed()).filter((p) => p.valid.to === null)).toEqual([]);
});

it("a date with a time zone is given as a write takes it", async () => {
  const one = "2026-01-05T09:00:00+08:00[Asia/Shanghai]";
  const two = "2026-01-06T09:00:00+08:00[Asia/Shanghai]";
  const e = await entity({ type: "zoned_datetime" });
  await e.put(one, "2026-01-01", null);
  const b = await e.put(two, "2026-06-01", "2026-12-01");
  const d = await e.put(one, "2026-02-01", "2026-12-01", 1);
  await e.put(two, "2026-04-01", "2026-07-01");
  await e.settle(d.items[0].id, "take_candidate");
  await e.drop(b.said);
  const [p] = await e.listed();
  expect(p.now).toBe(await e.at("2026-04-02"));
  await e.again(p);
  expect(await e.at("2026-04-02")).toEqual(p.covered.value);
});

it("not certain by a deletion where the cancellation of another let the choice stand", async () => {
  // Found by the property test.
  const e = await entity();
  await e.put("1", "2026-02-01", null);
  const one = await e.put("2", "2026-02-01", "2026-02-02");
  await e.put("1", "2026-02-02", "2026-02-03");
  await e.put("2", "2026-02-01", "2026-02-03");
  const d = await e.put("1", "2026-02-01", "2026-02-02", 4);
  for (const x of d.items) await e.settle(x.id, "take_candidate");
  await e.put("1", "2026-02-02", "2026-02-03");
  const first = await e.drop(one.said);
  await e.drop(3);
  await cancel(first);
  for (const p of (await e.listed()).filter((x) => x.certain))
    expect(e.foretold.map((x) => [x.deletion, x.op])).toContainEqual([p.deletion, p.covered.seq]);
});

/** 2 on April to July is covered from 1 April to the 10th, which a write since the choice states. */
async function certain(
  type?: Any,
  value: (n: string) => unknown = (n) => n,
  beforeDeletion = async () => {},
) {
  const e = await entity(type);
  await e.put(value("1"), "2026-01-01", null);
  const b = await e.put(value("2"), "2026-06-01", "2026-12-01");
  const d = await e.put(value("1"), "2026-02-01", "2026-12-01", 1);
  await e.put(value("2"), "2026-04-01", "2026-07-01");
  await e.settle(d.items[0].id, "take_candidate");
  await e.put(value("1"), "2026-04-10", "2026-04-20");
  await beforeDeletion();
  await e.drop(b.said);
  return e;
}

const other = await openReusable("saveslot-covered-import-");
afterAll(() => other.close());
it("certain in the home itself; not in one it was imported into, which lacks what was deleted", async () => {
  const e = await certain();
  const here = await e.listed();
  expect(brief(here)[0]).toEqual(["2026-04-01", "2026-04-10", "1", "2", true]);
  const lines: string[] = [];
  await exportLog(store(), ctx(), {}, async (l) => {
    lines.push(l.replace(/\n$/, ""));
  });
  await other.reset();
  const staged = await importIntoStaging({ staging: other.store, body: bodyOf(lines) });
  await appendImportEvent(other.store, {
    user: ctx().actor,
    tenant: ctx().tenant,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: ctx().now,
  } as never);
  const { covered }: Any = await logVerify(other.store, ctx(), { covered: true });
  expect(covered.certain).toBe(0);
  expect(brief(covered.periods)[0]).toEqual(["2026-04-01", "2026-04-10", "1", "2", false]);
});

it("after a conversion, the value now as a read gives it", async () => {
  const mass = (unit: string) => ({ type: "quantity", scale: 3, rounding: "half_up", unit });
  const convert = async () => {
    const r: Any = await schemaDraft(store(), ctx(), {
      document: {
        slot: "home",
        base_version: 1,
        timezone: "UTC",
        tables: [
          {
            name: "t",
            kind: "base",
            description: "t",
            time: { type: "state", granularity: "date" },
            fields: [
              { name: "note", type: "text", description: "a note" },
              { name: "amount", description: "an amount", ...mass("g") },
            ],
          },
        ],
      },
    } as never);
    if (r.outcome === "pending")
      await resolve(store(), ctx(), {
        id: r.item.id,
        decision: "confirm",
        item_ver: r.item.item_ver,
      } as never);
  };
  const e = await certain(mass("kg"), (value) => ({ value, unit: "kg" }), convert);
  const [p] = await e.listed();
  expect(p.converted_since).toBe(true);
  expect(p.now).toEqual(await e.at("2026-04-02"));
  expect(p.now.unit).toBe("g");
});
