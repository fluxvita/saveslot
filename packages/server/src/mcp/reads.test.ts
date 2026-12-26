// Reads as text (05-surfaces §6 `pending_list`, `history_show`, `slot_list`,
// `record_read`; §4.1, §4.2), against golden files. The results are what a running service
// gave back (reads.samples.json): the pending list with items open, resolved and superseded; an
// awaiting item with its current values by stretch; conflicts open, resolved, superseded, and on a
// row revoked since; a schema_change item open, and one superseded; a timeline with a resolution and an undo, and one of a state table; a query
// of a state table and of an event table; the catalog's list, and its tables of each kind; a sql
// result with a disputed row among those it read; the catalog's list with no slot, for each kind of
// credential; a deletion preview (`deletion_preview` of source_find), a row deleted whole and
// one kept with a field gone back. Update
// the golden files with `pnpm exec vitest run packages/server/src/mcp/reads.test.ts -u`.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { slotList } from "./instructions.ts";
import type { ToolName } from "./names.ts";
import { type RenderFor, renderError, renderStrict } from "./render.ts";

type R = Record<string, unknown>;
const SAMPLES = JSON.parse(
  readFileSync(new URL("./reads.samples.json", import.meta.url), "utf8"),
) as Record<string, { tool: ToolName; result: R }>;

/** A fixed "now", for how long an item has been open. */
const NOW = new Date("2026-11-18T15:00:00Z");
/** The text with the boundary's number, drawn anew for each result, made one fixed value. */
const fixed = (s: string) => s.replace(/untrusted-data-[0-9a-f]{16}/g, "untrusted-data-N");
const text = (tool: ToolName, result: R) => fixed(renderStrict(tool, result, NOW));
const sample = (name: string) => (SAMPLES[name] as { result: R }).result;

describe("reads as text (golden)", () => {
  it.each(Object.keys(SAMPLES))("%s", async (name) => {
    const { tool, result } = SAMPLES[name] as { tool: ToolName; result: R };
    await expect(`${text(tool, result)}\n`).toMatchFileSnapshot(`./__golden__/${name}.txt`);
  });
});

describe("the catalog's list with no slot: the credential's next step (golden)", () => {
  const empty = { level: "list", total: 0, slots: [] };
  const CREDENTIALS: Readonly<Record<string, RenderFor>> = {
    // The default connection instance: every slot, and saveslot.schema.
    schema: { scoped: false, schema: true },
    "no-schema": { scoped: false, schema: false },
    // Scoped to some slots: with or without saveslot.schema, the same sentence.
    scoped: { scoped: true, schema: true },
  };
  it.each(Object.keys(CREDENTIALS))("%s", async (kind) => {
    const who = CREDENTIALS[kind] as RenderFor;
    const out = fixed(renderStrict("slot_list", empty, NOW, who));
    await expect(`${out}\n`).toMatchFileSnapshot(`./__golden__/catalog-list-empty-${kind}.txt`);
    // The sentence `instructions` has in place of the slot list (05 §9 «Slot list» 4), word for word.
    expect(out).toContain(slotList([], who));
  });

  it("scoped without saveslot.schema: the scoped sentence too", () => {
    const who = { scoped: true, schema: false };
    expect(fixed(renderStrict("slot_list", empty, NOW, who))).toContain(slotList([], who));
  });

  it("a linked table in the list: marked linked and read-only, not base", () => {
    const list = sample("catalog-list");
    const slots = list["slots"] as R[];
    const first = slots[0] as R;
    const linked = {
      table: "sleep",
      kind: "linked",
      description: "nights, from the watch",
      provider: "channels",
    };
    const withLinked = {
      ...list,
      slots: [{ ...first, tables: [...(first["tables"] as R[]), linked] }, ...slots.slice(1)],
    };
    const out = fixed(renderStrict("slot_list", withLinked, NOW));
    expect(out).toContain("  sleep (linked · read-only) ");
    expect(out).not.toContain("sleep (base)");
  });

  it("with slots, the credential changes nothing; with no credential given, the bare fact", () => {
    const list = sample("catalog-list");
    expect(fixed(renderStrict("slot_list", list, NOW, CREDENTIALS["schema"]))).toBe(
      fixed(renderStrict("slot_list", list, NOW)),
    );
    expect(fixed(renderStrict("slot_list", empty, NOW))).toContain("No slots yet.");
  });
});

const ACTOR = { kind: "user", id: "u_YGEAVZA4KGXYZJZ2M8F93HZGJ4", name: "Me" };
const B = "<untrusted-data-N>";
const E = "</untrusted-data-N>";

describe("an item a deletion still pending blocks (05 §6 `pending_list`)", () => {
  const B = "<untrusted-data-N>";
  const blocked = (deletions: string[]) => ({
    ...sample("pending-conflict-blocked"),
    blocked: { reason: "pending_deletion", deletions, expires_at: "2026-11-19T12:40:00.000Z" },
  });
  const last = (r: Record<string, unknown>) => text("pending_list", r).split("\n").at(-1) as string;

  it("which deletions, when due, decide after; cancelling each by name, what it brings back, only if the user asks, and the scope it needs", () => {
    expect(last(blocked(["pi_D3X7T10N0000AAAA"]))).toBe(
      "  No decision for now: its target is affected by a deletion still pending (pi_D3X7T10N0000AAAA; due 2026-11-19T12:40:00.000Z): decide after it has run. Cancelling it (pending_resolve pi_D3X7T10N0000AAAA cancel, which needs saveslot.delete) brings back what it removed: do it only if the user asks.",
    );
    expect(last(blocked(["pi_D3X7T10N0000AAAA", "pi_D3X7T10N0000BBBB"]))).toBe(
      "  No decision for now: its target is affected by deletions still pending (pi_D3X7T10N0000AAAA, pi_D3X7T10N0000BBBB; due at the latest 2026-11-19T12:40:00.000Z): decide after they have all run. Cancelling them (pending_resolve pi_D3X7T10N0000AAAA cancel, pending_resolve pi_D3X7T10N0000BBBB cancel, which need saveslot.delete) brings back what they removed: do it only if the user asks.",
    );
    const refusal = fixed(
      renderError(
        {
          code: "invalid_argument",
          reason: "pending_deletion_target",
          message: "m",
          deletions: ["pi_D3X7T10N0000AAAA"],
          expires_at: "2026-11-19T12:40:00.000Z",
        },
        NOW,
      ),
    );
    expect(refusal).toContain("do it only if the user asks.");
  });

  it("no deletion named (the contract never sends one so): no empty list, no call", () => {
    const line = last(blocked([]));
    expect(line).toBe(
      "  No decision for now: its target is affected by a deletion still pending: decide after it has run.",
    );
    expect(line).not.toContain(B);
  });
});

describe("reads as text: what the samples do not show", () => {
  // 05 §6 `history_as_of`: an empty result with valid_at (state tables only) does not say the
  // entity did not exist; a task's other reads of it are named, to see one of them.
  it("as of a point: empty with valid_at, and a task's other reads", () => {
    const asOf: R = {
      mode: "as_of",
      as_of: { seq: 41, recorded_at: "2026-11-03T13:05:00.000Z" },
      sv: 1,
      timezone: "Asia/Shanghai",
      total: 0,
      rows: [],
    };
    const who: RenderFor = { scoped: false, schema: false, args: { valid_at: "2026-10-15" } };
    const none = fixed(renderStrict("history_as_of", asOf, NOW, who));
    expect(none).not.toContain("It did not exist yet.");
    expect(none).toContain(
      "Nothing recorded then holds <untrusted-data-N>2026-10-15</untrusted-data-N>: the entity had no records yet, or had no value at that moment; read without valid_at to see all its stretches then.",
    );
    expect(text("history_as_of", asOf)).toContain("It did not exist yet.");
    const reads = text("history_as_of", {
      ...asOf,
      other_reads: [
        { read: "rd_8C4MY5TRXJHK2HQ7", seq: 38, at: "2026-11-03T12:40:00.000Z" },
        { read: "rd_9A4MY5TRXJHK2HQ7", seq: 40, at: "2026-11-03T12:58:00.000Z" },
      ],
    });
    expect(reads.split("\n")[1]).toBe(
      "This task read it 2 more times: rd_8C4MY5TRXJHK2HQ7 (#38, 2026-11-03 20:40), rd_9A4MY5TRXJHK2HQ7 (#40, 2026-11-03 20:58); this is the last; to see one of them, give as_of read:rd_8C4MY5TRXJHK2HQ7.",
    );
    // A task label run again and again: the latest three by name, the rest counted, so the text
    // stays the same size however many reads are kept.
    const many = (n: number) =>
      text("history_as_of", {
        ...asOf,
        other_reads: Array.from({ length: n }, (_, i) => ({
          read: `rd_${String(n - i).padStart(16, "0")}`,
          seq: 40 - (i % 40),
          at: "2026-11-03T12:58:00.000Z",
        })),
      });
    expect(many(800).split("\n")[1]).toBe(
      "This task read it 800 more times, the latest: rd_0000000000000800 (#40, 2026-11-03 20:58), rd_0000000000000799 (#39, 2026-11-03 20:58), rd_0000000000000798 (#38, 2026-11-03 20:58); this is the last; to see one of them, give as_of read:rd_0000000000000800.",
    );
    expect(many(800).length).toBe(many(100).length);
    expect(many(3).split("\n")[1]).not.toContain("the latest");
  });

  // 04-contract-types `TombstoneReason`: why a source was removed.
  it("a source removed: when, and why", () => {
    const { text: _, produced: __, ...rest } = sample("sources-get");
    for (const [reason, why] of [
      ["expiry", "its deletion was carried out"],
      ["restore_backfill", "deleted before a backup was restored"],
      ["import_placeholder", "already deleted in the data imported"],
    ] as const) {
      const x = text("source_get", {
        ...rest,
        deletion: { state: "removed", at: "2026-11-15T08:00:00.000Z", reason },
      });
      expect(x, reason).toMatch(new RegExp(`deleted \\([^)]*, ${why}\\)`));
    }
  });
  it("sql: the whole table inside one boundary; a cell's line break, bar and quote written as JSON; null as null", () => {
    const odd = {
      ...sample("sql"),
      marks_summary: undefined,
      notices: undefined,
      rows: [
        ["x | y", "1", "2", 'a\nb "c"'],
        [null, null, "0", "null"],
      ],
    };
    const out = text("record_sql", odd);
    expect(out.split(B).length - 1).toBe(1);
    expect(out.split("\n").slice(1)).toEqual([
      "ledger schema v1 · 2 rows",
      `${B}"category" | "total (km)" | "n" | "tostring"`,
      '"x | y" | "1" | "2" | "a\\u000ab \\"c\\""',
      `null | null | "0" | "null"${E}`,
    ]);
  });

  it("sql: more rows than shown, by max_rows or by the budget: said, with no cursor to page by", () => {
    const base = { ...sample("sql"), notices: undefined };
    const more = { ...base, next_cursor: `cur_abc.${"A".repeat(43)}` };
    const out = text("record_sql", more);
    expect(out).not.toContain("cur_");
    // Without a total, the count is not written as if it were all of them.
    expect(out.split("\n")[1]).toBe("ledger schema v1 · the first 2 rows");
    expect(out.split("\n").at(-1)).toBe(
      "Showing the first 2 rows; there are more. Add conditions or aggregate (max_rows is at most 1,000).",
    );
    const cut = { ...base, truncated: { shown: 2 } };
    // Cut at the budget: said why.
    expect(text("record_sql", cut)).toContain(
      "Showing the first 2 rows (cut at the result limit of 36000 bytes); there are more. Add conditions or aggregate (max_rows is at most 1,000); for the latest first, ORDER BY a time column DESC with a condition on it.",
    );
    // With one, the total.
    const counted = text("record_sql", { ...more, total: 5 });
    expect(counted.split("\n")[1]).toBe("ledger schema v1 · 2 of 5 rows");
    expect(counted.split("\n").at(-1)).toBe(
      "Showing the first 2 of 5 rows. Add conditions or aggregate (max_rows is at most 1,000).",
    );
  });

  it("sql: a row of another length than the columns is no shape the renderer knows", () => {
    expect(() => renderStrict("record_sql", { ...sample("sql"), rows: [["food"]] })).toThrow();
  });

  it("how long an item has been open: minutes, hours, days from 48 hours", () => {
    const list = sample("pending-list");
    const item = (opened_at: string) => ({ ...(list["items"] as R[])[0], opened_at });
    const at = (opened_at: string) =>
      text("pending_list", { ...list, items: [item(opened_at)] })
        .split("\n")
        .find((l) => l.startsWith("pi_"));
    expect(at("2026-11-18T14:15:00Z")).toContain("opened 45 min ago");
    expect(at("2026-11-16T15:30:00Z")).toContain("opened 47 h ago");
    expect(at("2026-11-16T15:00:00Z")).toContain("opened 2 d ago");
  });

  it("items of more than one slot: no slot heads the list", () => {
    const list = sample("pending-list");
    const items = list["items"] as R[];
    const other = { ...items[0], slot: "health", target: { table: "health.runs" } };
    expect(text("pending_list", { ...list, items: [items[0], other] })).toMatch(
      /^\d+ of \d+ pending items$/m,
    );
  });

  it("a conflict of several candidates: take_candidate once for each", () => {
    const detail = sample("pending-conflict-open");
    const first = (detail["candidates"] as R[])[0];
    const two = { ...detail, candidates: [first, { ...first, index: 1, seq: 99 }] };
    const lines = text("pending_list", two).split("\n");
    expect(lines).toContain("    take_candidate candidate=0: put candidate 0 in effect");
    expect(lines).toContain("    take_candidate candidate=1: put candidate 1 in effect");
  });

  it("a stretch without a value; a decision this text does not explain, by its code", () => {
    const detail = sample("pending-awaiting-current");
    const current = { spans: [{ valid_from: "2026-11-03", valid_to: null, values: null }] };
    const lines = text("pending_list", { ...detail, current }).split("\n");
    expect(lines).toContain("  In effect now: from 2026-11-03 no value");
    const conflict = {
      ...sample("pending-conflict-open"),
      decisions: ["keep_effective", "cancel"],
    };
    expect(text("pending_list", conflict).split("\n")).toContain("    cancel");
  });

  it("a via of a shape not known: as written, inside the boundary", () => {
    const tl = sample("history-timeline-via");
    const entries = tl["entries"] as R[];
    const via = { deletion: "pi_0000000000000000", action: "confirm" };
    const t2 = text("history_show", { ...tl, entries: [{ ...entries[0], via }] });
    expect(t2).toContain(`, by ${B}{"deletion":"pi_0000000000000000","action":"confirm"}${E}`);
  });

  it("a field's range, its values, what it refers to; a rule's dependencies", () => {
    const r = sample("catalog-table-state-event");
    const [budgets] = r["tables"] as R[];
    const fields = [
      {
        name: "payee",
        type: "ref",
        description: "who",
        ref: { table: "plan.payees", target: "entity" },
      },
      { name: "level", type: "integer", description: "how", min: "1", max: "x9" },
    ];
    const lines = text("slot_list", { ...r, tables: [{ ...budgets, fields }] }).split("\n");
    expect(lines).toContain(`  payee | ref | refers to plan.payees (entity) | ${B}who${E}`);
    expect(lines).toContain(`  level | integer | ≥ 1, ≤ ${B}x9${E} | ${B}how${E}`);
  });

  it("aliases of a table and of a field are stored text: all inside one boundary, after the description", () => {
    // Without the profile, which follows the aliases (its own cases below).
    const sampled = sample("catalog-table-state-event");
    const r = {
      ...sampled,
      tables: (sampled["tables"] as R[]).map((tb) => ({ ...tb, profile: undefined })),
    };
    const lines = text("slot_list", r).split("\n");
    expect(lines).toContain(
      `Table expenses (base · event, by date) · ${B}one row per expense${E} · aliases: ${B}spending, 花销${E}`,
    );
    expect(lines).toContain(`  note | text | - | ${B}what for${E} · aliases: ${B}memo, 备注${E}`);
    // A table without aliases has no such part; the list gives each alias a boundary of its own.
    expect(lines.filter((l) => l.includes("aliases:"))).toHaveLength(4);
    expect(text("slot_list", sample("catalog-list"))).toContain(
      `expenses (base) ${B}one row per expense${E} · aliases: ${B}spending${E}, ${B}花销${E}`,
    );
    // An alias holding a comma or a double quote is quoted: ["a, b", "c"] is not ["a", "b", "c"].
    const [budgets] = r["tables"] as R[];
    const head = (aliases: string[]) =>
      text("slot_list", { ...r, tables: [{ ...budgets, aliases }] })
        .split("\n")
        .find((l) => l.startsWith("Table budgets ")) as string;
    expect(head(["a, b", "c"])).toContain(` · aliases: ${B}"a, b", c${E}`);
    expect(head(["a", "b", "c"])).toContain(` · aliases: ${B}a, b, c${E}`);
    expect(head(['say "hi"', "d"])).toContain(` · aliases: ${B}"say \\\\"hi\\\\"", d${E}`);
  });

  it("a table's profile: its rows and range; the hint only over the comfortable line, with the lines the result gives", () => {
    const r = sample("catalog-table-state-event");
    const [budgets] = r["tables"] as R[];
    const head = (profile: R | undefined, extra: R = {}) =>
      text("slot_list", {
        ...r,
        tables: [{ ...budgets, aliases: undefined, ...extra, profile }],
      })
        .split("\n")
        .find((l) => l.startsWith("Table budgets ")) as string;
    const lines = { comfortable_rows: 100000, tested_rows: 1000000 };
    // No profile: nothing is said; an empty table: its row count and no range.
    expect(head(undefined)).not.toContain(" rows");
    expect(head({ rows: 0 })).toBe(
      `Table budgets (base · state, by date) · 0 rows · ${B}monthly budget by category${E}`,
    );
    // At the comfortable line nothing; no thousands separators.
    expect(head({ rows: 100000 })).not.toContain("many rows");
    expect(head({ rows: 100000 })).toContain(" · 100000 rows");
    expect(head({ rows: 100001, scale: { level: "large", ...lines } })).toBe(
      `Table budgets (base · state, by date) · 100001 rows · many rows (over 100000): writes and derived-table refreshes on this table are slower than on a small table · ${B}monthly budget by category${E}`,
    );
    expect(head({ rows: 1000001, scale: { level: "beyond_tested", ...lines } })).toContain(
      " · 1000001 rows · beyond the tested range (tested up to 1000000 rows): writes, derived-table refreshes and reads at a past time may be much slower",
    );
    // The lines of the result, not ones of the renderer's.
    expect(
      head({ rows: 7, scale: { level: "large", comfortable_rows: 5, tested_rows: 9 } }),
    ).toContain("(over 5)");
  });

  it("a table's range: an event table's ends; a state table's as the period of 05 §4.1", () => {
    const r = sample("catalog-table-state-event");
    const [budgets, expenses] = r["tables"] as R[];
    const line = (tb: R, from: string, to?: string) =>
      text("slot_list", {
        ...r,
        tables: [
          {
            ...tb,
            aliases: undefined,
            profile: { rows: 2, time_range: { from, ...(to ? { to } : {}) } },
          },
        ],
      })
        .split("\n")
        .find((l) => l.startsWith(`Table ${tb["table"]} `)) as string;
    const head = (tb: R) =>
      `Table ${tb["table"]} (base · ${(tb["time"] as R)["type"]}, by ${(tb["time"] as R)["field"] ?? (tb["time"] as R)["granularity"]}) · 2 rows`;
    const desc = (tb: R) => ` · ${B}${tb["description"]}${E}`;
    // A state table by date: open-ended; ended, the end exclusive written inclusive.
    expect(line(budgets as R, "2026-10-01")).toBe(
      `${head(budgets as R)} · from 2026-10-01${desc(budgets as R)}`,
    );
    expect(line(budgets as R, "2026-10-01", "2026-11-20")).toBe(
      `${head(budgets as R)} · 2026-10-01 to 2026-11-19 (inclusive)${desc(budgets as R)}`,
    );
    // By instant: start and end as written.
    const rooms = { ...(budgets as R), time: { type: "state", granularity: "instant" } };
    expect(line(rooms, "2026-11-01T10:00:00.000Z", "2026-11-02T10:00:00.000Z")).toBe(
      `${head(rooms)} · 2026-11-01T10:00:00.000Z until 2026-11-02T10:00:00.000Z${desc(rooms)}`,
    );
    // An event table: both ends, inclusive; instants as the slot's wall clock (Asia/Shanghai, UTC+8).
    expect(line(expenses as R, "2026-03-02", "2026-11-08")).toBe(
      `${head(expenses as R)} · 2026-03-02 to 2026-11-08${desc(expenses as R)}`,
    );
    expect(line(expenses as R, "2026-11-02T15:30:00.000Z", "2026-11-02T16:30:00.000Z")).toBe(
      `${head(expenses as R)} · 2026-11-02 23:30 to 2026-11-03 00:30${desc(expenses as R)}`,
    );
  });

  it("a query of one entity: its key heads the result", () => {
    const r = sample("query-state");
    const [row] = r["rows"] as R[];
    expect(text("record_read", { ...r, rows: [row], total: 1 }).split("\n")[1]).toMatch(
      new RegExp(`^plan\\.budgets · plan schema v1 · entity category ${B}food${E} · 1 of 1 rows$`),
    );
  });

  it("a schema_change item in the list: its slot, no empty target, its type said once", () => {
    const item = sample("pending-schema-change-open");
    const list = {
      total: 1,
      items: [
        {
          id: item["id"],
          type: "schema_change",
          status: "open",
          slot: "diet",
          reason: "schema_change",
          opened_at: item["opened_at"],
          opened_by: item["opened_by"],
        },
      ],
    };
    const line = text("pending_list", list)
      .split("\n")
      .find((x) => x.startsWith(String(item["id"])));
    expect(line).toMatch(/^pi_\w+ schema_change · slot diet · opened /);
    expect(line).not.toContain("untrusted-data-N></untrusted-data-N");
  });

  it("a draft whose switch a deletion still pending holds up: not confirmable for now, why, both ways on, and reject; not asked for", () => {
    const item = sample("pending-schema-change-open");
    const said =
      "annot be confirmed for now: its switch rebuilds, drops or first refers to a table a deletion still pending affects (pi_D3X7T10N0000AAAA; due 2026-11-19T12:40:00.000Z), and it could not be cancelled after that. Confirm this same draft after it has run. Cancelling it (pending_resolve pi_D3X7T10N0000AAAA cancel, which needs saveslot.delete) brings back what it removed: do it only if the user asks.";
    const blocked = {
      reason: "pending_deletion",
      deletions: ["pi_D3X7T10N0000AAAA"],
      expires_at: "2026-11-19T12:40:00.000Z",
    };
    const shown = text("pending_list", { ...item, decisions: ["reject"], blocked });
    expect(shown).toContain(`  C${said}\n  Choices: reject`);
    expect(shown).not.toMatch(/pending_resolve pi_\w+ confirm/);
    expect(
      fixed(
        renderError(
          {
            code: "invalid_argument",
            message: "m",
            param: "decision",
            ...blocked,
            reason: "pending_deletion_target",
          },
          NOW,
        ),
      ),
    ).toContain(`This draft c${said}`);
    // One that would have applied as it was submitted: to be submitted again.
    expect(
      fixed(
        renderError(
          {
            code: "invalid_argument",
            message: "m",
            param: "document",
            ...blocked,
            reason: "pending_deletion_target",
          },
          NOW,
        ),
      ),
    ).toContain(
      `This change c${said.replace("be confirmed", "be made").replace("Confirm this same draft", "Submit it again")}`,
    );
    const line = text("pending_list", {
      total: 1,
      items: [{ ...item, target: undefined, blocked: true }],
      next_cursor: undefined,
      id: undefined,
    });
    expect(line).toContain(
      "· cannot be confirmed for now: its switch rebuilds, drops or first refers to a table",
    );
    expect(line).not.toContain("decide with");
  });

  it("a draft that ends deleting by source of what tables hold: said in the detail and on the draft's receipt, and as done on the confirmation's", () => {
    const item = sample("pending-schema-change-open");
    const before =
      "Once confirmed, a source that recorded something in runs, sleep until then can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records there: tell the user before confirming; if something is to go, delete it first and wait until that deletion has run.";
    const impact = {
      rows_affected: 0,
      derived_changed: [],
      source_deletion_lost: ["runs", "sleep"],
    };
    expect(text("pending_list", { ...item, impact })).toContain(`\n  ${before}`);
    expect(text("pending_list", item)).not.toContain("can no longer be deleted");
    const confirmed = (schema: object) =>
      text("pending_resolve", {
        id: item["id"],
        type: "schema_change",
        decision: "confirm",
        item_ver: "iv_8VEZWJ3J7BMKMXTV.110.0",
        status: "resolved",
        schema: { switched: true, sv: 3, ...schema },
      });
    expect(confirmed({ source_deletion_lost: ["runs"] })).toContain(
      "A source that recorded something in runs until now can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records already there; records added from now on can be deleted by their source. Tell the user.",
    );
    expect(confirmed({})).not.toContain("can no longer be deleted");
    expect(
      text("slot_change", {
        outcome: "pending",
        slot: "diet",
        draft: item["draft"],
        target_sv: 3,
        document: { base_version: 2 },
        changes: item["changes"],
        impact,
        item: { id: item["id"], item_ver: "iv_8VEZWJ3J7BMKMXTV.110.0" },
      }),
    ).toContain(`\n${before}`);
  });

  it("a schema_change item whose migration failed: the first value that does not convert, by name, never the value", () => {
    const item = sample("pending-schema-change-open");
    const row = `r_${"7".repeat(26)}`;
    const failed = text("pending_list", {
      ...item,
      migration: {
        target_sv: 2,
        state: "failed",
        item: item["id"],
        failure: { table: "runs", field: "distance", row, reason: "out_of_range" },
      },
    });
    expect(failed).toContain(
      `  The migration to schema v2 failed; the slot stays as it is. runs.distance in row ${row} does not convert: out of the new field's range (the first such value as of now).`,
    );
    expect(
      text("pending_list", { ...item, migration: { target_sv: 2, state: "failed" } }),
    ).toContain("  The migration to schema v2 failed; the slot stays as it is.");
    expect(text("pending_list", item)).not.toContain("migration to schema");
  });

  void ACTOR;
});

describe("catalog, level schema: how to change the schema, for a credential that can (#375)", () => {
  const result = {
    level: "schema",
    slot: "ledger",
    sv: 3,
    document: { slot: "ledger", base_version: 3, tables: [] },
  } as unknown as R;
  const SENTENCE = "To change the schema, edit this document and submit it without the tags.";
  it("with saveslot.schema: the lead says it", () => {
    expect(
      fixed(renderStrict("slot_list", result, NOW, { scoped: false, schema: true })),
    ).toContain(SENTENCE);
  });
  it("without it, or with no credential given: not said, nor what dropping a table does", () => {
    // slot_definition is listed only with saveslot.schema, but a credential without it may call it
    // by name (05 §1): it gets the document and no hint to change it.
    const withTable = {
      ...result,
      document: { slot: "ledger", base_version: 3, tables: [{ name: "expenses" }] },
    } as unknown as R;
    for (const who of [{ scoped: false, schema: false }, undefined]) {
      const text = fixed(renderStrict("slot_list", withTable, NOW, who));
      expect(text).not.toContain(SENTENCE);
      expect(text).not.toContain("drop_tables");
    }
    expect(
      fixed(renderStrict("slot_list", withTable, NOW, { scoped: false, schema: true })),
    ).toContain("drop_tables");
  });
});
