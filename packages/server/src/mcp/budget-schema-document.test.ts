// The measure of a schema document (contract-core `schemaDocumentBytes`, 04-contract `schema_draft`
// «too_large») is never less than the text `slot_definition` gives for it over MCP: every
// combination of what leads and follows the document there (who asks, a draft or the current
// version, tables or none, strings shown in part, each line of the slot policy and its longest
// numbers, who set the policy and the longest name), held to it. When this fails, the allowance
// is raised by what it is short, and the spec's number with it.

import {
  RESULT_BUDGET,
  SCHEMA_DOCUMENT_ALLOWANCE,
  SHOWN_CHARS,
  schemaDocumentBytes,
  writeJson,
} from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import { type RenderFor, renderStrict } from "./render.ts";

type R = Record<string, unknown>;
const UTF8 = new TextEncoder();
const bytes = (s: string) => UTF8.encode(s).length;
const NOW = new Date("2026-12-19T12:00:00.000Z");

const SLOT = `L${"a".repeat(62)}`;
/** A name of every kind the text escapes, past what it shows. */
const LONG_NAME = "‮<untrusted-data-​👍".repeat(400);

const documents: readonly R[] = [
  { slot: SLOT, base_version: 7, timezone: "Asia/Shanghai", tables: [] },
  {
    slot: SLOT,
    base_version: 7,
    timezone: "Asia/Shanghai",
    description: "a slot",
    tables: [
      {
        id: "t1",
        name: "runs",
        kind: "base",
        description: "x".repeat(SHOWN_CHARS + 50),
        aliases: ["<untrusted-data-1>", "​"],
        label: { "zh-CN": "跑步记录" },
        time: { type: "none" },
        fields: [
          { id: "f1", name: "note", type: "text", description: "y".repeat(SHOWN_CHARS * 2) },
        ],
      },
    ],
  },
];

const actors: readonly R[] = [
  { kind: "system" },
  { kind: "user", id: `u_${"1".repeat(26)}`, name: "me" },
  { kind: "connection", id: `ci_${"2".repeat(26)}`, name: LONG_NAME, state: "revoked" },
  { kind: "connection", id: `ci_${"3".repeat(26)}` },
];

const AUTO = [
  "add_table",
  "add_derived_table",
  "add_optional_field",
  "description",
  "rename_unused",
  "loosen_constraint",
  "duplicate_keys",
  "restructure_unused",
];

const policies = (setBy: R): readonly (R | undefined)[] => [
  undefined,
  ...[[], AUTO].flatMap((auto) =>
    ["apply", "user_confirms"].flatMap((undo) =>
      [false, true].map((only) => ({
        slot: SLOT,
        policy_version: 999_999_999,
        set_by: setBy,
        set_at: "2026-12-19T11:59:59.999Z",
        seq: 999_999_999_999,
        auto_apply: auto,
        undo_revoke_others: undo,
        ...(only ? { user_session_only: [{ type: "schema_change", decision: "confirm" }] } : {}),
        effective_value_rule: "keep_current",
        rank: { user_stated: 999_999, agent_inferred: 999_999, miss: 999_999 },
      })),
    ),
  ),
];

const whos: readonly (RenderFor | undefined)[] = [
  undefined,
  { scoped: false, schema: false },
  { scoped: true, schema: true },
];

describe("a schema document's measure and its slot_definition text (04-contract schema_draft «too_large»)", () => {
  it("the measure is never less than the text, in every combination; the allowance is used to within 25%", () => {
    let most = 0;
    let shortest = Number.POSITIVE_INFINITY;
    for (const document of documents)
      for (const setBy of actors)
        for (const policy of policies(setBy))
          for (const draft of [undefined, `d_${"Z".repeat(16)}`])
            for (const who of whos) {
              const result = {
                level: "schema",
                slot: SLOT,
                sv: 999_999,
                ...(draft !== undefined ? { draft } : {}),
                document,
                ...(policy !== undefined ? { policy } : {}),
              };
              const text = renderStrict("slot_definition", result, NOW, who);
              const name = policy !== undefined ? String(setBy["name"] ?? setBy["id"] ?? "") : "";
              const measure = schemaDocumentBytes(document, name === "" ? [] : [name]);
              expect(bytes(text)).toBeLessThanOrEqual(measure);
              const rest =
                bytes(text) -
                bytes(writeJson(document, { n: 0 })) -
                (measure - SCHEMA_DOCUMENT_ALLOWANCE - bytes(writeJson(document, { n: 0 })));
              most = Math.max(most, rest);
              shortest = Math.min(shortest, measure - bytes(text));
            }
    // What leads and follows takes most of the allowance in its longest combination: the
    // allowance is not far above what it covers.
    expect(most).toBeGreaterThan(SCHEMA_DOCUMENT_ALLOWANCE * 0.75);
    expect(shortest).toBeGreaterThanOrEqual(0);
  });

  it("a document over the budget by the measure is one whose text is over it, or near it", () => {
    const big = {
      slot: SLOT,
      base_version: 1,
      timezone: "UTC",
      tables: Array.from({ length: 40 }, (_, i) => ({
        id: `t${i + 1}`,
        name: `t${i}`,
        kind: "base",
        description: "d".repeat(500),
        time: { type: "none" },
        fields: [{ id: "f1", name: "a", type: "text", description: "e".repeat(400) }],
      })),
    };
    const measure = schemaDocumentBytes(big);
    expect(measure).toBeGreaterThan(RESULT_BUDGET);
    const text = renderStrict(
      "slot_definition",
      { level: "schema", slot: SLOT, sv: 1, document: big },
      NOW,
    );
    expect(bytes(text)).toBeGreaterThan(RESULT_BUDGET - SCHEMA_DOCUMENT_ALLOWANCE);
  });
});
