// The days a write stated are nowhere in the log once every deletion is carried out (09-event-format
// §3.5, §5.9 `results/<k>/existence`: its `deps` are the revokes that left the gaps and the
// contributions that cut them short), on a state table where another deletion was confirmed first.
// Which fields decide where the entity exists differs by table: a required one, a required one with
// a constant for the rows written before it, or any field where none is required. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  exportLog,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const table = (name: string, x: Record<string, unknown>) => ({
  name,
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "x", type: "text", description: "one line", ...x },
    { name: "y", type: "text", description: "another line" },
  ],
});
const TABLES = [
  table("none_required", {}),
  table("one_required", { required: true }),
  table("required_with_constant", {}),
];
/** The last table's field made required, with a constant for the rows written before it was. */
const REQUIRED_LATER = [
  ...TABLES.slice(0, 2),
  table("required_with_constant", { required: true, backfill: { const: "none" } }),
];

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-delete-days-left-");
  scratch = await openReusable("saveslot-delete-days-left-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-days-left-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: TABLES },
  });
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: REQUIRED_LATER },
  });
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const DAYS = { P: ["2026-03-12", "2026-03-16"], Y: ["2026-09-05", "2026-09-15"] } as const;
type Name = keyof typeof DAYS;

/** Every block with one of `days`, as `<event type> <path>`. */
const blocksWith = (days: readonly string[]) =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ type: string; path: string; body: string }>(
        `SELECT e.type, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE c.body IS NOT NULL ORDER BY c.seq, c.path`,
      )
    ).rows
      .filter((r) => days.some((d) => r.body.includes(d)))
      .map((r) => `${r.type} ${r.path}`),
  );
const exported = async () => {
  const lines: string[] = [];
  await exportLog(s.store, ctx(), {}, async (l) => {
    lines.push(typeof l === "string" ? l : JSON.stringify(l));
  });
  return lines.join("\n");
};

/** What P does: a write apart from the first one's stretch, one cut out of it, or a revoke. */
const WHAT: Record<string, { first: string; op: Record<string, unknown>; set?: unknown }> = {
  "a write of the other field before the entity's first day": {
    first: "2026-05-01",
    op: { intent: "update" },
    set: { y: "P" },
  },
  "a write before the entity's first day": { first: "2026-05-01", op: { intent: "update" } },
  "a write inside its stretch": { first: "2026-01-01", op: { intent: "update" } },
  "a revoke inside its stretch": { first: "2026-01-01", op: { intent: "revoke" } },
};

describe.each(TABLES.map((t) => t.name))("%s", (name) => {
  for (const [what, { first, op, set: only }] of Object.entries(WHAT)) {
    // Without the required field, a write where the entity has no value is refused.
    if (only !== undefined && name !== "none_required") continue;
    for (const steps of [
      ["-P", "!P"],
      ["-Y", "-P", "!Y", "!P"],
      ["-Y", "-P", "!P", "!Y"],
      ["-P", "-Y", "!P", "!Y"],
      ["-Y", "+Y", "-P", "!P"],
      ["-P", "+P", "-Y", "-P", "!Y", "!P"],
    ])
      it(
        `${what}: ${steps.join(" ")}`,
        async () => {
          const words = (x: string, o: Record<string, unknown>) =>
            write(s.store, ctx(), {
              sv: 2,
              evidence: [{ kind: "user_message", text: `${x}-WORDS` }],
              idempotency_key: `k-${++n}`,
              ops: [{ table: name, ...o }],
            }) as Promise<Any>;
          const a = await words("A", { intent: "insert", valid_from: first, set: { x: "a" } });
          const entity = a.ops[0].target.entity as string;
          let ver = a.ops[0].ver;
          for (const x of ["P", "Y"] as const) {
            const [valid_from, valid_to] = DAYS[x];
            const o = x === "P" ? op : { intent: "update" };
            const set =
              o["intent"] === "revoke"
                ? {}
                : { set: x === "P" && only !== undefined ? only : { x, y: x } };
            const r = await words(x, { ...o, ...set, entity, ver, valid_from, valid_to });
            ver = r.ops[0].ver ?? ver;
          }
          expect(await blocksWith(DAYS.P)).not.toEqual([]);
          const ids: Record<string, string> = {};
          const out = new Set<Name>();
          for (const step of steps) {
            const x = step[1] as Name;
            const id = ids[x] as string;
            if (step[0] === "-") {
              const source = await s.store.read(
                async (tx) =>
                  (
                    await tx.query<{ source_id: string }>(
                      `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
                       WHERE c.path = 'text' AND c.body LIKE $1`,
                      [`%${x}-WORDS%`],
                    )
                  ).rows[0]?.source_id as string,
              );
              const { binding } = await previewDeletion(s.store, { sources: [source] });
              const d = (await confirmDeletion(s.store, anchor, ctx(), {
                binding,
                handle: `dc_${++n}`,
              })) as Any;
              ids[x] = d.deletion.id;
            } else if (step[0] === "+") {
              await cancelDeletion(s.store, anchor, ctx() as never, {
                id,
                request: { content: JSON.stringify({ id, decision: "cancel" }) },
              });
            } else {
              await executeDeletion(s.store, anchor, {
                tenant: TENANT as never,
                id,
                now: ctx().now,
              });
              out.add(x);
            }
          }
          const file = await exported();
          for (const x of out)
            expect({
              deleted: x,
              blocks: await blocksWith(DAYS[x]),
              exported: DAYS[x].filter((d) => file.includes(d)),
            }).toEqual({ deleted: x, blocks: [], exported: [] });
        },
        T,
      );
  }
});

type Said = readonly [name: string, op: Record<string, unknown>];
const R = { valid_from: "2026-11-04", valid_to: "2027-09-04" };
/**
 * Writes each op on one entity, the first an insert, every one with the row's `ver` as it is, or as
 * it was after the write `seen`; what each gave.
 */
async function said(name: string, writes: readonly Said[]): Promise<Record<string, Any>> {
  const vers: Record<string, unknown> = {};
  const gave: Record<string, Any> = {};
  let entity: string | undefined;
  let ver: unknown;
  for (const [x, { seen, ...op }] of writes) {
    const r = (await write(s.store, ctx(), {
      sv: 2,
      evidence: [{ kind: "user_message", text: `${x}-WORDS` }],
      idempotency_key: `k-${++n}`,
      ops: [
        {
          table: name,
          intent: "update",
          ...(entity === undefined
            ? {}
            : { entity, ver: seen === undefined ? ver : vers[seen as string] }),
          ...op,
        },
      ],
    } as never)) as Any;
    entity ??= r.ops[0].target.entity as string;
    ver = r.ops[0].ver ?? ver;
    vers[x] = ver;
    gave[x] = { ...r.ops[0], seq: r.seq };
  }
  return gave;
}
/** Confirms the deletion of the words of `x`; gives its ID. */
async function confirm(x: string): Promise<string> {
  const source = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ source_id: string }>(
          `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${x}-WORDS%`],
        )
      ).rows[0]?.source_id as string,
  );
  const { binding } = await previewDeletion(s.store, { sources: [source] });
  const handle = `dc_${++n}`;
  return ((await confirmDeletion(s.store, anchor, ctx(), { binding, handle })) as Any).deletion.id;
}
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
/** The entity's stretches with a value: from, to, `x`, `y`. */
const rowsOf = async (name: string) =>
  (
    (await query(s.store, ctx(), {
      table: name,
      valid_during: ["2024-01-01", null],
    } as never)) as Any
  ).rows
    .map((r: Any) => [r.valid_from, r.valid_to ?? null, r.values.x, r.values.y])
    .sort();
/** Where one of `days` still is, in the log's blocks and in an export; replayed, the same tables. */
async function left(days: readonly string[]) {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
  const file = await exported();
  return { blocks: await blocksWith(days), exported: days.filter((d) => file.includes(d)) };
}

describe.each(["none_required", "one_required"])("%s, an end or a start not given", (name) => {
  // D's `y` has no end given. With A and B deleted the entity begins on C's day when D is judged, so
  // D's `y` stops there though C wrote only `x`: C's day is D's end in the results of A's deletion.
  const DELETED_AB = [
    ["2025-02-13", "2025-04-13", "d", "d"],
    ["2025-04-13", null, "c", null],
  ];
  it.each([[["A", "B", "C"]], [["C", "B", "A"]], [["B", "C", "A"]]])(
    "an end: carried out in the order %j",
    async (order) => {
      await said(name, [
        ["A", { intent: "insert", valid_from: "2025-02-04", set: { x: "a", y: "a" } }],
        ["B", { valid_from: "2025-03-04", set: { x: "b" } }],
        ["C", { valid_from: "2025-04-13", set: { x: "c" } }],
        ["D", { valid_from: "2025-02-13", set: { x: "d", y: "d" } }],
      ]);
      const ids: Record<string, string> = {};
      ids["B"] = await confirm("B");
      ids["A"] = await confirm("A");
      expect(await rowsOf(name)).toEqual(DELETED_AB);
      const first = await confirm("C");
      expect(await rowsOf(name)).toEqual([["2025-02-13", null, "d", "d"]]);
      await cancel(first);
      expect(await rowsOf(name)).toEqual(DELETED_AB);
      ids["C"] = await confirm("C");
      for (const x of order) {
        await carryOut(ids[x] as string);
        expect(await rowsOf(name)).toEqual([["2025-02-13", null, "d", "d"]]);
      }
      expect(await left(["2025-02-04", "2025-03-04", "2025-04-13"])).toEqual({
        blocks: [],
        exported: [],
      });
    },
    T,
  );

  it(
    "a start: a correction with no dates",
    async () => {
      // D corrects `y` over the stretch of today, which with A deleted begins where the entity does,
      // on C's day; E then gives `x` before it, and that day is no boundary any more.
      await said(name, [
        ["A", { intent: "insert", valid_from: "2025-02-04", set: { x: "a", y: "a" } }],
        ["Z", { valid_from: "2025-06-06", set: { x: "z" } }],
        ["C", { valid_from: "2025-04-13", set: { x: "c" } }],
        ["D", { intent: "correct", set: { y: "d" } }],
        ["E", { valid_from: "2025-02-13", set: { x: "e" } }],
      ]);
      const a = await confirm("A");
      expect(await rowsOf(name)).toEqual([
        ["2025-02-13", "2025-04-13", "e", null],
        ["2025-04-13", "2025-06-06", "c", "d"],
        ["2025-06-06", null, "z", "d"],
      ]);
      const c = await confirm("C");
      const now = [
        ["2025-02-13", "2025-06-06", "e", null],
        ["2025-06-06", null, "z", "d"],
      ];
      expect(await rowsOf(name)).toEqual(now);
      await carryOut(a);
      await carryOut(c);
      expect(await rowsOf(name)).toEqual(now);
      expect(await left(["2025-02-04", "2025-04-13"])).toEqual({ blocks: [], exported: [] });
    },
    T,
  );

  // The stretch E would overwrite stops at B's day only by D's own end.
  it(
    "an item's impact entry: the day its stretch ended on",
    async () => {
      await said(name, [
        ["A", { intent: "insert", valid_from: "2025-06-13", set: { x: "a", y: "a" } }],
        ["B", { valid_from: "2025-07-04", set: { x: "b" } }],
        ["D", { valid_from: "2025-03-04", set: { x: "d" } }],
        ["E", { valid_from: "2025-04-22", valid_to: "2025-08-22", set: { x: "e" } }],
      ]);
      const a = await confirm("A");
      const b = await confirm("B");
      await carryOut(a);
      await carryOut(b);
      expect(await left(["2025-06-13", "2025-07-04"])).toEqual({
        blocks: [],
        exported: [],
      });
    },
    T,
  );

  // The stretch in `current` and in `impact` stops at C's day by B's and then D's own end.
  it(
    "an item's current entry: the day its stretch ended on",
    async () => {
      const at = await said(name, [
        ["A", { intent: "insert", valid_from: "2025-02-04", set: { x: "a", y: "a" } }],
        ["B", { valid_from: "2025-03-04", set: { x: "b" } }],
        ["C", { valid_from: "2025-04-13", set: { x: "c" } }],
        ["D", { valid_from: "2025-02-13", set: { x: "d", y: "d" } }],
        ["S", { valid_from: "2025-02-20", valid_to: "2025-05-20", set: { y: "s" }, seen: "A" }],
      ]);
      expect(at["S"]).toMatchObject({ fields: { y: [{ result: "candidate" }] } });
      const ids = [await confirm("B"), await confirm("A"), await confirm("C")];
      for (const id of ids) await carryOut(id);
      expect(await left(["2025-02-04", "2025-03-04", "2025-04-13"])).toEqual({
        blocks: [],
        exported: [],
      });
    },
    T,
  );

  // The stretches P overwrote end on its own first and last day.
  it.each([
    ["as it is", []],
    ["with a revoke before it", [["R", { intent: "revoke", ...R }]]],
  ] as [string, Said[]][])(
    "a write's own acknowledged overwrites, %s",
    async (_, before) => {
      await said(name, [
        ["A", { intent: "insert", valid_from: "2026-09-13", set: { x: "a", y: "a" } }],
        ...before,
        [
          "P",
          {
            valid_from: "2026-08-04",
            valid_to: "2026-11-22",
            set: { x: "p", y: "p" },
            acknowledge: ["overwrite"],
          },
        ],
      ]);
      expect((await blocksWith(["2026-08-04"])).some((b) => b.startsWith("write.base ack/"))).toBe(
        true,
      );
      await carryOut(await confirm("P"));
      expect(await left(["2026-08-04", "2026-11-22"])).toEqual({ blocks: [], exported: [] });
    },
    T,
  );

  // The write-back states no day, and the deletion of A restates it: what the undo was confirmed to
  // overwrite holds nothing of A and stays, with the days of P only, which go with P.
  it(
    "an undo's acknowledged overwrites: kept when another write is deleted",
    async () => {
      const at = await said(name, [
        [
          "A",
          {
            intent: "insert",
            valid_from: "2025-02-22",
            valid_to: "2025-06-04",
            set: { x: "a", y: "a" },
          },
        ],
        ["B", { valid_from: "2025-02-04", set: { x: "b", y: "b" }, seen: "A" }],
        [
          "P",
          {
            valid_from: "2025-07-04",
            valid_to: "2025-08-13",
            set: { x: "p", y: "p" },
            acknowledge: ["overwrite"],
          },
        ],
      ]);
      await said(name, [
        [
          "U",
          {
            entity: at["A"].target.entity,
            ver: at["P"].ver,
            revert: { undo: at["P"].seq },
            acknowledge: ["overwrite"],
          },
        ],
      ]);
      const acks = async () =>
        s.store.read(async (tx) =>
          (
            await tx.query<{ body: string }>(
              `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
               WHERE c.path LIKE 'ack/%' AND c.body IS NOT NULL
                 AND c.seq = (SELECT max(seq) FROM log_events WHERE type = 'write.base')
               ORDER BY c.path`,
            )
          ).rows.map((r) => r.body),
        );
      const undo = await acks();
      expect(undo).not.toEqual([]);
      await carryOut(await confirm("A"));
      expect(await acks()).toEqual(undo);
      expect(await left(["2025-02-22", "2025-06-04"])).toEqual({ blocks: [], exported: [] });
    },
    T,
  );

  // An undo of a revoke gives nothing back under Y, so what it leaves of `x` without a value stops
  // at Y's day, though no contribution on `x` ends there: the refreshed item of E names Y.
  // Y is refused where a required field leaves the entity without a value.
  it.runIf(name === "none_required")(
    "an item's impact entry: a gap that stops where another field's write begins",
    async () => {
      const at = await said(name, [
        ["A", { intent: "insert", valid_from: "2025-07-04", set: { x: "a", y: "a" } }],
        ["R", { intent: "revoke", valid_from: "2025-01-04" }],
        ["Y", { valid_from: "2025-02-13", valid_to: "2025-02-22", set: { y: "y" } }],
        ["C", { valid_from: "2025-04-13", set: { x: "c" } }],
        ["E", { valid_from: "2025-02-04", valid_to: "2025-06-22", set: { x: "e" } }],
      ]);
      await said(name, [
        [
          "U",
          {
            entity: at["A"].target.entity,
            ver: at["E"].ver,
            revert: { undo: at["R"].seq },
          },
        ],
      ]);
      expect(await blocksWith(["2025-02-13"])).toContain("item.refreshed impact/0");
      await carryOut(await confirm("Y"));
      expect(await left(["2025-02-13", "2025-02-22"])).toEqual({ blocks: [], exported: [] });
    },
    T,
  );
});

// Write 2's last day is where the undo's write-back stops once the deletion of write 1 restates
// write 3: the write-back names write 3, and write 3 names write 2 (09 §3.5 rule 1).
describe.each(["none_required", "one_required"])("%s, a day two contributions away", (name) => {
  const x = { x: "a", y: "a" };
  const revoke: Said = [
    "R",
    { intent: "revoke", valid_from: "2025-04-13", valid_to: "2025-07-22" },
  ];
  describe.each([
    ["an undo awaiting confirmation", []],
    ["an undo applied at once", [revoke]],
  ] as [string, Said[]][])("%s", (_, between) => {
    it.each(["-A -B !A !B", "-A -B !B !A", "-B -A !A !B", "-A -B +A !B", "-A -B +B -B !B !A"])(
      "%s",
      async (steps) => {
        const gave = await said(name, [
          ["A", { intent: "insert", valid_from: "2025-03-22", set: x }],
          ["B", { valid_from: "2025-02-04", valid_to: "2025-09-13", set: { x: "b" } }],
          ["C", { valid_from: "2025-04-22", set: { y: "c" } }],
          ...between,
        ]);
        await said(name, [
          [
            "U",
            {
              entity: gave["A"].target.entity,
              ver: gave[between.length > 0 ? "R" : "C"].ver,
              revert: { undo: gave["C"].seq },
            },
          ],
        ]);
        const ids: Record<string, string> = {};
        for (const step of steps.split(" ")) {
          const y = step[1] as string;
          if (step[0] === "-") ids[y] = await confirm(y);
          else if (step[0] === "!") await carryOut(ids[y] as string);
          else if (y === "A" && name === "one_required" && between.length === 0) {
            // With a required field the first deletion closed the undo's item, which the second one
            // lists: the first is not cancelled before the second is.
            await expect(cancel(ids[y] as string)).rejects.toMatchObject({
              code: "internal",
              detail: { reason: "not_implemented" },
            });
            return;
          } else await cancel(ids[y] as string);
        }
        expect(await left(["2025-02-04", "2025-09-13"])).toEqual({ blocks: [], exported: [] });
      },
      T,
    );
  });
});

// The first deletion gives an item's entries again, the second closes the item, the third lists the
// entries: the second is not cancelled before the third is, and the refusal names the third.
describe("an item given again, then closed, then listed", () => {
  const set = (v: string) => ({ x: v, y: v });
  it.each([
    [
      "none_required",
      [
        ["A", { intent: "insert", valid_from: "2025-04-22", set: set("a") }],
        ["B", { valid_from: "2025-06-22", set: { y: "b" }, acknowledge: ["overwrite"] }],
        ["C", { valid_from: "2025-04-04", set: { x: "c" }, acknowledge: ["overwrite"] }],
        ["D", { valid_from: "2025-01-22", valid_to: "2025-03-22", set: { x: "d" }, seen: "B" }],
      ],
      "A C B",
    ],
    [
      "one_required",
      [
        ["A", { intent: "insert", valid_from: "2025-08-04", set: set("a") }],
        ["B", { valid_from: "2025-04-22", valid_to: "2025-05-13", set: { x: "b" } }],
        ["C", { valid_from: "2025-02-04", set: { x: "c" }, acknowledge: ["overwrite"] }],
      ],
      "B C A",
    ],
  ] as [string, Said[], string][])(
    "%s",
    async (name, writes, order) => {
      const gave = await said(name, writes);
      const last = gave[writes.at(-1)?.[0] as string];
      const undo = {
        entity: gave["A"].target.entity,
        ver: last.ver ?? gave["C"].ver,
        revert: { undo: gave["C"].seq },
      };
      await said(name, [["U", undo]]);
      const [first, second, third] = order.split(" ") as [string, string, string];
      const ids: Record<string, string> = {};
      for (const x of [first, second, third]) ids[x] = await confirm(x);
      const refused = await cancel(ids[second] as string).then(
        () => undefined,
        (e) => e,
      );
      expect(refused).toMatchObject({ code: "internal", detail: { reason: "not_implemented" } });
      expect(JSON.stringify(refused.detail)).toContain(ids[third]);
      await cancel(ids[third] as string);
      await cancel(ids[second] as string);
      await carryOut(ids[first] as string);
      const day = { A: "2025-04-22", B: "2025-04-22" }[first] as string;
      expect(await left([day])).toEqual({ blocks: [], exported: [] });
    },
    T,
  );
});
