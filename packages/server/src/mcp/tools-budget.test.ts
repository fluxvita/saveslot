// The length of the tool list (05-surfaces «Tool descriptions»: "Budget"): counted as the compact
// JSON of `{name, description, input_schema}` with o200k_base, at most 6,570 tokens for the scopes
// the command line issues by default (read, write, schema), 6,870 with a provider of linked tables,
// and 8,150 for every scope (the OAuth default when authorization asks for none), the six Artifact
// tools within it at most 1,000 of their own, each of the three grown by `record_lookup`'s settled
// size; and each tool within its own cap: its size once its text was settled, plus 10%. A tool's
// size is the largest any credential is given, and the list's the largest with a provider of
// linked tables configured or not. When what must be said goes over, something else is
// compressed. The three caps were each grown by `record_lookup`'s 363 tokens, a revision of the
// agent interface decision §8 recorded there (05 §9): one new tool, not existing text grown
// longer, so it is not compressed out of the other tools.

import { NOT_IN_THIS_VERSION } from "@fluxvita/saveslot-contract";
import type { Principal, Scope } from "@fluxvita/saveslot-service";
import { encode } from "gpt-tokenizer/encoding/o200k_base";
import { expect, describe as group, it } from "vitest";
import { describe, type ToolName, toolsFor } from "./tools.ts";

/**
 * `record_lookup`'s size when its text was settled, with a provider of linked tables configured (354
 * without one; the larger is taken): 0.5.0 adds it, and each of the three caps grows by it (05 §9
 * Budget). Not existing text grown longer: one new tool, which saves calls in a read.
 */
const LOOKUP = 363;
/** The most for the default scopes of the command line (05 §9). */
const DEFAULT_MAX = 6_570 + LOOKUP;
/** The default scopes where a provider of linked tables adds its two channel tools. */
const DEFAULT_LINKED_MAX = 6_870 + LOOKUP;
/** Every scope, the OAuth default when authorization asks for none (05 §9). */
const EVERY_MAX = 8_150 + LOOKUP;
/** The six Artifact tools together, with every scope (05 §9 «Budget» of the Artifact tools). */
const ARTIFACT_MAX = 1_000;

/** Each tool's size when its text was settled, in tokens; its cap is 10% more. */
const SETTLED: Record<ToolName, number> = {
  slot_list: 187,
  // 170 when its text was settled; settled again once it laid tables out as a database does and
  // said what `2dp` is (05 §6).
  slot_describe: 189,
  slot_definition: 161,
  record_lookup: LOOKUP,
  record_read: 574,
  record_sql: 302,
  history_show: 300,
  history_as_of: 336,
  history_changes: 347,
  source_find: 301,
  source_get: 140,
  pending_list: 251,
  pending_show: 137,
  // 164 when its text was settled; 168 once whole-slot deletion opened and it took `slot_id`
  // (a new capability, as record_lookup's: one parameter, its words kept short).
  deletion_preview: 168,
  // Settled again with `as`, `evidence_by_field` and `op_evidence` (05 §2): 1,025 before.
  record_write: 1165,
  record_undo: 394,
  record_upsert: 371,
  pending_resolve: 458,
  slot_create: 582,
  // 366 when its text was settled; settled again once it said which changes end deleting by source
  // (05 §9): a caller that confirms its own change has to know before it submits.
  slot_change: 388,
  deletion_apply: 254,
  channel_list: 87,
  channel_tables: 135,
  skill_read: 146,
  artifact_blocks: 100,
  artifact_list: 128,
  artifact_get: 210,
  artifact_create: 192,
  artifact_update: 208,
  artifact_delete: 162,
};

const principal = (scopes: readonly Scope[], scoped: boolean): Principal => ({
  kind: "connection",
  actor: `ci_${"1".repeat(16)}`,
  scopes: [...scopes],
  visibility: scoped ? { kind: "scoped", slots: [] } : { kind: "all" },
});

/** The tools a credential is listed, each with its size in tokens. */
function measured(scopes: readonly Scope[], o: { linked: boolean; scoped?: boolean }) {
  const tools = toolsFor(principal(scopes, o.scoped ?? false), { linked: o.linked });
  const names = new Set(tools.map((t) => t.name));
  return tools.map((t) => {
    const d = describe(t, names);
    const json = JSON.stringify({
      name: d.name,
      description: d.description,
      input_schema: d.inputSchema,
    });
    return { name: t.name, tokens: encode(json).length };
  });
}

const total = (xs: readonly { tokens: number }[]) => xs.reduce((n, x) => n + x.tokens, 0);

const DEFAULT: readonly Scope[] = ["saveslot.read", "saveslot.write", "saveslot.schema"];
/** Every scope but saveslot.artifact: without it, none of the six Artifact tools is listed. */
const EVERY: readonly Scope[] = [...DEFAULT, "saveslot.delete"];
const ALL: readonly Scope[] = [...EVERY, "saveslot.artifact"];

group("the tool list's length in tokens (05 §9 Budget)", () => {
  it("counts what it is meant to: a longer text is more tokens", () => {
    const a = encode(JSON.stringify({ name: "x", description: "one", input_schema: {} })).length;
    const b = encode(
      JSON.stringify({ name: "x", description: "one two three", input_schema: {} }),
    ).length;
    expect(b).toBeGreaterThan(a);
  });

  // The command line issues connections to the local service, which has no provider of linked
  // tables: the default scopes are measured without the channel tools, and with them apart.
  it(`the command line's default scopes: at most ${DEFAULT_MAX} tokens, ${DEFAULT_LINKED_MAX} with a provider of linked tables`, () => {
    const n = total(measured(DEFAULT, { linked: false }));
    expect({ tokens: n, over: n > DEFAULT_MAX }).toEqual({ tokens: n, over: false });
    const m = total(measured(DEFAULT, { linked: true }));
    expect({ tokens: m, over: m > DEFAULT_LINKED_MAX }).toEqual({ tokens: m, over: false });
  });

  it(`every scope: at most ${EVERY_MAX} tokens, the Artifact tools included, with a provider of linked tables or not`, () => {
    for (const linked of [false, true]) {
      const n = total(measured(ALL, { linked }));
      expect({ linked, tokens: n, over: n > EVERY_MAX }).toEqual({
        linked,
        tokens: n,
        over: false,
      });
    }
  });

  it(`the six Artifact tools: at most ${ARTIFACT_MAX} tokens together, with every scope`, () => {
    for (const linked of [false, true]) {
      const artifact = measured(ALL, { linked }).filter((x) => x.name.startsWith("artifact_"));
      expect(artifact.map((x) => x.name)).toHaveLength(6);
      const n = total(artifact);
      expect({ linked, tokens: n, over: n > ARTIFACT_MAX }).toEqual({
        linked,
        tokens: n,
        over: false,
      });
    }
    // Not one of them without saveslot.artifact: they take nothing of the other budgets.
    expect(measured(EVERY, { linked: true }).some((x) => x.name.startsWith("artifact_"))).toBe(
      false,
    );
  });

  it("each tool within its own cap, for every set of scopes and either range", () => {
    const scopes: readonly Scope[] = ALL;
    const over: { tool: string; tokens: number; cap: number }[] = [];
    const seen = new Set<string>();
    for (let mask = 0; mask < 1 << scopes.length; mask++) {
      const set = scopes.filter((_, i) => (mask & (1 << i)) !== 0);
      for (const linked of [false, true]) {
        for (const scoped of [false, true]) {
          for (const { name, tokens } of measured(set, { linked, scoped })) {
            seen.add(name);
            const cap = Math.ceil(SETTLED[name] * 1.1);
            if (tokens > cap) over.push({ tool: name, tokens, cap });
          }
        }
      }
    }
    expect(over).toEqual([]);
    // Every tool of this version was measured, and every tool has a cap (one this version does not
    // offer keeps its own, for when it is offered).
    expect([...seen].sort()).toEqual(
      Object.keys(SETTLED)
        .filter((n) => !NOT_IN_THIS_VERSION.has(n as ToolName))
        .sort(),
    );
  });
});
