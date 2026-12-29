// Which ends of a state entity's stretches are given while a deletion is pending: only on a day a
// request that is kept states itself, on that field (03-data-model/03-deletion «Version table»;
// decision record days-a-kept-request-states.md, whose cases these are). On real deletions;
// fictional data. Each history deletes the one write whose words start with "DEL".

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  history,
  pending,
  previewDeletion,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { endsOf as keptDays } from "./testing/kept-days.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const table = (granularity: "date" | "instant", more: Record<string, unknown> = {}) => ({
  name: "plan",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity },
  fields: ["a", "b", "c"].map((name) => ({ name, type: "text", description: name })),
  ...more,
});

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
let entity: string | undefined;
let ver: string | undefined;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-interval-ends-kept-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  covered = true;
  entity = undefined;
  ver = undefined;
  dir = mkdtempSync(join(tmpdir(), "saveslot-interval-ends-kept-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const schema = async (tables: unknown[], base: number | null = null) => {
  const r: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: base, timezone: "UTC", tables },
  } as never);
  if (r.item != null)
    await resolve(s.store, ctx(), {
      id: r.item.id,
      decision: "confirm",
      item_ver: r.item.item_ver,
    } as never);
};

/** A write on the one entity (its first creates it), at the version last seen: its operation. */
const put = async (words: string, op: Record<string, unknown>, seen = ver): Promise<number> => {
  const r: Any = await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops: [
      {
        table: "plan",
        ...(entity === undefined
          ? { intent: "insert" }
          : { intent: "update", entity, ver: seen, acknowledge: ["overwrite"] }),
        ...op,
      },
    ],
  } as never);
  entity = r.ops[0].target.entity as string;
  ver = r.ops[0].ver as string;
  return r.seq as number;
};

/** The write whose words start with "DEL" deleted, the deletion pending. */
const deleteIt = async () => {
  const found = await s.store.read((tx) =>
    tx.query<{ source_id: string }>(
      `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
       WHERE c.path = 'text' AND c.body LIKE '%"DEL%'`,
    ),
  );
  expect(found.rows).toHaveLength(1);
  const sources = [found.rows[0]?.source_id as string];
  const { binding } = await previewDeletion(s.store, { sources });
  await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
};

type Ends = (string | null)[];
/** A stretch's start and end; "—" for an end left out. */
const endsOf = (x: Any): Ends => [
  "valid_from" in x ? x.valid_from : "—",
  "valid_to" in x ? x.valid_to : "—",
];
/** The stretches of field `field` (`"*"`: existence) in the entry of operation `op`. */
const entry = async (op: number, field: string): Promise<Ends[]> => {
  const r: Any = await history(s.store, ctx(), {
    table: "plan",
    mode: "changes",
    since: 0,
  } as never);
  const e = (r.changes as Any[]).find((x) => x.seq === op);
  const found = ((e?.fields[field] ?? []) as Any[]).map((x) => endsOf(x.valid));
  await byTheDefinition(op, field, found);
  return found;
};
/** Tables the definition as the tests write it (kept-days.fixture.ts) covers. */
let covered = true;
/** `found`, the stretches an entry of `changes` gives: no end given or left out against the definition. */
const byTheDefinition = async (op: number, field: string, found: Ends[]): Promise<void> => {
  if (!covered) return;
  const of = await keptDays(s.store, await versionTable(), entity as string);
  const ats = [op, op - 1];
  const scope = field === "*" ? "existence" : [`f${["a", "b", "c"].indexOf(field) + 1}`];
  for (const [from, to] of found) {
    if (from !== "—")
      expect([from, await of.given(ats, scope, from as string)]).toEqual([from, true]);
    else expect(await of.hidden(ats, scope, "from", to === "—" ? undefined : to)).toBeUndefined();
    if (to !== "—") expect([to, await of.given(ats, scope, to as string)]).toEqual([to, true]);
    else expect(await of.hidden(ats, scope, "to", from === "—" ? undefined : from)).toBeUndefined();
  }
};
const versionTable = () =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ name: string }>(
      "SELECT relname AS name FROM pg_class WHERE relkind IN ('r', 'p') AND relname LIKE 't%ver' AND relname LIKE '%\\_\\_ver'",
    );
    expect(r.rows).toHaveLength(1);
    return r.rows[0]?.name as string;
  });
const asOf = async (op: number): Promise<Any> =>
  history(s.store, ctx(), { table: "plan", entity, mode: "as_of", as_of: op } as never);
const rows = async (op: number): Promise<Ends[]> => ((await asOf(op)).rows as Any[]).map(endsOf);

const on = (from: string, to: string | undefined, set?: Record<string, string>) => ({
  valid_from: `2026-11-${from}`,
  ...(to === undefined ? {} : { valid_to: `2026-11-${to}` }),
  ...(set === undefined ? { intent: "revoke" } : { set }),
});

describe("an end is given only on a day a kept request states on the field", () => {
  beforeEach(() => schema([table("date")]), T);

  it(
    "a day a kept write states on the same field is given, though the deleted one states it too",
    async () => {
      await put("kept b", on("08", "19", { b: "1" }));
      const x = await put("DEL a and b", on("15", "19", { a: "2", b: "2" }));
      await deleteIt();
      expect(await entry(x, "b")).toEqual([["—", "2026-11-19"]]);
      expect(await entry(x, "a")).toEqual([["—", "—"]]);
    },
    T,
  );

  it(
    "a day only another field's kept write states is not given on this one; a row's end by any field with one there",
    async () => {
      await put("kept a", on("08", "26", { a: "1" }));
      const x = await put("DEL b", on("15", "26", { b: "2" }));
      await deleteIt();
      expect(await entry(x, "b")).toEqual([["—", "—"]]);
      expect(await rows(x)).toEqual([
        ["2026-11-08", "—"],
        ["—", "2026-11-26"],
      ]);
    },
    T,
  );

  it(
    "three fields: a day stated on another of them is not given on the third",
    async () => {
      await put("kept a", on("08", "26", { a: "1" }));
      await put("kept b", on("15", "20", { b: "1" }));
      const x = await put("DEL c", on("15", "26", { c: "2" }));
      await deleteIt();
      expect(await entry(x, "c")).toEqual([["—", "—"]]);
    },
    T,
  );

  it(
    "existence: a kept revoke's days, the values around it deleted",
    async () => {
      await put("DEL a", { valid_from: "2026-11-01", valid_to: "2026-12-10", set: { a: "1" } });
      const x = await put("kept none", on("19", "26"));
      await deleteIt();
      expect(await entry(x, "*")).toEqual([["2026-11-19", "2026-11-26"]]);
    },
    T,
  );

  it(
    "existence gets no end where only a field's value changes",
    async () => {
      await put("kept a", { valid_from: "2026-10-01", set: { a: "1" } });
      await put("kept a again", on("05", undefined, { a: "2" }));
      await put("DEL c", on("07", "09", { c: "2" }));
      const x = await put("gone", { intent: "revoke" });
      await deleteIt();
      expect(await entry(x, "*")).toEqual([["2026-10-01", null]]);
    },
    T,
  );

  it(
    "an open end only the deleted write states is left out, not null",
    async () => {
      await put("kept a", { valid_from: "2026-10-01", valid_to: "2026-10-20", set: { a: "1" } });
      const x = await put("DEL a", { ...on("01", undefined, { a: "2" }), valid_to: "open" });
      await deleteIt();
      expect(await entry(x, "a")).toEqual([["—", "—"]]);
      // Nothing of the deleted write's stretch is left to give: not listed, and the result says so.
      const r = await asOf(x);
      expect((r.rows as Any[]).map(endsOf)).toEqual([["2026-10-01", "2026-10-20"]]);
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "a start of now is stated by the write that gave none",
    async () => {
      await put("kept a", { valid_from: "2026-10-01", set: { a: "1" } });
      await put("DEL b", on("10", "20", { b: "2" }));
      const x = await put("kept a until the 15th", { valid_to: "2026-11-15", set: { a: "3" } });
      await deleteIt();
      expect(await entry(x, "a")).toEqual([["2026-11-10", "2026-11-15"]]);
    },
    T,
  );

  it(
    "a kept candidate states its days, though it did not take effect",
    async () => {
      const first = await put("kept a", on("08", undefined, { a: "1" }));
      const seen = ver;
      expect(first).toBeGreaterThan(0);
      await put("DEL a", on("15", "26", { a: "2" }));
      const c = await put("kept a, seen before", on("15", "20", { a: "3" }), seen);
      await deleteIt();
      // 11-15 the candidate states; 11-26 only the deleted write does.
      expect(await rows(c)).toEqual([
        ["2026-11-08", "2026-11-15"],
        ["—", null],
      ]);
    },
    T,
  );

  it(
    "a kept revoke states its days for a field first written after it",
    async () => {
      await put("kept a", { valid_from: "2026-10-01", set: { a: "1" } });
      await put("kept none", on("19", "26"));
      const x = await put("DEL c", on("19", "26", { c: "2" }));
      await deleteIt();
      expect(await entry(x, "c")).toEqual([["2026-11-19", "2026-11-26"]]);
    },
    T,
  );
});

describe("an undo that leaves no value, and a correction given neither end", () => {
  beforeEach(() => schema([table("date")]), T);

  it.each([
    { where: "at the row's end", more: undefined },
    { where: "inside a longer row", more: on("20", "28", { a: "3" }) },
  ])(
    "existence, undone $where: both its days, which kept writes state",
    async ({ more }) => {
      await put("kept a", on("01", "10", { a: "1" }));
      if (more !== undefined) await put("kept a later", more);
      const undone = await put("kept a on", on("10", "20", { a: "2" }));
      await put("DEL b", on("02", "03", { b: "7" }));
      const x = await put("undo it", { intent: "correct", revert: { undo: undone } });
      const before = await entry(x, "*");
      expect(before).toEqual([["2026-11-10", "2026-11-20"]]);
      await deleteIt();
      expect(await entry(x, "a")).toEqual(before);
      expect(await entry(x, "*")).toEqual(before);
    },
    T,
  );

  it(
    "existence running on by a deleted write's words only: its open end is left out",
    async () => {
      await put("kept a", on("01", "10", { a: "1" }));
      const undone = await put("DEL a", { ...on("10", undefined, { a: "2" }), valid_to: "open" });
      const x = await put("undo it", { intent: "correct", revert: { undo: undone } });
      expect(await entry(x, "*")).toEqual([["2026-11-10", null]]);
      await deleteIt();
      expect(await entry(x, "*")).toEqual([["2026-11-10", "—"]]);
    },
    T,
  );

  it(
    "a correction given neither end does not state the open end it was given",
    async () => {
      await put("kept a", on("01", "20", { a: "1" }));
      await put("DEL a", { ...on("05", undefined, { a: "2" }), valid_to: "open" });
      const x = await put("kept a, corrected", { intent: "correct", set: { a: "3" } });
      expect(await entry(x, "a")).toEqual([["2026-11-05", null]]);
      await deleteIt();
      expect(await entry(x, "a")).toEqual([["—", "—"]]);
    },
    T,
  );
});

describe("fields judged together", () => {
  beforeEach(() => {
    covered = false;
  });
  const history1 = async () => {
    await put("kept a", on("08", "26", { a: "1" }));
    return put("DEL b", on("15", "26", { b: "2" }));
  };
  const together = { together: [["a", "b"]] };

  it(
    "a kept write of one field of a conflict unit states its days for the other",
    async () => {
      await schema([table("date", together)]);
      const x = await history1();
      await deleteIt();
      expect(await entry(x, "b")).toEqual([["—", "2026-11-26"]]);
    },
    T,
  );

  it(
    "two fields put together after the writes: the unit as it was when they were written",
    async () => {
      await schema([table("date")]);
      const x = await history1();
      await schema([table("date", together)], 1);
      await deleteIt();
      expect(await entry(x, "b")).toEqual([["—", "—"]]);
    },
    T,
  );
});

it(
  "a table by instant: a start of now is the operation's own instant",
  async () => {
    covered = false;
    await schema([table("instant")]);
    await put("kept a", { valid_from: "2026-10-01T00:00:00Z", set: { a: "1" } });
    await put("DEL b", {
      valid_from: "2026-11-09T00:00:00Z",
      valid_to: "2026-11-20T00:00:00Z",
      set: { b: "2" },
    });
    const x = await put("kept a from now", { valid_to: "2026-11-15T00:00:00Z", set: { a: "3" } });
    const before = await entry(x, "a");
    expect(before.flat()).not.toContain("—");
    await deleteIt();
    expect(await entry(x, "a")).toEqual(before);
  },
  T,
);

describe("an item's details: what a conflict's fields were at its merge base", () => {
  beforeEach(() => schema([table("date")]), T);

  /**
   * a from 10-01, 11-10..11-15 and, deleted later, 11-15..11-20; the merge base is after these. The
   * candidate, on a over 11-05..11-28, conflicts with a write after them.
   */
  const previous = async (more?: Record<string, unknown>): Promise<[Any, Any]> => {
    await put("kept a", { valid_from: "2026-10-01", set: { a: "1" } });
    if (more !== undefined) await put("kept too", more);
    await put("kept a to the 15th", on("10", "15", { a: "3" }));
    await put("DEL a", on("15", "20", { a: "2" }));
    const seen = ver;
    await put("kept a since", on("06", "09", { a: "4" }));
    await put("kept a, seen before", on("05", "28", { a: "9" }), seen);
    const open: Any = await pending(s.store, ctx(), { status: "open" } as never);
    const id = (open.items as Any[]).find((x) => x.type === "conflict").id as string;
    const side = async () => ((await pending(s.store, ctx(), { id })) as Any).previous;
    const before = await side();
    await deleteIt();
    return [before, await side()];
  };
  const cuts = (x: Any): Ends[] => (x.spans as Any[]).map(endsOf);
  const whole = [
    ["2026-11-05", "2026-11-10"],
    ["2026-11-10", "2026-11-15"],
    ["2026-11-15", "2026-11-20"],
    ["2026-11-20", "2026-11-28"],
  ];

  it.each([
    { by: "the deleted write only", more: undefined },
    { by: "a kept write of another field too", more: on("20", "22", { b: "1" }) },
  ])(
    "a day $by states: the two stretches that meet there are one, marked",
    async ({ more }) => {
      const [before, after] = await previous(more);
      expect(cuts(before)).toEqual(whole);
      // 11-15 a kept write of the field states: that cut stays.
      expect(cuts(after)).toEqual([whole[0], whole[1], ["2026-11-15", "2026-11-28"]]);
      expect(after.spans.at(-1).values).toEqual({});
      expect(after.partially_deleted).toBe(true);
      expect(JSON.stringify(after)).not.toContain("2026-11-20");
    },
    T,
  );

  it(
    "a day a kept write of the field states too: the cut stays, the value left out",
    async () => {
      const [before, after] = await previous(on("20", "22", { a: "5" }));
      expect(cuts(after)).toEqual(cuts(before));
      expect(cuts(after)).toContainEqual(["2026-11-15", "2026-11-20"]);
      const taken = (after.spans as Any[]).find((x) => endsOf(x)[0] === "2026-11-15");
      expect(taken.values).toEqual({});
      expect(after.partially_deleted).toBe(true);
    },
    T,
  );
});
