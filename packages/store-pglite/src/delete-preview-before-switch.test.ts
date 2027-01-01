// A deletion previewed before the slot's schema switches: what the deletion does may have changed
// with it, as where a constant is filled into a row it lists, so the handle is not taken, whatever
// the switch was (03-deletion «When the preview expires»). Fictional values.

import { expect, it } from "vitest";
import * as F from "./testing/filled-constants.fixture.ts";

const { AMOUNT, FILLED, T, budget, confirm, draft, preview, rows, text, w } = F;
F.useFilledConstants();

type Kind = "state" | "event" | "none";
const KINDS = ["state", "event", "none"] as const;
const OPTIONAL = [AMOUNT, text("owner"), text("note")];
const tally = (measure: string, kind: Kind) => ({
  name: "tally",
  kind: "derived",
  description: "by note",
  rule: {
    sql: `SELECT note AS k, ${measure} AS n FROM budget GROUP BY note`,
    // A state table is read as of today.
    time_dependency: kind === "state" ? "now" : "none",
  },
  fields: [
    { name: "k", description: "the note" },
    { name: "n", description: "a number" },
  ],
});

/** Each switch: the tables before it and after. */
const SWITCHES: Record<string, (kind: Kind) => readonly [readonly object[], readonly object[]]> = {
  "fills a constant": (kind) => [
    [budget(OPTIONAL, kind)],
    [budget([AMOUNT, FILLED, text("note")], kind)],
  ],
  "adds a field with a constant": (kind) => [
    [budget([AMOUNT, text("note")], kind)],
    [budget([AMOUNT, text("note"), FILLED], kind)],
  ],
  "makes a field optional": (kind) => [
    [budget(OPTIONAL, kind)],
    [budget([text("amount"), text("owner"), text("note")], kind)],
  ],
  "changes a derived table's rule": (kind) => [
    [budget(OPTIONAL, kind), tally("count(*)", kind)],
    [budget(OPTIONAL, kind), tally("count(*) + 1", kind)],
  ],
  "adds an optional field": (kind) => [
    [budget(OPTIONAL, kind)],
    [budget([...OPTIONAL, text("more")], kind)],
  ],
};

const confirmations = async () =>
  (await rows("SELECT seq FROM log_events WHERE type = 'deletion.confirmed'")).length;

/** A row said in "keepone", its note in "goneword". */
const begin = async (kind: Kind, tables: readonly object[]): Promise<void> => {
  await draft(tables as never);
  const from = kind === "state" ? { valid_from: "2026-01-01" } : {};
  const day = kind === "event" ? { on: "2026-01-01" } : {};
  const first = (
    await w("we said keepone", [
      { table: "budget", intent: "insert", ...from, set: { ...day, amount: "1" } },
    ])
  ).ops[0];
  await w("we said goneword", [
    {
      table: "budget",
      ...first.target,
      ver: first.ver,
      intent: kind === "state" ? "update" : "correct",
      ...from,
      set: { note: "goneword" },
    },
  ]);
};

it.each(KINDS.flatMap((kind) => Object.keys(SWITCHES).map((how) => [how, kind] as const)))(
  "a switch that %s, on a %s table: outdated, with the preview now, which is taken",
  async (how, kind) => {
    const [before, after] = (SWITCHES[how] as (typeof SWITCHES)[string])(kind);
    await begin(kind, before);
    const old = await preview("goneword");
    const sv = F.sv;
    await draft(after as never);
    expect(F.sv).toBe(sv + 1);
    const e = await confirm(old).then(
      () => undefined,
      (x) => x,
    );
    expect(e).toMatchObject({ code: "preview_outdated" });
    expect(await confirmations()).toBe(0);
    // The preview it brings is the one a new request gives.
    const now = await preview("goneword");
    expect(e.detail.preview.rows).toEqual(JSON.parse(JSON.stringify(now.preview.rows)));
    await confirm({ binding: e.detail.binding });
    expect(await confirmations()).toBe(1);
  },
  T,
);

it(
  "a switch waiting for its confirmation leaves the handle as it was",
  async () => {
    await begin("none", [budget(OPTIONAL, "none")]);
    const p = await preview("goneword");
    await F.submit([budget([AMOUNT, FILLED, text("note")], "none")]);
    await confirm(p);
    expect(await confirmations()).toBe(1);
  },
  T,
);
