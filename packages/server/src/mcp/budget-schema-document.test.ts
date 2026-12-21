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
const LONG_NAME = "\u202e<untrusted-data-\u200b👍".repeat(400);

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
        aliases: ["<untrusted-data-1>", "\u200b"],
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
  // Every character escaped at its longest (\u{10FFFF}), past what the policy line shows.
  {
    kind: "connection",
    id: `ci_${"4".repeat(26)}`,
    name: "\u{10FFFF}".repeat(100),
    state: "disabled",
  },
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

/** A name of the longest a `changed` entry has: `table.field`, each at most 63. */
const CHANGED = `${"t".repeat(63)}.${"f".repeat(63)}`;
const ITEM = `pi_${"Z".repeat(26)}`;
/**
 * The notices a schema read may carry (kernel read/notices.ts): about its one slot, at most three
 * (MAX_NOTICES); `schema_updated`, `migration_progress` and `pending_items` once each for a slot,
 * `deletion_overdue` once for each deletion overdue. Each of its longest.
 */
const NOTICE = {
  schema_updated: {
    code: "schema_updated",
    slot: SLOT,
    from: 999_998,
    to: 999_999,
    changed: Array.from({ length: 200 }, () => CHANGED),
  },
  migration_progress: {
    code: "migration_progress",
    slot: SLOT,
    target_sv: 999_999,
    done: 999_999_999,
    total: 999_999_999,
    item: ITEM,
  },
  pending_items: {
    code: "pending_items",
    slot: SLOT,
    count: 999_999,
    oldest_opened_at: "2026-12-19T11:59:59.999Z",
  },
  deletion_overdue: { code: "deletion_overdue", slot: SLOT, item: ITEM },
} as const;
const ONCE = ["schema_updated", "migration_progress", "pending_items"] as const;
/** Every set of at most three: some of the once-a-slot kinds, the rest overdue deletions. */
const noticeSets: readonly (readonly R[] | undefined)[] = [
  undefined,
  ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((mask) => {
    const once = ONCE.filter((_, b) => (mask >> b) & 1).map((k) => NOTICE[k] as R);
    return [0, 1, 2, 3]
      .filter((k) => once.length + k <= 3 && once.length + k > 0)
      .map((k) => [...once, ...Array.from({ length: k }, () => NOTICE.deletion_overdue as R)]);
  }),
];

const DRAFT = `d_${"Z".repeat(16)}`;

const whos: readonly (RenderFor | undefined)[] = [
  undefined,
  { scoped: false, schema: false },
  { scoped: true, schema: true },
];

describe("a schema document's measure and its slot_definition text (04-contract schema_draft «too_large»)", () => {
  it("the measure is never less than the text, in every combination; the allowance is used to within 25%", () => {
    let most = 0;
    let shortest = Number.POSITIVE_INFINITY;
    const render = (
      document: R,
      policy: R | undefined,
      draft: string | undefined,
      who: RenderFor | undefined,
      notices: readonly R[] | undefined,
    ): number => {
      const result = {
        level: "schema",
        slot: SLOT,
        sv: 999_999,
        ...(draft !== undefined ? { draft } : {}),
        document,
        ...(policy !== undefined ? { policy } : {}),
        ...(notices !== undefined ? { notices } : {}),
      };
      const text = bytes(renderStrict("slot_definition", result, NOW, who));
      // The document's alone: whoever set the policy, whatever they are called.
      const measure = schemaDocumentBytes(document);
      expect(text).toBeLessThanOrEqual(measure);
      most = Math.max(most, text - bytes(writeJson(document, { n: 0 })));
      shortest = Math.min(shortest, measure - text);
      return text;
    };
    // The notices are lines of their own after the policy's, whatever else the text holds: each
    // set of them is rendered once with the rest at one combination, and the longest set is then
    // rendered with every combination of the rest (as is none). A product of all of them would
    // render each line of each the same, many times over.
    const [setBy] = actors.slice(2) as [R];
    const base = [documents[1] as R, policies(setBy).at(-1), DRAFT, whos[2]] as const;
    let longest: readonly R[] | undefined;
    let longestBytes = -1;
    for (const notices of noticeSets) {
      const n = render(...base, notices);
      if (n > longestBytes) [longest, longestBytes] = [notices, n];
    }
    for (const document of documents)
      for (const setBy of actors)
        for (const policy of policies(setBy))
          for (const draft of [undefined, DRAFT])
            for (const who of whos)
              for (const notices of [undefined, longest])
                render(document, policy, draft, who, notices);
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
