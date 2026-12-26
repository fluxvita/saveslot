// Write and resolve receipts as text (05-surfaces §6 `record_write`, `pending_resolve`, §4.3),
// against golden files. The receipts are what a running service gave back (receipts.samples.json,
// taken from a real service): a rounded amount and a moment without a zone, a unit converted, a
// new entity (a moment cut to the day; the keys the table had), local times a change of time
// skips and repeats, a write partly a candidate, one merged into an open item, an undo with a
// part changed since and one with the later writes, a fallback ver and sv with an item
// refreshed, a resolution with a fallback item_ver, a
// take_previous with the writes it undid; on state tables, how each field's interval resolved (an
// unchanged next change, a start taken as now, a correction's stretch, a stretch without a value
// filled, ending or lasting); an applied part merged; evidence no op cites; a clock behind the log;
// the pending_items notice; and premises: declared (one had changed already), restated and cleared,
// rows marked by a change and unmarked by its change back (these four taken through the kernel's
// write path on a real store); and writes by source key, taken the same way: created and unchanged
// in one request, every op unchanged (the request's evidence and an op's own not stored), a replay
// with an op that entered no event, a candidate, a skip on a revoked row; a write on the version
// before a schema change that took effect at once, with its schema_updated notice; a deletion's
// receipt (deletion_apply), and the same handle again; its cancellation (pending_resolve
// `cancel`), and the same cancellation again. Update the golden files with
// `pnpm exec vitest run packages/server/src/mcp/receipts.test.ts -u`.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ToolName } from "./names.ts";
import { renderStrict } from "./render.ts";

type R = Record<string, unknown>;
const SAMPLES = JSON.parse(
  readFileSync(new URL("./receipts.samples.json", import.meta.url), "utf8"),
) as Record<string, { tool: ToolName; result: R }>;

/** A fixed "now", for how long a notice's oldest item has been open. */
const NOW = new Date("2026-11-05T05:00:00Z");
/** The text with the boundary's number, drawn anew for each result, made one fixed value. */
const fixed = (s: string) => s.replace(/untrusted-data-[0-9a-f]{16}/g, "untrusted-data-N");

describe("receipts as text (golden)", () => {
  it.each(Object.keys(SAMPLES))("%s", async (name) => {
    const { tool, result } = SAMPLES[name] as { tool: ToolName; result: R };
    // The renderer, not its JSON fallback: a shape it does not know fails here.
    await expect(`${fixed(renderStrict(tool, result, NOW))}\n`).toMatchFileSnapshot(
      `./__golden__/${name}.txt`,
    );
  });
});

describe("premise_affected in a receipt (05 §6)", () => {
  it("one row each way: the verbs agree; a row under two declarations is listed once", () => {
    const actor = { kind: "user", id: "u_1", name: "u_1" };
    const row = (seq: number) => ({
      target: { table: "ledger.tasks", row: "r_4KWKRM296X61WJ89DY5XJNVA4A" },
      fields: ["title"],
      declared: { seq, actor },
    });
    const text = renderStrict(
      "record_write",
      {
        status: "saved",
        sv: 1,
        seq: 40,
        ops: [],
        derived: [],
        derived_total: 0,
        pending: [],
        superseded: [],
        premise_affected: {
          count: 1,
          matched: 1,
          by_reason: { update: 1 },
          rows: [row(30), row(31)],
        },
      },
      NOW,
    ).split("\n");
    expect(text).toContain(
      '1 row rests on what this change touched and now carries "premise changed": ledger.tasks r_4KWKRM296X61WJ89DY5XJNVA4A',
    );
    expect(text).toContain(
      '1 row rests on premises back to the values declared and no longer carries "premise changed"',
    );
  });
});

describe("a replay some of whose content a deletion took (05 §6 «Replay»)", () => {
  const receipt = (fields: R, more: R = {}): string =>
    renderStrict(
      "record_write",
      {
        status: "pending",
        sv: 1,
        seq: 40,
        ops: [
          {
            target: { table: "money.budgets", entity: "e_4KWKRM296X61WJ89DY5XJNVA4A" },
            intent: "update",
            fields,
          },
        ],
        derived: [],
        derived_total: 0,
        pending: [],
        superseded: [],
        replayed: true,
        omitted: ["deleted_content"],
        ...more,
      },
      NOW,
    );
  const ITEM = "pi_4KWKRM296X61WJ89";
  const open = (type: string, reason: string) => ({
    pending: [{ id: ITEM, type, reason, state: "open" }],
  });

  it("says so once, and that a value left out was deleted, not that there is none", () => {
    const text = receipt({ amount: [{ result: "applied" }] });
    expect(text.match(/may have been deleted since, and is then left out/g)).toHaveLength(1);
    expect(text).toContain("the write itself was recorded");
    expect(text).toContain("(a value deleted since)");
    expect(text).not.toContain("—");
  });

  it("an op with no field result left: they were deleted, not that nothing changed", () => {
    const text = receipt({});
    expect(text).toContain("no field results given; any there were have been deleted since");
    expect(text).not.toContain("no change");
  });

  it("a revoke has no value to miss", () => {
    expect(receipt({ "*": [{ result: "applied" }] })).not.toContain("(a value deleted since)");
  });

  it("a candidate: its item and where to look, no comparison made up", () => {
    const text = receipt(
      { amount: [{ result: "candidate", item: ITEM, after: "1" }] },
      open("conflict", "concurrent_change"),
    );
    expect(text).toContain(`pending_show ${ITEM}`);
    expect(text).not.toMatch(/it had no value|now it is|undefined|To resolve/);
  });

  it("a candidate whose version in effect alone is left out: the values given are shown", () => {
    const text = receipt(
      {
        amount: [
          {
            result: "candidate",
            item: ITEM,
            after: "1",
            effective: "3",
            previous: { seq: 5, exists: true, values: { amount: "2" } },
          },
        ],
      },
      open("conflict", "concurrent_change"),
    );
    const plain = text.replace(/<\/?untrusted-data-[0-9a-f]+>/g, "");
    expect(plain).toContain("it was 2; now it is 3, set. Your value 1 did not take effect");
    expect(plain).not.toMatch(/ver=|undefined/);
  });

  it("a part awaiting confirmation: not asked about as if it changed nothing", () => {
    const text = receipt(
      { amount: [{ result: "awaiting", item: ITEM }] },
      open("awaiting_confirmation", "overwrite"),
    );
    expect(text).toContain("look at it before asking the user");
    expect(text).not.toMatch(/no value|undefined|Once they agree/);
  });

  it("the write itself deleted: only that is said", () => {
    const text = receipt({}, { ops: [], original_deleted: { deletion: ITEM } });
    expect(text).toContain("The original write was deleted");
    expect(text).not.toContain("the write itself was recorded");
  });
});

describe("an undo that a later op of its request left nothing to revert (04-contract-types `status`)", () => {
  const { tool, result } = SAMPLES["write-undo-include-later"] as { tool: ToolName; result: R };
  const ref = (result["pending"] as R[])[0] as R;
  const closed = {
    ...result,
    status: "saved",
    pending: [],
    superseded: [{ item: ref["id"], type: ref["type"], reason: "nothing_to_revert" }],
  };
  it("said closed, with nothing to ask the user", () => {
    // As it is while the item is open.
    expect(renderStrict(tool, result, NOW)).toContain("awaits confirmation");
    // The list of superseded items may be cut to fit: `status` says it then.
    for (const r of [closed, { ...closed, superseded: [] }]) {
      const text = renderStrict(tool, r, NOW);
      expect(text).toMatch(/^Saved · /m);
      expect(text).toContain(
        `Later ops of this request left it nothing to revert, so ${ref["id"]} is closed; nothing is left to decide.`,
      );
      expect(text).not.toMatch(/awaits confirmation|Once they agree|pending_resolve/);
    }
  });
});

describe("record_upsert names its records (05 §6 «Writing by source key»)", () => {
  const of = (name: string) => (SAMPLES[name] as { result: R }).result;
  const text = (tool: ToolName, r: R) => fixed(renderStrict(tool, r, NOW)).split("\n");

  it("a skipped record, and the note of it, by its index in records; record_write keeps op", () => {
    const skipped = of("write-by-key-skipped");
    const upsert = text("record_upsert", skipped);
    expect(upsert).toContain("record 0 skipped: its row was revoked in #24");
    expect(upsert).toContain("Note (external_key_skipped): record 0 skipped; each says why above");
    expect(upsert.join("\n")).not.toMatch(/\bops?\b \d/);
    const write = text("record_write", skipped);
    expect(write).toContain("op 0 skipped: its row was revoked in #24");
    expect(write).toContain("Note (external_key_skipped): op 0 skipped; each says why above");
  });

  it("a record skipped because the one it refers to was: both are records", () => {
    const r = of("write-by-key-skipped");
    const ops = (r["ops"] as R[]).map((o, i) =>
      i === 0 ? { ...o, skip_reason: "ref_skipped", ref_op: 1, revoked_by: undefined } : o,
    );
    expect(text("record_upsert", { ...r, ops })).toContain(
      "record 0 skipped: record 1, which it refers to, was skipped",
    );
  });

  it("a replayed record that entered no event", () => {
    expect(text("record_upsert", of("write-by-key-replay"))).toContain(
      "record 0: unchanged or skipped then; its details were not recorded",
    );
  });

  it("a note told once for several records, and the notes' own sentences", () => {
    const r = {
      ...of("write-by-key-skipped"),
      warnings: [
        {
          code: "unit_converted",
          op: 0,
          field: "distance",
          from: { value: 1, unit: "km" },
          to: { value: 1000, unit: "m" },
        },
        {
          code: "unit_converted",
          op: 3,
          field: "distance",
          from: { value: 2, unit: "km" },
          to: { value: 2000, unit: "m" },
        },
        { code: "evidence_not_stored", evidence: [], op_evidence: [{ op: 1, evidence: [0] }] },
        { code: "evidence_not_stored", evidence: [], op_evidence: [{ op: 1, evidence: [0] }] },
        { code: "multi_segment_unmapped", op: 2, fields: ["distance"] },
        { code: "evidence_unreferenced", evidence: [1] },
      ],
    };
    const upsert = text("record_upsert", r).join("\n");
    expect(upsert).toContain(
      "Note (unit_converted, 2 times, records: 0, 3): distance: converted to the field's unit",
    );
    expect(upsert).toContain(
      "Note (evidence_not_stored, 2 times): evidence not stored, as nothing it backs was recorded: record 1's own segments 0",
    );
    expect(upsert).toContain("distance: this record cites several evidence segments");
    expect(upsert).toContain("give each record only the segments");
    expect(upsert).toContain("evidence segment 1 is cited by no record");
    expect(upsert).not.toMatch(/\bops?\b/);
    const write = text("record_write", r).join("\n");
    expect(write).toContain("Note (unit_converted, 2 times, ops: 0, 3)");
    expect(write).toContain("op 1's own segments 0");
    expect(write).toContain("this op cites several evidence segments");
    expect(write).toContain("is cited by no op");
  });
});
