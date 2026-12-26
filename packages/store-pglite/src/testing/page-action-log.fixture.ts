// The log of a tenant whose user writes on the page of an Artifact (09-event-format «A write made
// on a page»), for a version that reads such events and writes none: the sample's maker
// (page-action-sample-make.test.ts) turns ordinary writes into them, by the rules of that section.
//
// A page's op is first written with stand-in evidence: a file reference without an excerpt for each
// part it is to have, its fields pointing to their part. So every judgement, `seq` and field source
// is the kernel's own, and the literal match is `na` as a page's is. The exported log is then
// rewritten: the stand-ins become `page_action` sources holding the op's request, the head gets its
// `origin`, `explicit` goes (a page's fields point to no evidence), and the headers are chained
// again. Fictional data.

import {
  createOpsContext,
  createTenant,
  encode,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { type ExportLine, exportLinesOf, segmentOf } from "./export-file.fixture.ts";

export const TENANT = `tn_${"6".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;
export const ORIGIN = { artifact: `ar_${"5".repeat(16)}`, rev: 12 };
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Part = readonly string[];

/** An op made on the page: what it writes, and which of its fields the person gave or was preset. */
export interface PageOp {
  readonly op: Readonly<Record<string, unknown>>;
  /** Fields that change, by part; a part with none is not stored. */
  readonly mine: Part;
  readonly preset?: Part;
  /** Fields the write finds unchanged, by part. */
  readonly noop?: { readonly mine?: Part; readonly preset?: Part };
}

/** The parts an op stores, in order: the person's, then the preset one. */
const partsOf = (p: PageOp) => {
  const all = [
    { level: "user_stated", set: p.mine, noop: p.noop?.mine ?? [] },
    { level: "agent_inferred", set: p.preset ?? [], noop: p.noop?.preset ?? [] },
  ];
  const changed = all.filter((x) => x.set.length > 0);
  return changed.length > 0 ? changed : all.slice(0, 1);
};

/** What the tests know of the sample: the writes' operation numbers and the rows they made. */
export interface Named {
  readonly op: number;
  readonly row: string;
}

export class PageLog {
  readonly named: Record<string, Named> = {};
  #minute = 0;
  /** The page's operations: their ops, or none for an undo. */
  readonly #pages = new Map<number, readonly PageOp[]>();
  readonly store: TenantStore;
  constructor(store: TenantStore) {
    this.store = store;
  }

  now(): string {
    return new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++this.#minute * 60_000).toISOString();
  }

  ctx() {
    return createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: this.now(),
      confirmation: null,
    });
  }

  #name(name: string, r: Any): Any {
    const t = r.ops[0].target;
    this.named[name] = { op: r.seq, row: t.row ?? t.entity };
    return r;
  }

  /** An ordinary write; its evidence as given. */
  async said(name: string, ops: readonly object[], text: string): Promise<Any> {
    return this.#name(
      name,
      await write(this.store, this.ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops,
      } as never),
    );
  }

  /** A write made on the page. */
  async page(name: string, ops: readonly PageOp[]): Promise<Any> {
    const r: Any = await write(this.store, this.ctx(), {
      sv: 1,
      ops: ops.map((p) => {
        const parts = partsOf(p);
        const by = parts.flatMap((x, k) => x.set.map((f) => [f, [k]]));
        return {
          ...p.op,
          evidence: parts.map((x) => ({
            kind: "file_ref",
            name: x.level,
            mime: "text/plain",
            size: 1,
            sha256: "0".repeat(64),
          })),
          ...(by.length > 0 ? { evidence_by_field: Object.fromEntries(by) } : {}),
        };
      }),
    } as never);
    this.#pages.set(r.seq, ops);
    return this.#name(name, r);
  }

  /** An undo made on the page: no evidence, so its source is the request itself. */
  async pageUndo(name: string, op: object): Promise<Any> {
    const r: Any = await write(this.store, this.ctx(), { sv: 1, ops: [op] } as never);
    this.#pages.set(r.seq, []);
    return this.#name(name, r);
  }

  /** The log so far as an export file, the page's operations in their own shapes. */
  async file(): Promise<string[]> {
    const lines = await this.store.read((tx) => exportLinesOf(tx));
    const opOf = (l: ExportLine) => Number(l.h["op"] ?? l.h["seq"]);
    const nthSource = new Map<number, number>();
    let prev: string | undefined;
    for (const l of lines) {
      const page = this.#pages.get(opOf(l));
      const c = l.c as Record<string, { v: Any; sum: string }>;
      const put = (path: string, v: unknown) => {
        c[path] = { v, sum: encode(v as never).hash };
      };
      if (page !== undefined && l.h["type"] === "write.head") {
        l.h["v"] = 2;
        put("origin", ORIGIN);
        // A date the person left alone is the day of the write.
        for (const p of page) {
          const date = (p.op["set"] as Record<string, unknown> | undefined)?.["date"];
          if (p.preset?.includes("date") && date !== c["ctx"]?.v.today)
            throw new Error(`a preset date of ${date}, written on ${c["ctx"]?.v.today}`);
        }
        page.forEach((p, i) => {
          delete c[`ops/${i}/explicit`];
          this.#sameNoop(c, i, p);
        });
      }
      if (page !== undefined && page.length > 0 && l.h["type"] === "source.recorded") {
        const n = nthSource.get(opOf(l)) ?? 0;
        nthSource.set(opOf(l), n + 1);
        const at = page.flatMap((p, op_index) => partsOf(p).map((part) => ({ p, op_index, part })))[
          n
        ];
        if (at === undefined) throw new Error("more sources than the page's parts");
        l.h["v"] = 2;
        const { set, ...rest } = at.p.op as { set: Record<string, unknown> };
        delete c["file"];
        put("target", {
          source_id: c["target"]?.v.source_id,
          kind: "page_action",
          level: at.part.level,
          op_index: at.op_index,
        });
        put("request", {
          ...rest,
          ...(at.part.set.length > 0
            ? { set: Object.fromEntries(at.part.set.map((f) => [f, set[f]])) }
            : {}),
          ...(at.part.noop.length > 0 ? { noop: at.part.noop } : {}),
        });
      }
      // A page gives no start or end, and such a write has no `valid_sources` (09 «Writes»).
      if (page !== undefined && page.length > 0 && l.h["type"] === "write.base")
        delete c["valid_sources"];
      if (prev !== undefined) l.h["prev_hash"] = prev;
      prev = encode(l.h as never).hash;
    }
    return segmentOf(lines, { tenant: TENANT });
  }

  /** The no-op fields the maker says are those the kernel found. */
  #sameNoop(c: Record<string, { v: Any }>, i: number, p: PageOp): void {
    const found = (c[`ops/${i}/noop`]?.v ?? []).length;
    const said = (p.noop?.mine ?? []).length + (p.noop?.preset ?? []).length;
    if (found !== said) throw new Error(`op ${i}: ${found} fields unchanged, not ${said}`);
  }
}

const field = (name: string, type: string, more: object = {}) => ({
  name,
  type,
  description: name,
  ...more,
});

/** The tenant and its writes. */
export async function pageHistory(store: TenantStore): Promise<PageLog> {
  const log = new PageLog(store);
  await createTenant(store, log.ctx());
  await schemaDraft(store, log.ctx(), {
    document: {
      slot: "health",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "body",
          kind: "base",
          description: "a weight a day",
          time: { type: "event", field: "date" },
          fields: [
            field("date", "date", { required: true }),
            field("weight", "quantity", {
              unit: "kg",
              scale: 1,
              rounding: "half_up",
            }),
            field("source", "text"),
            field("cups", "integer"),
            field("target_cups", "integer"),
            field("note", "text"),
          ],
        },
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [field("goal", "text", { required: true }), field("by", "text")],
        },
      ],
    },
  } as never);
  const kg = (value: string) => ({ value, unit: "kg" });
  const insert = (set: object) => ({ intent: "insert", table: "body", set });
  const on = (intent: string, r: Any, set: object) => ({
    intent,
    table: "body",
    row: r.ops[0].target.row,
    ver: r.ops[0].ver,
    set,
  });

  const undo = (r: Any) => ({
    table: "body",
    row: r.ops[0].target.row,
    ver: r.ops[0].ver,
    revert: { undo: r.seq },
  });

  await log.said(
    "before",
    [insert({ date: "2026-11-09", weight: kg("73") })],
    "73 kg on 2026-11-09",
  );
  // The specification's example: the date left at its default, `source` a fixed value.
  await log.page("weight", [
    {
      op: insert({ date: "2026-11-10", weight: kg("72.4"), source: "manual" }),
      mine: ["weight"],
      preset: ["date", "source"],
    },
  ]);
  // The person's value and a preset one are the same.
  const fives = await log.page("fives", [
    {
      op: insert({ date: "2026-11-10", cups: "5", target_cups: "5" }),
      mine: ["cups"],
      preset: ["date", "target_cups"],
    },
  ]);
  // The person's part only: a change, a correction, a field cleared.
  const noted = await log.page("noted", [
    { op: on("update", fives, { note: "tired" }), mine: ["note"] },
  ]);
  const fixed = await log.page("fixed", [
    { op: on("correct", noted, { cups: "6" }), mine: ["cups"] },
  ]);
  const cleared = await log.page("cleared", [
    { op: on("correct", fixed, { note: null }), mine: ["note"] },
  ]);
  // One row, two ops: a field added and another corrected, each with its own part.
  await log.page("two ops", [
    { op: on("update", cleared, { weight: kg("72") }), mine: ["weight"] },
    { op: on("correct", cleared, { cups: "7" }), mine: ["cups"] },
  ]);
  // Only preset values: a button that records today.
  const pressed = await log.page("pressed", [
    { op: insert({ date: "2026-11-10", source: "button" }), mine: [], preset: ["date", "source"] },
  ]);
  // Nothing changes, and one field of two does.
  await log.page("unchanged", [
    { op: on("update", pressed, { source: "button" }), mine: [], noop: { mine: ["source"] } },
  ]);
  await log.page("half changed", [
    {
      op: on("update", pressed, { source: "button", note: "late" }),
      mine: ["note"],
      noop: { mine: ["source"] },
    },
  ]);
  // The person's field changes and the preset one does not: no preset part, and its field is named
  // in the head's `noop` only.
  await log.page("preset unchanged", [
    {
      op: on("update", pressed, { source: "button", cups: "2" }),
      mine: ["cups"],
      noop: { preset: ["source"] },
    },
  ]);

  // An entity with stretches of its own, then written on the page: both parts.
  const plan = (set: object, more: object) => ({ table: "plans", set, ...more });
  const p1 = await log.said(
    "plan",
    [plan({ goal: "walk", by: "me" }, { intent: "insert", valid_from: "2026-10-01" })],
    "walk from 2026-10-01, by me",
  );
  const entity = p1.ops[0].target.entity;
  const p2 = await log.said(
    "plan later",
    [
      plan(
        { goal: "run" },
        { intent: "update", entity, ver: p1.ops[0].ver, valid_from: "2026-11-20" },
      ),
    ],
    "run from 2026-11-20",
  );
  await log.page("plan on the page", [
    {
      op: plan({ goal: "swim", by: "page" }, { intent: "update", entity, ver: p2.ops[0].ver }),
      mine: ["goal"],
      preset: ["by"],
    },
  ]);

  // Awaiting confirmation: the page gives back the value before today's change, which would then
  // be no change.
  const g1 = await log.said(
    "steady",
    [plan({ goal: "climb" }, { intent: "insert", valid_from: "2026-10-01" })],
    "climb from 2026-10-01",
  );
  const other = { intent: "update", entity: g1.ops[0].target.entity };
  const g2 = await log.said(
    "steady until today",
    [plan({ goal: "jog" }, { ...other, ver: g1.ops[0].ver, valid_from: "2026-11-10" })],
    "jog from 2026-11-10",
  );
  await log.page("awaiting", [
    {
      op: plan({ goal: "climb", by: "page" }, { ...other, ver: g2.ops[0].ver }),
      mine: ["goal"],
      preset: ["by"],
    },
  ]);

  // A candidate of a conflict: the page still showed the version before another write.
  const c1 = await log.said(
    "contested",
    [insert({ date: "2026-11-13", cups: "1" })],
    "1 cup, 2026-11-13",
  );
  await log.said("contested since", [on("correct", c1, { cups: "2" })], "2 cups");
  await log.page("candidate", [{ op: on("correct", c1, { cups: "3" }), mine: ["cups"] }]);

  // The page's value changed by an ordinary write, and that write undone: the page's value again.
  const w1 = await log.page("written back", [
    {
      op: insert({ date: "2026-11-10", cups: "4", source: "manual" }),
      mine: ["cups"],
      preset: ["date", "source"],
    },
  ]);
  const w2 = await log.said("changed after", [on("correct", w1, { cups: "8" })], "8 cups");
  await log.said("undone", [undo(w2)], "take that back");

  // The page's value given again with evidence: a corroboration.
  const k1 = await log.page("corroborated", [
    {
      op: insert({ date: "2026-11-10", note: "slept well" }),
      mine: ["note"],
      preset: ["date"],
    },
  ]);
  await write(store, log.ctx(), {
    sv: 1,
    evidence: [{ kind: "agent_note", text: "slept well" }],
    ops: [{ ...on("update", k1, { note: "slept well" }), evidence_by_field: { note: [0] } }],
  } as never);

  // A change made on the page, undone on the page.
  const u0 = await log.said(
    "to change",
    [insert({ date: "2026-11-16", cups: "9" })],
    "9 cups on 2026-11-16",
  );
  const u1 = await log.page("to undo", [{ op: on("correct", u0, { cups: "10" }), mine: ["cups"] }]);
  await log.pageUndo("undone on the page", undo(u1));
  await log.said(
    "after",
    [insert({ date: "2026-11-17", weight: kg("71") })],
    "71 kg on 2026-11-17",
  );
  return log;
}
