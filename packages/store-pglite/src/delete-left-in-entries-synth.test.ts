// The rule for entries carried-out deletions left behind (decision record
// residue-in-item-entries-from-carried-out-deletions.md, §3), clause by clause, on histories
// written straight into log_events, log_content and block_deps: shapes the kernel's writes reach
// only through earlier releases. Each log also has a deletion in another slot, so that the report
// runs. Fictional values.
import { entriesLeftBehind } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: test
type Any = any;
let s: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-left-synth-");
}, 120_000);
afterAll(async () => {
  await s?.close();
});
beforeEach(async () => {
  await s.reset();
});

type Ev = { seq: number; type: string; slot?: string; row?: string; blocks: Record<string, Any> };
const CLEARED = (by: number) => ({ __cleared: by });
const ELSEWHERE: Ev = {
  seq: 100,
  type: "deletion.confirmed",
  slot: "elsewhere",
  blocks: { target: { deletion: "pi_else" } },
};
async function put(
  evs: Ev[],
  deps: [number, string, number, string, number][],
  anyDeletion = true,
) {
  await s.store.write(async (tx: Any) => {
    for (const e of anyDeletion ? [...evs, ELSEWHERE] : evs) {
      await tx.query(
        "INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot, target_table, target_row) VALUES ($1, '{}', 'x', $2, 'system', '2026-11-01T00:00:00.000Z', $1, $3, 't1', $4)",
        [e.seq, e.type, e.slot ?? "sl", e.row ?? null],
      );
      for (const [path, b] of Object.entries(e.blocks)) {
        if (b !== null && typeof b === "object" && "__cleared" in b)
          await tx.query(
            "INSERT INTO log_content (seq, path, body, checksum_text, removed_by) VALUES ($1, $2, NULL, NULL, $3)",
            [e.seq, path, b.__cleared],
          );
        else
          await tx.query(
            "INSERT INTO log_content (seq, path, body, checksum_text) VALUES ($1, $2, $3, 'x')",
            [e.seq, path, JSON.stringify(b)],
          );
      }
    }
    let n = 0;
    for (const [seq, path, de, df, dk] of deps)
      await tx.query(
        "INSERT INTO block_deps (seq, path, n, dep_event, dep_field, dep_k, dep_kind) VALUES ($1, $2, $3, $4, $5, $6, 'deps')",
        [seq, path, n++, de, df, dk],
      );
  });
}
const judge = async () => {
  const r = await s.store.read((tx) => entriesLeftBehind(tx));
  const out: Record<string, string> = {};
  for (const x of r.owed) out[`${x.seq} ${x.path}`] = `owed:${x.deletion ?? "-"}`;
  for (const x of r.inconsistent) out[`${x.seq} ${x.path}`] = "inconsistent";
  return out;
};

const IV1 = { from: "2026-10-01", to: "2026-10-05" };
const IV2 = { from: "2026-10-01", to: "2026-10-03" };
const E1 = (f: Any, sp: Any): Ev => ({
  seq: 1,
  type: "write.base",
  row: "r1",
  blocks: {
    target: { table: "t1", entity: "r1" },
    "fields/f1/0": f,
    ...(sp === undefined ? {} : { "span/f1/0": sp }),
  },
});
const G = (seq: number, b: Any): Ev => ({
  seq,
  type: "item.refreshed",
  row: "r1",
  blocks: { target: { item: "pi_item" }, "proposed/0": b },
});
const TOMB = (seq: number, d: string): Ev => ({
  seq,
  type: "deletion.executed",
  blocks: { target: { deletion: d } },
});
const CONF = (seq: number, rest: Any[], rows: string[], slot = "sl"): Ev => ({
  seq,
  type: "deletion.confirmed",
  slot,
  blocks: {
    target: { deletion: `pi_c${seq}` },
    ...Object.fromEntries(rest.map((x, j) => [`restated/${j}`, x])),
    ...Object.fromEntries(
      rows.map((r, j) => [
        `results/${j}/target`,
        { table: "t1", entity: r, outcome: "resegmented" },
      ]),
    ),
  },
});
const F = (v: string) => ({ status: "applied", value: v });
const SP = (iv: Any) => ({ valid: iv, deps: [] });
const B = (v: string, iv?: Any) => ({
  field: "f1",
  value: v,
  ...(iv ? { valid: iv } : {}),
  deps: [{ event: 1, field: "f1", k: 0 }],
});
const R = (extra: Any) => ({ event: 1, field: "f1", k: 0, status: "applied", ...extra });
const D = (g: number): [number, string, number, string, number][] => [
  [g, "proposed/0", 1, "f1", 0],
];

const SWITCHED = (seq: number, field: string): Ev[] => [
  {
    seq,
    type: "schema.compiled",
    blocks: {
      target: { draft_id: `d_${seq}` },
      changes: [{ target: { table: "t1", field }, change: "change_unit" }],
    },
  },
  { seq: seq + 1, type: "schema.switched", blocks: { target: { draft_id: `d_${seq}` } } },
];
const cases: { name: string; evs: Ev[]; deps?: Any; want: Record<string, string> }[] = [
  { name: "kept: own blocks equal", evs: [E1(F("a"), SP(IV1)), G(5, B("a", IV1))], want: {} },
  {
    name: "owed: own value cleared",
    evs: [E1(CLEARED(9), SP(IV1)), G(5, B("a", IV1)), TOMB(9, "pi_d9")],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "owed: own interval cleared",
    evs: [E1(F("a"), CLEARED(9)), G(5, B("a", IV1)), TOMB(9, "pi_d9")],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "attribution: earliest of the two own latest",
    evs: [E1(CLEARED(12), CLEARED(9)), G(5, B("a", IV1)), TOMB(9, "pi_d9"), TOMB(12, "pi_d12")],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "unknowable: cleared restatement naming the row after own",
    evs: [E1(F("a"), SP(IV1)), CONF(2, [CLEARED(9)], ["r1"]), G(5, B("a", IV1)), TOMB(9, "pi_d9")],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "row filter: cleared restatement of another row",
    evs: [E1(F("a"), SP(IV1)), CONF(2, [CLEARED(9)], ["r2"]), G(5, B("a", IV1)), TOMB(9, "pi_d9")],
    want: {},
  },
  {
    name: "slot filter: cleared restatement in another slot naming r1",
    evs: [
      E1(F("a"), SP(IV1)),
      CONF(2, [CLEARED(9)], ["r1"], "other"),
      G(5, B("a", IV1)),
      TOMB(9, "pi_d9"),
    ],
    want: {},
  },
  {
    name: "unknowable after G: not counted",
    evs: [E1(F("a"), SP(IV1)), G(5, B("a", IV1)), CONF(6, [CLEARED(9)], ["r1"]), TOMB(9, "pi_d9")],
    want: {},
  },
  {
    name: "kept: a present restatement equal to B (interval moved)",
    evs: [E1(F("a"), SP(IV1)), CONF(2, [R({ valid: IV2 })], ["r1"]), G(5, B("a", IV2))],
    want: {},
  },
  {
    name: "inconsistent: B copies the older interval",
    evs: [E1(F("a"), SP(IV1)), CONF(2, [R({ valid: IV2 })], ["r1"]), G(5, B("a", IV1))],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "value own (cleared), interval from a restatement: owed by value",
    evs: [
      E1(CLEARED(9), SP(IV1)),
      CONF(2, [R({ valid: IV2 })], ["r1"]),
      G(5, B("a", IV2)),
      TOMB(9, "pi_d9"),
    ],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "own span cleared but not latest (restatement r1 present): kept",
    evs: [
      E1(F("a"), CLEARED(9)),
      CONF(2, [R({ valid: IV2 })], ["r1"]),
      G(5, B("a", IV2)),
      TOMB(9, "pi_d9"),
    ],
    want: {},
  },
  {
    name: "window from the earlier latest: value own(1), interval r(3), cleared rest at 2 naming row",
    evs: [
      E1(F("a"), SP(IV1)),
      CONF(2, [CLEARED(9)], ["r1"]),
      CONF(3, [R({ valid: IV2 })], ["r1"]),
      G(5, B("a", IV2)),
      TOMB(9, "pi_d9"),
    ],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "window: both latest at 3, cleared rest at 2: kept",
    evs: [
      E1(F("a"), SP(IV1)),
      CONF(2, [CLEARED(9)], ["r1"]),
      CONF(3, [R({ value: "b", valid: IV2 })], ["r1"]),
      G(5, B("b", IV2)),
      TOMB(9, "pi_d9"),
    ],
    want: {},
  },
  {
    name: "revert item: carried value restated, own cleared",
    evs: [
      E1(CLEARED(9), CLEARED(9)),
      CONF(2, [R({ value: "b", valid: IV2 })], ["r1"]),
      G(5, B("b", IV2)),
      TOMB(9, "pi_d9"),
    ],
    want: {},
  },
  {
    name: "entry without valid (no span): kept",
    evs: [E1(F("a"), undefined), G(5, B("a"))],
    want: {},
  },
  {
    name: "entry without valid: own cleared, owed",
    evs: [E1(CLEARED(9), undefined), G(5, B("a")), TOMB(9, "pi_d9")],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "own present but differ: inconsistent",
    evs: [E1(F("a"), SP(IV1)), G(5, B("z", IV1))],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "own interval differs: inconsistent",
    evs: [E1(F("a"), SP(IV1)), G(5, B("a", IV2))],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "no statement (no own blocks)",
    evs: [{ seq: 1, type: "write.base", row: "r1", blocks: { target: {} } }, G(5, B("a", IV1))],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "two deps: ignored",
    evs: [E1(CLEARED(9), SP(IV1)), G(5, B("a", IV1)), TOMB(9, "pi_d9")],
    deps: [
      [5, "proposed/0", 1, "f1", 0],
      [5, "proposed/0", 1, "f1", 1],
    ],
    want: {},
  },
  {
    name: "JCS: key order differs in value object",
    evs: [
      E1({ status: "applied", value: { unit: "CNY", value: "5" } }, SP(IV1)),
      G(5, { field: "f1", value: { value: "5", unit: "CNY" }, valid: IV1, deps: [] }),
    ],
    want: {},
  },
  {
    name: "schema switch converting another field, own equal: kept",
    evs: [E1(F("a"), SP(IV1)), { seq: 2, type: "schema.switched", blocks: {} }, G(5, B("a", IV1))],
    want: {},
  },
  {
    name: "schema switch, own value cleared: owed (judged before the switch)",
    evs: [
      E1(CLEARED(9), SP(IV1)),
      { seq: 2, type: "schema.switched", blocks: {} },
      G(5, B("a", IV1)),
      TOMB(9, "pi_d9"),
    ],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "owed and a cleared restatement naming the row: owed (judged before unknowable)",
    evs: [
      E1(CLEARED(9), SP(IV1)),
      CONF(2, [CLEARED(9)], ["r1"]),
      G(5, B("a", IV1)),
      TOMB(9, "pi_d9"),
    ],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "a switch converting I's field, own equal: inconsistent",
    evs: [E1(F("a"), SP(IV1)), ...SWITCHED(2, "f1"), G(5, B("a", IV1))],
    want: { "5 proposed/0": "inconsistent" },
  },
  {
    name: "a switch converting another field, own equal: kept",
    evs: [E1(F("a"), SP(IV1)), ...SWITCHED(2, "f2"), G(5, B("a", IV1))],
    want: {},
  },
  {
    name: "a switch converting I's field, own value cleared: owed",
    evs: [E1(CLEARED(9), SP(IV1)), ...SWITCHED(2, "f1"), G(5, B("a", IV1)), TOMB(9, "pi_d9")],
    want: { "5 proposed/0": "owed:pi_d9" },
  },
  {
    name: "a switch converting I's field after G: kept",
    evs: [E1(F("a"), SP(IV1)), G(5, B("a", IV1)), ...SWITCHED(6, "f1")],
    want: {},
  },
  {
    name: "removed B is not reported",
    evs: [
      E1(CLEARED(9), SP(IV1)),
      { ...G(5, null), blocks: { target: { item: "pi_item" }, "proposed/0": CLEARED(9) } },
      TOMB(9, "pi_d9"),
    ],
    deps: [],
    want: {},
  },
];

for (const c of cases)
  it(c.name, async () => {
    await put(c.evs, c.deps ?? D(5));
    expect(await judge()).toEqual(c.want);
  });

it("a log with no deletion event reports nothing, whatever its entries", async () => {
  await put([E1(F("a"), SP(IV1)), G(5, B("z", IV1))], D(5), false);
  expect(await judge()).toEqual({});
});

it("only reads: the three tables are the same after", async () => {
  await put((cases[4] as (typeof cases)[number]).evs, D(5));
  const snap = () =>
    s.store.read(async (tx) =>
      JSON.stringify(
        await Promise.all(
          ["log_events", "log_content", "block_deps", "read_log"].map(
            async (t) => (await tx.query(`SELECT * FROM ${t} ORDER BY 1, 2`)).rows,
          ),
        ),
      ),
    );
  const before = await snap();
  await judge();
  expect(await snap()).toEqual(before);
});
