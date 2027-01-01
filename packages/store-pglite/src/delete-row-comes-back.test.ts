// A row or entity a deletion took as a whole, whose required field was made optional since, is there
// again once a later deletion settles it anew (03-deletion «Definition of the result of a
// deletion»). The preview and the receipt say that it comes back, not that it is kept.
// Fictional data.

import { evaluateLog } from "@fluxvita/saveslot-reference";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  confirm,
  draft,
  drop,
  end,
  type Kind,
  preview,
  same,
  say,
  start,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const [LOOSE, NOTE, MORE] = [text("amount"), text("note"), text("more")];

/** An amount, a note and one more word on one row, each from a request of its own. */
async function three(kind: Kind): Promise<void> {
  await draft([budget([AMOUNT, NOTE, MORE], kind)]);
  if (kind === "state") {
    await start("said one", "2026-05-05", { amount: "a1" });
    await say("said two", { valid_from: "2026-05-05", set: { note: "n2" } });
    await say("said three", { valid_from: "2026-05-05", set: { more: "m3" } });
    return;
  }
  const day = kind === "event" ? { on: "2026-05-05" } : {};
  const one = await w("said one", [
    { table: "budget", intent: "insert", set: { amount: "a1", ...day } },
  ]);
  const { target } = one.ops[0];
  let { ver } = one.ops[0];
  for (const [words, set] of [
    ["said two", { note: "n2" }],
    ["said three", { more: "m3" }],
  ] as const) {
    // The day of an event comes from these too, so that only the amount goes with the first.
    const r = await w(words, [
      {
        table: "budget",
        ...target,
        ver,
        intent: "update",
        set: { ...set, ...day },
        evidence_by_field: Object.fromEntries(Object.keys({ ...set, ...day }).map((f) => [f, [0]])),
      },
    ]);
    ver = r.ops[0].ver;
  }
}
const said = (x: Any) => (x.preview ?? x).rows.map((r: Any) => [r.result, r.absent_before]);

it.each(["none", "event", "state"] as const)(
  "kind %s: deleting something more brings the row back, and the preview and the receipt say so",
  async (kind) => {
    await three(kind);
    expect(said(await preview("said one"))).toEqual([["deleted", undefined]]);
    await drop("said one");
    await draft([budget([LOOSE, NOTE, MORE], kind)]);
    const p = await preview("said three");
    expect(said(p)).toEqual([["fields_reverted", true]]);
    expect(JSON.stringify(p.preview.rows[0].after)).toContain("n2");
    expect(said(await confirm(p, "dc_back"))).toEqual([["fields_reverted", true]]);
    await same();
  },
  T,
);

it.each(["none", "event", "state"] as const)(
  "kind %s: cancelling an earlier deletion brings back a row another one took, and the receipt says so",
  async (kind) => {
    await three(kind);
    const more = await drop("said three");
    await drop("said one");
    await draft([budget([LOOSE, NOTE, MORE], kind)]);
    const cancelled = async () => (await end("cancelled", more.id)).cancelled.rows;
    const rows = await cancelled();
    expect(rows).toHaveLength(1);
    expect(rows[0].ver).toBeDefined();
    expect(rows[0].came_back).toEqual({
      fields: [...(kind === "event" ? ["on"] : []), "note", "more"],
    });
    // Sent again, the receipt is rebuilt from the log, and leaves this out.
    expect(await cancelled()).toEqual([{ target: rows[0].target, ver: rows[0].ver }]);
    await same();
  },
  T,
);

it.each(["none", "event", "state"] as const)(
  "kind %s: a cancellation of the deletion that took the row: back, as before it, and not said apart",
  async (kind) => {
    await three(kind);
    const d = await drop("said one");
    const [row] = (await end("cancelled", d.id)).cancelled.rows;
    expect(row.ver).toBeDefined();
    expect(row).not.toHaveProperty("came_back");
  },
  T,
);

it.each(["none", "event", "state"] as const)(
  "kind %s: a row back because the cancellation gives the value it lacked back: no field was made optional, and none is said to be",
  async (kind) => {
    await draft([budget([AMOUNT, NOTE, MORE], kind)]);
    const days = { valid_from: "2026-05-05" };
    if (kind === "state") {
      await start("said one", "2026-05-05", { amount: "a1" });
      await say("said two", { ...days, set: { amount: "a2" }, acknowledge: ["overwrite"] });
      await say("said more", { ...days, set: { more: "m3" } });
    } else {
      const day = kind === "event" ? { on: "2026-05-05" } : {};
      const one = await w("said one", [
        { table: "budget", intent: "insert", set: { amount: "a1", ...day } },
      ]);
      const { target } = one.ops[0];
      let { ver } = one.ops[0];
      for (const [words, set] of [
        ["said two", { amount: "a2" }],
        ["said more", { more: "m3" }],
      ] as const) {
        const all = { ...set, ...day };
        const r = await w(words, [
          {
            table: "budget",
            ...target,
            ver,
            intent: "update",
            set: all,
            evidence_by_field: Object.fromEntries(Object.keys(all).map((f) => [f, [0]])),
          },
        ]);
        ver = r.ops[0].ver;
      }
    }
    const two = await drop("said two");
    expect(said(await preview("said one"))).toEqual([["deleted", undefined]]);
    await drop("said one");
    const [row] = (await end("cancelled", two.id)).cancelled.rows;
    expect(row.ver).toBeDefined();
    expect(row).not.toHaveProperty("came_back");
    await same();
  },
  T,
);

// Allowed (03-deletion «Existence of a row or entity (recomputed)»): in between, the evaluator has it.
it("the reference evaluator has it from the change of the definition on, and then the same", () => {
  const write = (n: number, field: string): Any => ({
    kind: "write",
    op: n * 10,
    event: n * 10 + 1,
    seen: (n - 1) * 10,
    fields: { [field]: { value: `v${n}`, sources: [`S${n}`], explicit: true } },
  });
  const drops = (op: number, source: string): Any => ({
    kind: "deletion",
    op,
    id: `d${op}`,
    sources: [source],
  });
  const log: Any[] = [write(1, "f1"), write(2, "f2"), write(3, "f3"), drops(40, "S1")];
  const has = (entries: Any[]) =>
    evaluateLog({ kind: "none", required: ["f1"] } as never, entries as never).final.exists;
  const loosened = { kind: "switch", op: 50, event: 51, schema: { kind: "none", required: [] } };
  expect(has(log)).toBe(false);
  expect(has([...log, loosened])).toBe(true);
  expect(has([...log, loosened, drops(60, "S3")])).toBe(true);
});

describe("a row that is there", () => {
  it.each(["none", "event", "state"] as const)(
    "kind %s: its field made optional, then a deletion: kept, not said to come back",
    async (kind) => {
      await three(kind);
      await draft([budget([LOOSE, NOTE, MORE], kind)]);
      expect(said(await preview("said three"))).toEqual([["kept_fields_cleared", undefined]]);
    },
    T,
  );
});
