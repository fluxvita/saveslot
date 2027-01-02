// A row or entity whose first write a deletion took, and which still reads by its later writes: another
// write can name it, as the target of a premise (02-integrity-and-records.md «What it can point to»)
// and as the value of a ref field (04-write-and-read.md «Reference fields (`ref`)»), as it can any
// row. One that is gone it cannot. Fictional values.

import { query, write } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  type Kind,
  type Op,
  rows,
  s,
  same,
  sv,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const KINDS = ["state", "event", "none"] as const;
const LEFT = ["two writes", "two writes and a constant"] as const;
const ref = (name: string, table: string, kind: Kind) => ({
  name,
  type: "ref",
  description: name,
  ref: { table, target: kind === "state" ? "entity" : "row" },
});
/** What names the row: by `of`, or by a premise; `other` is a field for rows of another table. */
const buys = (kind: Kind) => ({
  name: "buys",
  kind: "base",
  description: "what was bought",
  time: { type: "none" },
  fields: [
    text("what", { required: true }),
    ref("of", "budget", kind),
    ref("other", "buys", "none"),
  ],
});
const tables = (kind: Kind, note: Op = {}) => [
  budget([AMOUNT, text("owner", { required: true }), text("note", note)], kind),
  buys(kind),
];

type Target = { readonly entity?: string; readonly row?: string };
interface Made {
  readonly kind: Kind;
  readonly target: Target;
  readonly id: string;
  /** The version the first write gave. */
  readonly first: string;
}

/**
 * A row given whole by `said first`, then each required field by a write of its own; `as`: what its
 * sources say instead of "said", for a second row.
 */
async function made(
  kind: Kind,
  left: (typeof LEFT)[number] = "two writes",
  as = "said",
): Promise<Made> {
  if (as === "said") await draft(tables(kind));
  const from = (x: string) => (kind === "state" ? { valid_from: x } : {});
  const on = (x: string) => (kind === "event" ? { on: x } : {});
  const a = (
    await w(`${as} first`, [
      {
        table: "budget",
        intent: "insert",
        ...from("2026-10-01"),
        ...(kind === "state" ? { valid_to: "2026-12-20" } : {}),
        set: { amount: "1", owner: "al", ...on("2026-10-01") },
      },
    ])
  ).ops[0];
  if (left !== "two writes")
    await draft(tables(kind, { required: true, backfill: { const: "unset" } }));
  const later = async (words: string, seen: string, day: string, set: Op) =>
    (
      await w(words, [
        { table: "budget", ...a.target, ver: seen, intent: "update", ...from(day), set },
      ])
    ).ops[0].ver as string;
  const ver = await later(`${as} amount`, a.ver, "2026-10-10", {
    amount: "3",
    ...on("2026-10-02"),
  });
  await later(`${as} owner`, ver, "2026-10-15", { owner: "ann" });
  const target: Target = kind === "state" ? { entity: a.target.entity } : { row: a.target.row };
  return { kind, target, id: (target.entity ?? target.row) as string, first: a.ver };
}

const registered = async (m: Made) =>
  (await rows("SELECT 1 FROM row_origins WHERE row_id = $1", [m.id])).length > 0;
const read = async (table: string, target: Target): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table, ...target } as never)) as Any).rows;
const buy = (words: string, more: Op) =>
  w(words, [
    { table: "buys", intent: "insert", ...more, set: { what: "tea", ...(more["set"] as Op) } },
  ]);
const byRef = (m: Made, field = "of") => buy("said of", { set: { [field]: m.id } });
const byPremise = (m: Made, more: Op = {}) =>
  buy("said since", { premises: [{ table: "budget", ...m.target, ...more }] });
const refusal = async (f: Promise<unknown>) => {
  const e = await f.then(
    () => undefined,
    (x) => x,
  );
  return { code: e?.code, reason: e?.detail?.reason, field: e?.detail?.details?.[0]?.code };
};
const NO_REF = { code: "validation_failed", reason: "write", field: "ref_not_found" };
const noPremise = (m: Made) => ({
  code: "not_found",
  reason: m.kind === "state" ? "entity" : "row",
  field: undefined,
});

describe.each(KINDS.flatMap((k) => LEFT.map((l) => [k, l] as const)))(
  "%s table, %s left of a row",
  (kind, left) => {
    it.each(["pending", "executed"] as const)(
      "the deletion of its first write %s, it is named as any row",
      async (how) => {
        const m = await made(kind, left);
        const d = await drop("said first");
        if (how === "executed") await end("executed", d.id);
        expect(await registered(m)).toBe(false);
        const [at] = await read("budget", m.target);
        expect((await byRef(m)).ops[0].target).toBeDefined();
        const p = (await byPremise(m, { ver: at.ver })).ops[0].premises[0];
        expect(p).toMatchObject({ ver: at.ver, state: "current" });
        const stale = (await byPremise(m, { ver: m.first })).ops[0].premises[0];
        expect(stale).toMatchObject({ ver: m.first, state: "changed" });
        // No version given: the one this caller last read.
        const bare = (await byPremise(m)).ops[0].premises[0];
        expect(bare).toMatchObject({ ver: at.ver, state: "current" });
        await same();
        if (how === "pending") await end("cancelled", d.id);
        await same();
      },
      T,
    );
  },
);

/** What a read gives of the rows naming a row, the row's ID, versions and operations aside. */
const marks = async (of: Target, since: Target, m: Made) =>
  JSON.parse(
    JSON.stringify(
      [...(await read("buys", of)), ...(await read("buys", since))].map((r) => ({
        of: r.values.of === m.id ? "the row" : r.values.of,
        marks: r.marks ?? null,
      })),
    )
      .replaceAll(m.id, "the row")
      .replace(/"(ver|since|seen|item|seq)":("[^"]*"|\d+)/g, '"$1":"-"'),
  );

describe.each(KINDS)("%s table", (kind) => {
  it(
    "named while the deletion of its first write is pending, and that one carried out",
    async () => {
      const m = await made(kind);
      const d = await drop("said first");
      const [at] = await read("budget", m.target);
      const a = (await byRef(m)).ops[0];
      const b = (await byPremise(m, { ver: at.ver })).ops[0];
      await end("executed", d.id);
      expect(await marks(a.target, b.target, m)).toEqual([
        { of: "the row", marks: null },
        { of: null, marks: null },
      ]);
      await same();
    },
    T,
  );

  it(
    "the writes left deleted too: those naming it read as they do of a row deleted at once",
    async () => {
      const seen = [];
      for (const as of ["said", "again"]) {
        const m = await made(kind, "two writes", as);
        const first = as === "said" ? [(await drop("said first")).id] : [];
        const [at] = await read("budget", m.target);
        const a = (await byRef(m)).ops[0];
        const b = (await byPremise(m, { ver: at.ver })).ops[0];
        const rest = as === "said" ? [] : ["again first"];
        const d = await drop(...rest, `${as} amount`, `${as} owner`);
        const pending = await marks(a.target, b.target, m);
        await same();
        for (const id of [...first, d.id]) await end("executed", id);
        seen.push({ pending, executed: await marks(a.target, b.target, m) });
        expect(await read("budget", m.target)).toEqual([]);
        await same();
      }
      expect(seen[0]).toEqual(seen[1]);
      expect(seen[0]?.executed[1].marks.premise_changed).toHaveLength(1);
    },
    T,
  );

  it(
    "still referred to, a revoke of it waits, its referrers named",
    async () => {
      for (const as of ["said", "again"]) {
        const m = await made(kind, "two writes", as);
        if (as === "said") await end("executed", (await drop("said first")).id);
        const [at] = await read("budget", m.target);
        const { target } = (await byRef(m)).ops[0];
        const r = await w("revoke it", [
          { table: "budget", ...m.target, ver: at.ver, intent: "revoke" },
        ]);
        expect([r.ops[0].fields["*"]].flat()[0]).toMatchObject({
          result: "awaiting",
          impact: { referrers: [{ row: target.row, field: "of" }] },
        });
      }
      await same();
    },
    T,
  );

  it(
    "gone, it is not there",
    async () => {
      const m = await made(kind);
      const d = await drop("said first", "said amount");
      for (const how of ["pending", "executed"] as const) {
        if (how === "executed") await end("executed", d.id);
        expect(await registered(m)).toBe(false);
        expect(await read("budget", m.target)).toEqual([]);
        expect(await refusal(byRef(m))).toEqual(NO_REF);
        expect(await refusal(byRef(m, "other"))).toEqual(NO_REF);
        expect(await refusal(byPremise(m, { ver: m.first }))).toEqual(noPremise(m));
      }
      await same();
    },
    T,
  );

  it(
    "named as a row of another table: told apart only where its own table is in range",
    async () => {
      const m = await made(kind);
      await drop("said first");
      expect(await refusal(byRef(m, "other"))).toEqual({ ...NO_REF, field: "ref_wrong_table" });
      const [slot] = await rows("SELECT id FROM slots");
      const [t] = await rows("SELECT target_table AS id FROM log_events WHERE target_row = $1", [
        (await buy("said tea", {})).ops[0].target.row,
      ]);
      const narrow = {
        ...ctx(),
        visibility: { kind: "scoped", slots: [{ slot: slot.id, tables: [{ table: t.id }] }] },
      };
      const op = { table: "buys", intent: "insert", set: { what: "tea", other: m.id } };
      const evidence = [{ kind: "user_message", text: "said narrow" }];
      expect(
        await refusal(write(s.store, narrow as never, { sv, evidence, ops: [op] } as never)),
      ).toEqual(NO_REF);
    },
    T,
  );

  it(
    "revoked: a premise can name it, a ref field cannot, as a row that has its first write",
    async () => {
      for (const as of ["said", "again"]) {
        const m = await made(kind, "two writes", as);
        if (as === "said") await drop("said first");
        const [at] = await read("budget", m.target);
        const r = await w("revoke it", [
          { table: "budget", ...m.target, ver: at.ver, intent: "revoke" },
        ]);
        expect([r.ops[0].fields["*"]].flat()[0]).toMatchObject({ result: "applied" });
        expect(await refusal(byRef(m))).toEqual(NO_REF);
        const p = (await byPremise(m, { ver: at.ver })).ops[0].premises[0];
        expect(p).toMatchObject({ state: "changed", reason: "revoke" });
      }
      await same();
    },
    T,
  );

  it.each(["pending", "executed"] as const)(
    "gone for want of a field made optional since (%s), it is not there until it is recomputed",
    async (how) => {
      const m = await made(kind);
      await w("said note", [
        {
          table: "budget",
          ...m.target,
          ver: (await read("budget", m.target))[0].ver,
          intent: "update",
          ...(kind === "state" ? { valid_from: "2026-10-20" } : {}),
          set: { note: "tea" },
        },
      ]);
      const d = await drop("said first", "said owner");
      if (how === "executed") await end("executed", d.id);
      const refused = async () => {
        expect(await read("budget", m.target)).toEqual([]);
        expect(await refusal(byRef(m))).toEqual(NO_REF);
        expect(await refusal(byPremise(m, { ver: m.first }))).toEqual(noPremise(m));
      };
      await refused();
      await draft([budget([AMOUNT, text("owner"), text("note")], kind), buys(kind)]);
      await refused();
      await same();
      if (how === "executed") return;
      // The next deletion recomputes it by the definition of now, and brings it back.
      await drop("said note");
      const [at] = await read("budget", m.target);
      expect(at.values).toMatchObject({ amount: "3", owner: null, note: null });
      // The write left is its first now: it gives all that is required.
      expect(await registered(m)).toBe(true);
      const { target } = (await byRef(m)).ops[0];
      expect((await read("buys", target))[0].marks).toBeUndefined();
      const p = (await byPremise(m, { ver: at.ver })).ops[0].premises[0];
      expect(p).toMatchObject({ ver: at.ver, state: "current" });
      await same();
    },
    T,
  );

  it(
    "revoked, and gone for want of a field made optional since: it is not there",
    async () => {
      const m = await made(kind);
      const [at] = await read("budget", m.target);
      await w("revoke it", [{ table: "budget", ...m.target, ver: at.ver, intent: "revoke" }]);
      await drop("said first", "said owner");
      const refused = async () => {
        expect(await refusal(byRef(m))).toEqual(NO_REF);
        expect(await refusal(byPremise(m, { ver: at.ver }))).toEqual(noPremise(m));
      };
      await refused();
      await draft([budget([AMOUNT, text("owner"), text("note")], kind), buys(kind)]);
      await refused();
      await same();
    },
    T,
  );
});
