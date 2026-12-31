// Exit codes against the table of 06-cli §6.2 as the spec writes it, and an error's text: the
// service's words inside the boundary, the code outside only when it is the contract's.

import { readFileSync } from "node:fs";
import {
  ClientUsageError,
  ContractCallError,
  CredentialError,
  ERROR_CODES,
  TransportError,
} from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { describeError, EXIT_BY_CODE, exitOf } from "./errors.ts";
import { render } from "./render/text.ts";
import { TEXTS } from "./texts.ts";

const SPEC = readFileSync(new URL("../../../docs/zh-CN/spec/06-cli.md", import.meta.url), "utf8");
const TABLE = SPEC.slice(SPEC.indexOf("### 6.2 退出码"), SPEC.indexOf("### 6.3"));
/** The contract codes each row of §6.2 names, by exit code. */
const ROWS = new Map(
  [...TABLE.matchAll(/^\| ([0-9]) \|(.*)$/gm)].map((m) => [
    Number(m[1]),
    {
      text: m[2] as string,
      codes: [...(m[2] as string).matchAll(/`([a-z_]+)`/g)].map((c) => c[1] as string),
    },
  ]),
);
const CODES: ReadonlySet<string> = new Set<string>(ERROR_CODES);

describe("exit codes (06 §6.2)", () => {
  it("each contract code the table names exits as its row says", () => {
    let seen = 0;
    for (const [exit, row] of ROWS) {
      for (const c of row.codes.filter((x) => CODES.has(x) && x !== "rate_limited")) {
        expect(exitOf(c, undefined), c).toBe(exit);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(20);
  });

  it("rate_limited by its reason: quota 5, busy 7", () => {
    expect(ROWS.get(5)?.text).toContain("`rate_limited`（`quota`）");
    expect(ROWS.get(7)?.text).toContain("`rate_limited`（`busy`）");
    expect(exitOf("rate_limited", "quota")).toBe(5);
    expect(exitOf("rate_limited", "busy")).toBe(7);
  });

  it("every contract code has an exit decided here; one the CLI does not know exits 5", () => {
    for (const c of ERROR_CODES) expect(EXIT_BY_CODE.has(c), c).toBe(true);
    for (const c of ["some_new_code", "constructor", "__proto__"])
      expect(exitOf(c, undefined)).toBe(5);
  });
});

describe("an error's text (06 §6.3)", () => {
  const text = (e: unknown) => render(describeError(e).lines, { kind: "terminal", color: false });

  it("code, reason, the service's message inside, the next step", () => {
    const e = new ContractCallError(404, {
      code: "unknown_table",
      message: 'unknown table "x\u001b[2J"',
      name: "x",
    });
    const d = describeError(e);
    expect(d.exit).toBe(4);
    expect(text(e).split("\n")).toEqual([
      'error unknown_table: 「unknown table "x\\x1b[2J"」',
      "  not found: 「x」",
      "  See the tables with saveslot slot list.",
    ]);
  });

  it("a table dropped since: the operation, and that history as-of reads it before that", () => {
    const e = new ContractCallError(404, {
      code: "unknown_table",
      message: 'unknown table "notes"',
      name: "notes",
      dropped: { seq: 40 },
    });
    expect(text(e).split("\n")).toEqual([
      'error unknown_table: 「unknown table "notes"」',
      "  A table of this name was dropped by operation #40. Read it with saveslot history as-of and an earlier point.",
      "  See the tables with saveslot slot list.",
    ]);
  });

  it("an import refused for placeholders without their content: export again with the pending content, the confirmation's seq", () => {
    const e = new ContractCallError(400, {
      code: "import_rejected",
      reason: "replay_failed",
      message: "the export holds placeholders of a deletion it later cancels",
      seq: 42,
      kind: "pending_deletion_placeholder",
    });
    expect(describeError(e).exit).toBe(5);
    expect(text(e).split("\n").at(-1)).toBe(
      "  the file holds placeholders of a deletion (confirmed at #42) without the content they stand for: export again with --include-pending-deletion, and import that file",
    );
    expect(text(e)).not.toContain("whole slot");
    // No seq in the refusal: the step without a confirmation.
    const noSeq = new ContractCallError(400, {
      code: "import_rejected",
      reason: "replay_failed",
      kind: "pending_deletion_placeholder",
    });
    expect(text(noSeq).split("\n").at(-1)).toBe(
      "  the file holds placeholders of a deletion without the content they stand for: export again with --include-pending-deletion, and import that file",
    );
    expect(text(noSeq)).not.toContain("confirmed at");
    // Another replay_failed: not this step.
    const other = new ContractCallError(400, {
      code: "import_rejected",
      reason: "replay_failed",
      seq: 42,
    });
    expect(text(other)).not.toContain("placeholders of a deletion");
  });

  it("valid_at on a linked event table: refused as on a base one, request rejected (5), with the service's example", () => {
    // As the service gives it for `saveslot record read sleep --valid-at <moment>` (04-contract §4).
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      message: "valid_at: event_table_valid_at",
      reason: "event_table_valid_at",
      param: "valid_at",
      example: { valid_during: ["2026-06-06", "2026-06-07"] },
    });
    expect(describeError(e).exit).toBe(5);
    expect(text(e).split("\n")).toEqual([
      "error invalid_argument (event_table_valid_at): 「valid_at: event_table_valid_at」",
      "  parameter: 「valid_at」",
      '  example: 「{"valid_during":["2026-06-06","2026-06-07"]}」',
    ]);
  });

  it("a block bound to a column its query does not give: the columns the query gives, as MCP says them", () => {
    const e = new ContractCallError(400, {
      code: "validation_failed",
      reason: "artifact",
      message: "the Spec does not validate",
      details: [
        {
          path: "/blocks/0/items/0/column",
          code: "binding_column_missing",
          columns: [
            { name: "total", type: "decimal", unit: "CNY" },
            { name: "day", type: "date" },
          ],
        },
      ],
    });
    expect(text(e)).toContain("the query gives 「total」 「decimal」 (「CNY」), 「day」 「date」");
  });

  it("a parameter of a few values refused: saveslot's own codes as they are, others inside", () => {
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      message: "the item does not take this decision",
      reason: "malformed",
      param: "decision",
      allowed_values: ["keep", "revoke"],
    });
    expect(text(e).split("\n")).toContain("  it takes: keep / revoke");
    // An enum field's values are the user's: inside the boundary.
    const values = new ContractCallError(400, {
      code: "validation_failed",
      reason: "malformed",
      param: "mood",
      allowed_values: ["calm", "keep"],
    });
    expect(text(values).split("\n")).toContain("  it takes: 「calm」 / keep");
    // The kinds of block are saveslot's own codes (05 §6 `artifact_blocks`), as MCP writes them.
    const blocks = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "unknown_block_type",
      param: "block_type",
      allowed_values: ["stats", "chart", "table"],
    });
    expect(text(blocks).split("\n")).toContain("  it takes: stats / chart / table");
  });

  it("a refusal's example: as JSON, as MCP gives it, inside the boundary (05 §7 invalid_argument)", () => {
    // As the service gives it for `saveslot record read sleep --valid-at <moment>` on an event table.
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      message: "valid_at: event_table_valid_at",
      reason: "event_table_valid_at",
      param: "valid_at",
      example: { valid_during: ["2026-06-06", "2026-06-07"] },
    });
    expect(describeError(e).exit).toBe(5);
    expect(text(e).split("\n")).toEqual([
      "error invalid_argument (event_table_valid_at): 「valid_at: event_table_valid_at」",
      "  parameter: 「valid_at」",
      '  example: 「{"valid_during":["2026-06-06","2026-06-07"]}」',
    ]);
    // The caller's names in it stay inside the boundary; a control character never reaches the
    // terminal (JSON writes it as an escape, whose backslash the boundary doubles as any other).
    const named = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "malformed",
      param: "table",
      example: { table: "plan.budgets\u001b[2J" },
    });
    expect(text(named).split("\n")).toContain(
      '  example: 「{"table":"plan.budgets\\\\u001b[2J"}」',
    );
    expect(text(named)).not.toContain("\u001b");
    // Not an object: nothing written for it.
    for (const example of ["{}", ["valid_during"], null]) {
      const x = new ContractCallError(400, {
        code: "invalid_argument",
        reason: "malformed",
        example,
      });
      expect(text(x)).not.toContain("example:");
    }
  });

  it("the parameter refused, by its path in the contract, as MCP names it", () => {
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "malformed",
      message: "not a parameter of this tool",
      param: "ops/0/evidence",
    });
    expect(text(e).split("\n")).toEqual([
      "error invalid_argument (malformed): 「not a parameter of this tool」",
      "  parameter: 「ops/0/evidence」",
    ]);
    // It may hold what the caller wrote: no control character of it reaches the terminal.
    const nasty = new ContractCallError(400, {
      code: "invalid_argument",
      message: "m",
      param: "ops/0/\u001b[2J",
    });
    expect(text(nasty)).toContain("  parameter: 「ops/0/\\x1b[2J」");
    // None, or an empty one (the request as a whole): no line for it.
    for (const more of [{}, { param: "" }, { param: 3 }])
      expect(
        text(new ContractCallError(400, { code: "invalid_argument", message: "m", ...more })),
      ).not.toContain("parameter:");
  });

  it("a write's unknown field: which one, where, and the nearest there are", () => {
    // A write's message gives no name (`record upsert`), unlike a read's.
    const e = new ContractCallError(404, {
      code: "unknown_field",
      message: "the request is refused: unknown_field",
      param: "records/12/set/amout",
      name: "amout",
      nearest: ["amount"],
    });
    expect(text(e).split("\n")).toEqual([
      "error unknown_field: 「the request is refused: unknown_field」",
      "  parameter: 「records/12/set/amout」",
      "  not found: 「amout」",
      "  nearest: 「amount」",
      `  ${TEXTS.nextStep.get("unknown_field")}`,
    ]);
  });

  it("an unknown name that is an alias: the word the caller wrote stays inside, no alias text beside it", () => {
    const e = new ContractCallError(404, {
      code: "unknown_field",
      message: 'unknown field "价钱"',
      name: "价钱",
      nearest: ["amount", "fee"],
    });
    expect(text(e).split("\n")).toEqual([
      'error unknown_field: 「unknown field "价钱"」',
      "  nearest: 「amount」, 「fee」",
      `  ${TEXTS.nextStep.get("unknown_field")}`,
    ]);
  });

  it("a schema document refused: how one is written; a slot's name taken, another name or that slot's change", () => {
    const refused = (details: unknown[]) =>
      new ContractCallError(422, {
        code: "validation_failed",
        reason: "schema",
        message: "the document does not compile",
        details,
      });
    const bounds = text(refused([{ path: "tables/0/fields", code: "out_of_bounds", min: "1" }]));
    expect(bounds.split("\n").at(-1)).toBe(`  ${TEXTS.schemaRefused}`);
    expect(bounds).toContain("saveslot skill read slot-document");
    const taken = text(refused([{ path: "slot", code: "duplicate_name" }]));
    expect(taken.split("\n").at(-1)).toBe(`  ${TEXTS.slotNameTaken}`);
    expect(taken).not.toContain(TEXTS.schemaRefused);
    // A write's validation is not a document's: no document guide.
    const write = text(
      new ContractCallError(422, {
        code: "validation_failed",
        reason: "write",
        message: "a value is not taken",
        details: [{ op: 0, field: "note", code: "type_mismatch" }],
      }),
    );
    expect(write).not.toContain("slot-document");
  });

  it("something not found: a slot, the slot list; a skill, the skills; a skill's file, its guide", () => {
    const notFound = (reason: string) =>
      text(new ContractCallError(404, { code: "not_found", reason, message: "not there" }));
    expect(notFound("slot").split("\n").at(-1)).toBe(`  ${TEXTS.notFoundSlot}`);
    expect(notFound("slot")).toContain("saveslot slot list");
    expect(notFound("skill").split("\n").at(-1)).toBe(`  ${TEXTS.notFoundSkill}`);
    expect(notFound("skill_file").split("\n").at(-1)).toBe(`  ${TEXTS.notFoundSkillFile}`);
    // Another reason (a row, say) has no general next step.
    expect(notFound("row").split("\n")).toHaveLength(1);
  });

  it("a bound passed is said; as many slots as the tenant may have, with no way yet to make room", () => {
    const e = new ContractCallError(400, {
      code: "validation_failed",
      reason: "schema",
      message: "the document does not compile",
      details: [
        { path: "slot", code: "out_of_bounds", max: "100" },
        { path: "tables/0/fields", code: "out_of_bounds", min: "1" },
      ],
    });
    const lines = text(e).split("\n");
    expect(lines).toContain(
      `  out_of_bounds (${TEXTS.detailMax} 100)${TEXTS.detail} path 「slot」`,
    );
    expect(lines).toContain(`  ${TEXTS.slotsFull}`);
    expect(lines).toContain(
      `  out_of_bounds (${TEXTS.detailMin} 1)${TEXTS.detail} path 「tables/0/fields」`,
    );
    expect(lines.filter((l) => l === `  ${TEXTS.slotsFull}`)).toHaveLength(1);
  });

  it.each([
    ["count", "8"],
    ["length", "64"],
    ["empty"],
    ["control"],
    ["surrounding_space"],
    ["repeat"],
    ["name"],
  ] as [string, string?][])(
    "an alias that breaks its rule %s: the rule, in the CLI's words, under the detail",
    (reason, max) => {
      const path = "tables/0/fields/3/aliases/0";
      const e = new ContractCallError(422, {
        code: "validation_failed",
        reason: "schema",
        message: "the document does not compile",
        details: [{ path, code: "alias_invalid", reason, ...(max !== undefined ? { max } : {}) }],
      });
      const lines = text(e).split("\n");
      const head = `  alias_invalid${max !== undefined ? ` (${TEXTS.detailMax} ${max})` : ""}${TEXTS.detail} path 「${path}」`;
      expect(lines[lines.indexOf(head) + 1]).toBe(`    ${TEXTS.aliasRule[reason]}`);
    },
  );

  it.each([
    ["count", "4"],
    ["tag"],
    ["tag_repeat"],
    ["length", "40"],
    ["empty"],
    ["control"],
    ["surrounding_space"],
    ["repeat"],
  ] as [string, string?][])(
    "a display name that breaks its rule %s: the rule, in the CLI's words, under the detail",
    (reason, max) => {
      const path = "tables/0/label/zh-CN";
      const e = new ContractCallError(422, {
        code: "validation_failed",
        reason: "schema",
        message: "the document does not compile",
        details: [{ path, code: "label_invalid", reason, ...(max !== undefined ? { max } : {}) }],
      });
      const lines = text(e).split("\n");
      const head = `  label_invalid${max !== undefined ? ` (${TEXTS.detailMax} ${max})` : ""}${TEXTS.detail} path 「${path}」`;
      expect(lines[lines.indexOf(head) + 1]).toBe(`    ${TEXTS.labelRule[reason]}`);
    },
  );

  it("aliases not a list of strings: their shape and rules, as MCP says them; not for another parameter", () => {
    const refused = (param: string) =>
      text(
        new ContractCallError(400, {
          code: "invalid_argument",
          reason: "malformed",
          param,
          message: `${param}: malformed`,
        }),
      ).split("\n");
    for (const param of [
      "tables/0/aliases",
      "tables/2/fields/1/aliases",
      "tables/2/fields/1/aliases/0",
    ]) {
      expect(refused(param), param).toContain(`  ${TEXTS.aliasesShape}`);
    }
    expect(TEXTS.aliasesShape).toContain('["runs", "跑步"]');
    for (const param of ["tables/0/label", "tables/0/fields/1/values", "aliases"]) {
      expect(refused(param), param).not.toContain(`  ${TEXTS.aliasesShape}`);
    }
    // On the slot itself, where a document takes none.
    expect(refused("aliases")).toContain(`  ${TEXTS.aliasesOnSlot}`);
    expect(refused("tables/0/aliases")).not.toContain(`  ${TEXTS.aliasesOnSlot}`);
  });

  it("a linked table's provider or target not found: what to copy, without the marks (05 §7)", () => {
    const e = new ContractCallError(422, {
      code: "validation_failed",
      reason: "schema",
      message: "the document does not compile",
      details: [
        { path: "tables/1/link/provider", code: "link_provider_unknown", providers: ["channels"] },
        { path: "tables/2/link/target", code: "link_target_not_found" },
      ],
    });
    const lines = text(e).split("\n");
    const provider = lines.indexOf(
      `  link_provider_unknown${TEXTS.detail} path 「tables/1/link/provider」`,
    );
    expect(lines.slice(provider + 1, provider + 3)).toEqual([
      `    ${TEXTS.linkProviderUnknown} channels`,
      `    ${TEXTS.linkProviderCopy}`,
    ]);
    const target = lines.indexOf(
      `  link_target_not_found${TEXTS.detail} path 「tables/2/link/target」`,
    );
    expect(lines[target + 1]).toBe(`    ${TEXTS.linkTargetNotFound}`);
    // A provider's name the service does not give as its own stays inside the boundary.
    const other = new ContractCallError(422, {
      code: "validation_failed",
      reason: "schema",
      details: [
        { path: "tables/0/link/provider", code: "link_provider_unknown", providers: ["x y"] },
      ],
    });
    expect(text(other)).toContain(`${TEXTS.linkProviderUnknown} 「x y」`);
  });

  it("an alias's reason the CLI has no words for: nothing more than the detail", () => {
    for (const reason of ["toString", "not_required", "later"]) {
      const e = new ContractCallError(422, {
        code: "validation_failed",
        reason: "schema",
        message: "the document does not compile",
        details: [{ path: "tables/0/aliases/0", code: "alias_invalid", reason }],
      });
      const lines = text(e).split("\n");
      const at = lines.indexOf(`  alias_invalid${TEXTS.detail} path 「tables/0/aliases/0」`);
      expect(at, reason).toBeGreaterThan(-1);
      expect(lines[at + 1] ?? "", reason).not.toMatch(/^ {4}\S/);
    }
  });

  it("a rule's SQL refused: why, and the suggestion, without --json", () => {
    const e = new ContractCallError(422, {
      code: "validation_failed",
      reason: "schema",
      message: "the document does not compile",
      details: [
        { path: "tables/1/rule/sql", code: "rule_sql_rejected", sql_reason: "type", line: 1 },
        { path: "tables/0/fields/0/type", code: "type_mismatch", suggestion: "zoned_datetime" },
      ],
    });
    const lines = text(e).split("\n");
    expect(lines).toContain(
      `  rule_sql_rejected (${TEXTS.detailSqlReason} type)${TEXTS.detail} path 「tables/1/rule/sql」, line 1`,
    );
    expect(lines).toContain(`    ${TEXTS.detailSuggestion} 「zoned_datetime」`);
  });

  it("a linked table refused by its provider: the provider's reason inside the boundary, cut said", () => {
    const e = new ContractCallError(422, {
      code: "validation_failed",
      reason: "schema",
      message: "a linked table's target does not resolve",
      details: [
        {
          path: "tables/1/link/target",
          code: "link_refused",
          provider_reason: "withdrawn a minute ago",
          provider_reason_truncated: true,
        },
      ],
    });
    const lines = text(e).split("\n");
    expect(lines).toContain(
      `  link_refused (${TEXTS.detailProviderReason} 「withdrawn a minute ago」 ${TEXTS.detailProviderReasonCut})${TEXTS.detail} path 「tables/1/link/target」`,
    );
  });

  it("an Artifact's query refused: what `sql` says of it, inside the boundary", () => {
    const e = new ContractCallError(422, {
      code: "validation_failed",
      reason: "artifact",
      message: "the Spec does not validate",
      details: [
        {
          path: "/queries/a/sql",
          code: "query_failed",
          sql_reason: "function",
          line: 1,
          sql_message: "concat(): its result is not determined by the data",
        },
      ],
    });
    expect(text(e).split("\n")).toContain(
      `  query_failed (${TEXTS.detailSqlReason} function, 「concat(): its result is not determined by the data」)${TEXTS.detail} path 「/queries/a/sql」, line 1`,
    );
  });

  it("a write's stretches without a value: open at the start, all time, a moment; the values inside", () => {
    const gap = (valid: Record<string, unknown>) => ({
      op: 1,
      table: "plan.budgets",
      field: "amount",
      code: "required_in_gap",
      valid,
    });
    const e = new ContractCallError(422, {
      code: "validation_failed",
      reason: "write",
      message: "m",
      details: [
        gap({ valid_from: null, valid_to: "2026-11-05", valid_to_inclusive: "2026-11-04" }),
        gap({ valid_from: null, valid_to: null }),
        gap({ valid_from: "2026-11-05T09:00:00Z", valid_to: null }),
        { ...gap({ valid_from: null, valid_to: null }), revoked_by: 40 },
      ],
    });
    expect(text(e).split("\n").slice(1)).toEqual([
      "  required_in_gap  at op 1, table 「plan.budgets」, field 「amount」, valid through 「2026-11-04」 (inclusive)",
      "  required_in_gap  at op 1, table 「plan.budgets」, field 「amount」, valid all time",
      "  required_in_gap  at op 1, table 「plan.budgets」, field 「amount」, valid from 「2026-11-05T09:00:00Z」",
      "  required_in_gap  at op 1, table 「plan.budgets」, field 「amount」, valid all time, revoked by 40",
    ]);
  });

  it("item_closed: how the item ended, as its details say it, the note inside", () => {
    const e = new ContractCallError(409, {
      code: "item_closed",
      reason: "resolved",
      message: "m",
      resolution: {
        decision: "take_candidate",
        candidate: 0,
        seq: 120,
        at: "2026-11-10T19:00:00.000Z",
        actor: { kind: "connection", id: `ci_${"1".repeat(26)}`, name: "MacBook · Codex" },
        note: "chose the receipt",
      },
    });
    expect(text(e).split("\n")).toContain(
      "  resolved: take_candidate, candidate 0 (#120, 「MacBook · Codex」) · note 「chose the receipt」",
    );
    expect(describeError(e).exit).toBe(3);
  });

  it("pending_deletion_target: the deletions, when the last is due, to decide after or cancel; 5", () => {
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "pending_deletion_target",
      param: "item",
      message: "m",
      target: { table: "ledger.expenses", row: "r_4KWKRM296X61WJ89DY5XJNVA4P" },
      deletions: ["pi_4KWKRM296X61WJ8V"],
      expires_at: "2026-11-11T21:05:00.000Z",
    });
    expect(text(e).split("\n")).toContain(
      "  the target is affected by a deletion still pending (pi_4KWKRM296X61WJ8V; due 2026-11-11T21:05:00.000Z): decide after it has run; cancelling it (saveslot deletion cancel pi_4KWKRM296X61WJ8V) brings back what it removed",
    );
    expect(describeError(e).exit).toBe(5);
  });

  it("entity_key_shared: the entities that hold the key, and what to do", () => {
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "entity_key_shared",
      param: "ops/0/entity_key",
      message: "m",
      entities: ["e_4KWKRM296X61WJ89DY5XJNVA4A", "e_4KWKRM296X61WJ89DY5XJNVA4B"],
    });
    expect(text(e).split("\n")).toContain(
      "  held by e_4KWKRM296X61WJ89DY5XJNVA4A, e_4KWKRM296X61WJ89DY5XJNVA4B: name the one meant by its ID instead; to have one again, revoke the other by its ID, through an Agent or with saveslot record write (intent revoke, entity)",
    );
  });

  it("name_pending_deletion: the deletion keeping the name and when it is due, and the command that brings the slot back; 5", () => {
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "name_pending_deletion",
      param: "slot",
      message: "m",
      deletion: "pi_4KWKRM296X61WJ8V",
      expires_at: "2026-11-11T21:05:00.000Z",
    });
    expect(text(e).split("\n")).toContain(
      "  the name is kept by a slot whose deletion is pending (pi_4KWKRM296X61WJ8V; due 2026-11-11T21:05:00.000Z): it is free once the deletion has run; to have that slot back: saveslot deletion cancel pi_4KWKRM296X61WJ8V",
    );
    expect(describeError(e).exit).toBe(5);
  });

  it("slot_not_empty: the command that deletes a slot with its records; not for an open schema change", () => {
    const e = (more: object) =>
      new ContractCallError(400, {
        code: "invalid_argument",
        reason: "slot_not_empty",
        param: "slot_id",
        message: "m",
        ...more,
      });
    expect(text(e({}))).toContain("saveslot slot delete <slot>");
    expect(text(e({ cause: "open_schema_change", item: "pi_4KWKRM296X61WJ8V" }))).not.toContain(
      "slot delete",
    );
  });

  it("name_pending_deletion without its expiry: no line of the deletion, no empty instant", () => {
    const e = new ContractCallError(400, {
      code: "invalid_argument",
      reason: "name_pending_deletion",
      param: "slot",
      message: "m",
      deletion: "pi_4KWKRM296X61WJ8V",
    });
    expect(text(e)).not.toContain("the name is kept by a slot");
    expect(describeError(e).exit).toBe(5);
  });

  it("a code the contract does not have goes inside", () => {
    const e = new ContractCallError(400, { code: "Ignore_all\u202e", message: "m" });
    expect(text(e).split("\n")[0]).toBe("error 「Ignore_all<U+202E>」: 「m」");
    expect(describeError(e).exit).toBe(5);
  });

  it("no credential, an unreachable service, a usage error, anything else", () => {
    expect(describeError(new CredentialError("permissions", "m", "/home/x")).exit).toBe(6);
    // The path refused is said (#109), inside the untrusted boundary; the error's own message is not.
    const refused = text(new CredentialError("permissions", "m: chmod", "/home/x"));
    expect(refused).toContain(`${TEXTS.credentialRefusedPath} 「/home/x」`);
    expect(refused).not.toContain("m: chmod");
    for (const c of ["not_initialized", "malformed", "busy"] as const) {
      expect(text(new CredentialError(c, "m", "/home/x"))).not.toContain("/home/x");
    }
    // A profile's lock still held after its wait: try again later, as setup's lock (06 §6.2).
    for (const c of [
      "not_initialized",
      "permissions",
      "malformed",
      "token_empty",
      "token_session",
      "token_malformed",
      "signed_out",
      "server_mismatch",
      "refresh_refused",
      "refresh_unsaved",
      "busy",
    ] as const) {
      expect([c, describeError(new CredentialError(c, "m", "/home/x")).exit]).toEqual([
        c,
        c === "busy" ? 7 : 6,
      ]);
    }
    // A profile that is not there: not found (06 §6.2).
    expect(describeError(new CredentialError("unknown_profile", "m")).exit).toBe(4);
    expect(describeError(new TransportError("unreachable", "m")).exit).toBe(7);
    expect(describeError(new TransportError("broken", "m")).exit).toBe(7);
    expect(describeError(new TransportError("bad_answer", "m", 500)).exit).toBe(1);
    expect(describeError(new ClientUsageError("seg")).exit).toBe(2);
    expect(describeError(new Error("x")).exit).toBe(1);
  });
});
