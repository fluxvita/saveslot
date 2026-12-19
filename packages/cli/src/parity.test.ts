// The same contract result, rendered by MCP (packages/server/src/mcp/render.ts) and by the command
// line (./render/*), says the same facts (06-cli §1–2: the two surfaces stay aligned one to one):
// the IDs, the log positions, the counts, the states and the next steps each names. The two
// renderers are separate, and a fix that lands on one side only is how they drift apart.
//
// The results are MCP's samples, taken from a running service (samples.fixture.ts), and its error
// samples. What one side says and the other does not is listed in GAPS, by sample: the list only
// gets shorter. A case fails when a new fact is on one side only, and when a listed one is on
// both sides now (take it off the list).

import { ContractCallError, commandOf, TOOL_NAMES } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { renderError, renderStrict } from "../../server/src/mcp/render.ts";
import { ERRORS, SAMPLES } from "../../server/src/mcp/samples.fixture.ts";
import { describeError } from "./errors.ts";
import { channelsText } from "./render/channels.ts";
import { pendingDetail, pendingList, resolveResult } from "./render/pending.ts";
import { asOfResult, queryResult, timelineResult } from "./render/reads.ts";
import { catalogList, catalogTables } from "./render/results.ts";
import { type Boundary, type Line, render } from "./render/text.ts";
import { writeReceipt } from "./render/writes.ts";

const terminal: Boundary = { kind: "terminal", color: false };
const NOW = new Date("2026-11-17T00:00:00.000Z");

/** The command line's renderer for each sample, as the command that gives it calls it. */
const CLI: Readonly<Record<string, (r: never) => Line[]>> = {
  catalog_list: catalogList,
  catalog_table: catalogTables,
  query: queryResult,
  query_state: queryResult,
  query_linked: queryResult,
  history: timelineResult,
  history_asof: asOfResult,
  pending_list: (r) => pendingList(r, NOW),
  pending_detail: (r) => pendingDetail(r, NOW),
  channels_list: channelsText,
  channels_tables: channelsText,
  write_insert: writeReceipt,
  write_conflict: writeReceipt,
  write_state: writeReceipt,
  write_replay: writeReceipt,
  resolve: resolveResult,
};

/** Samples the command line does not render as text, with the reason. */
const NOT_TEXT: Readonly<Record<string, string>> = {
  catalog_schema: "`saveslot slot definition` prints the document as JSON, not text",
};

/**
 * Words for a state, longest first so that "not connected" is not also read as "connected".
 * Matched as whole words, either case.
 */
const STATES = [
  "not in effect",
  "in effect",
  "not connected",
  "connected",
  "partly deleted",
  "historical version",
  "new entity",
  "candidate",
  "conflict",
  "disputed",
  "corrected",
  "resolved",
  "revoked",
  "restored",
  // Not "open 3 min", which says how long, as "opened 3 min ago" does.
  "open(?! \\d)",
  "failed",
];

/** Words after a number that do not make it a count. */
const NOT_NOUNS: ReadonlySet<string> = new Set(["in", "of", "at", "to", "and", "or", "is"]);

/** The facts a text says: IDs, log positions, counts, states and next steps. */
function factsOf(text: string, surface: "mcp" | "cli"): Set<string> {
  let s = text
    .replace(/<\/?untrusted-data-[0-9a-f]+>/g, "")
    .replace(/[「」]/g, "")
    .replace(/->/g, "→");
  const facts = new Set<string>();
  for (const m of s.matchAll(/\b[a-z]{1,3}_[0-9A-Z]{10,}\b/g)) facts.add(`id ${m[0]}`);
  for (const m of s.matchAll(/#(\d+)\b/g)) facts.add(`#${m[1]}`);
  // An op or a candidate by its index: a position, not a count (one side may leave out the
  // index of a request's only op).
  s = s.replace(/\b(op|candidate) \d+\b/gi, " ");
  // A count, by its noun without a plural s: the grammar of one or the other is not a fact.
  for (const m of s.matchAll(/\b(\d+)(?: of (\d+))? ([a-z]+)\b/g)) {
    const noun = (m[3] as string).replace(/s$/, "");
    if (NOT_NOUNS.has(noun)) continue;
    facts.add(`count ${m[1]} ${noun}`);
    if (m[2] !== undefined) facts.add(`count ${m[2]} ${noun}`);
  }
  // A next step: a tool by its name on MCP, by its command on the command line.
  for (const tool of TOOL_NAMES) {
    const named =
      surface === "mcp"
        ? new RegExp(`(?<![\\w-])${tool}(?![\\w-])`).test(s)
        : new RegExp(`${commandOf(tool)}(?![\\w-])`).test(s);
    if (named) facts.add(`next ${tool}`);
  }
  for (const state of STATES) {
    const word = new RegExp(`(?<![\\w-])${state}(?![\\w-])`, "gi");
    if (word.test(s)) facts.add(`state ${state.replace(/\(.*\)$/, "")}`);
    s = s.replace(word, " ");
  }
  return facts;
}

/** What is said on one side only: `mcp only: …`, `cli only: …`, sorted. */
function gapsOf(mcp: string, cli: string): string[] {
  const m = factsOf(mcp, "mcp");
  const c = factsOf(cli, "cli");
  return [
    ...[...m].filter((f) => !c.has(f)).map((f) => `mcp only: ${f}`),
    ...[...c].filter((f) => !m.has(f)).map((f) => `cli only: ${f}`),
  ].sort();
}

/**
 * What one side says and the other does not today, by sample, with the issue whose fix closes it:
 * to be closed, never added to. 06-cli §5 has the command line's write receipt say what MCP's
 * does; the rest are a fact one renderer was given and the other was not.
 */
const GAPS: Readonly<Record<string, readonly string[]>> = {
  // The command line points a disputed mark to its item; MCP's mark names the item only (#1137).
  query: ["cli only: next pending_show"],
  // The command line leaves out the stretch a linked table was fetched for (the last 14 days when
  // no time condition is given) and the stretch the provider did not show (#1137).
  query_linked: ["mcp only: count 14 day"],
  // The command line counts the ops and says how to take a write back; MCP's receipt does neither
  // (#1138).
  write_insert: ["cli only: count 1 op", "cli only: next record_undo"],
  write_state: ["cli only: count 1 op", "cli only: next record_undo", "mcp only: state new entity"],
  // The command line leaves out what the value was at the version given and what it is now (and
  // who set it, when), the item's version, and that the value did not take effect; it points to
  // `pending show` where MCP points to `pending_resolve` (#1138).
  write_conflict: [
    "cli only: count 1 op",
    "cli only: next pending_show",
    "cli only: next record_undo",
    "mcp only: #10",
    "mcp only: #7",
    "mcp only: id iv_8VEZWJ3J7BMKMXTV",
    "mcp only: next pending_resolve",
    "mcp only: state in effect",
    "mcp only: state not in effect",
  ],
  // The command line leaves out the kind of item resolved (#1142).
  resolve: ["mcp only: state conflict"],
  // The command line's refusals leave out the next step that MCP's name (#1145).
  "error error_link_refused": ["mcp only: next skill_read"],
  "error error_schema_bounds": ["mcp only: next skill_read"],
  "error error_unknown_field": ["mcp only: next slot_describe"],
};

const sample = (k: string) => structuredClone(SAMPLES[k]) as (typeof SAMPLES)[string];

describe("MCP and the command line say the same facts of a result (06-cli §1–2)", () => {
  it("every sample is rendered by both, or has the reason the command line does not", () => {
    for (const k of Object.keys(SAMPLES)) {
      expect(CLI[k] !== undefined || NOT_TEXT[k] !== undefined, k).toBe(true);
    }
    for (const k of [...Object.keys(CLI), ...Object.keys(NOT_TEXT)]) {
      expect(SAMPLES[k], k).toBeDefined();
    }
  });

  it.each(Object.keys(CLI))("%s", (k) => {
    const s = sample(k);
    const cli = render((CLI[k] as (r: never) => Line[])(s.result as never), terminal);
    const mcp = renderStrict(s.tool, sample(k).result as never, NOW);
    expect(gapsOf(mcp, cli)).toEqual(GAPS[k] ?? []);
  });

  it.each(Object.keys(ERRORS))("%s", (k) => {
    const body = structuredClone(ERRORS[k]) as Record<string, unknown>;
    const cli = render(describeError(new ContractCallError(400, body)).lines, terminal);
    const mcp = renderError(structuredClone(body) as never, NOW);
    expect(gapsOf(mcp, cli)).toEqual(GAPS[`error ${k}`] ?? []);
  });
});
