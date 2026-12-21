// The static texts against what this version takes (05-surfaces «Tool descriptions»: "Sentences
// that do not appear in this version"): no
// sentence about what comes with a later phase reaches a tool's description or a parameter's, for
// any credential; and with every later sentence let in, each text still reads as sentences, so
// that letting one in when its phase comes does not break the text around it.

import { wordsText } from "@fluxvita/saveslot-contract";
import { expect, describe as group, it } from "vitest";
import {
  compose,
  type Description,
  INSTRUCTIONS,
  type Piece,
  type Text,
  TOOL_TEXTS,
  WRITE_OP_FIELDS,
} from "./texts.ts";
import { describe, TOOLS, type ToolName } from "./tools.ts";

const ALL: ReadonlySet<ToolName> = new Set(TOOLS.map((t) => t.name));

/** A description's texts, one by one. */
const textsOf = (d: Description): Text[] => [d.what, d.useFor, d.returns, ...(d.facts ?? [])];

/** Every static text, by where it is. */
const TEXTS: [string, Text][] = [
  ...Object.entries(TOOL_TEXTS).flatMap(([k, v]) => [
    ...textsOf(v.description).map((t, i) => [`${k}.description[${i}]`, t] as [string, Text]),
    ...Object.entries(v.params as Record<string, Text>).map(
      ([p, t]) => [`${k}.params.${p}`, t] as [string, Text],
    ),
  ]),
  ...Object.entries(WRITE_OP_FIELDS).map(([p, t]) => [`fields.${p}`, t] as [string, Text]),
  ...[
    INSTRUCTIONS.opening,
    INSTRUCTIONS.glossary,
    ...INSTRUCTIONS.rules,
    ...INSTRUCTIONS.more,
    INSTRUCTIONS.boards,
    INSTRUCTIONS.boardsShort,
  ].map((l, k) => [`INSTRUCTIONS[${k}]`, l] as [string, Text]),
];

const later = (p: Piece): p is Extract<Piece, { later: string }> =>
  typeof p !== "string" && "later" in p;
const LATER = TEXTS.flatMap(([, t]) => t.filter(later).map((p) => wordsText(p.text)));

group("sentences of a later phase", () => {
  it("there are some, each a sentence of its own", () => {
    // Exactly as many as are waiting: letting one in, or adding one, is a change to check here.
    expect(LATER).toHaveLength(6);
    // A whole sentence, or a clause that joins the sentence it is in (", flagged records").
    for (const s of LATER) expect(s).toMatch(/^([A-Z`'"(].*[.)]|[,;(].*[^.])$/s);
  });

  it("none is in any tool's description or parameters, whichever tools are listed", () => {
    for (const listed of [ALL, new Set<ToolName>(["slot_list", "record_read"])]) {
      for (const tool of TOOLS) {
        const text = JSON.stringify(describe(tool, listed));
        for (const s of LATER) expect(text).not.toContain(JSON.stringify(s).slice(1, -1));
      }
    }
  });

  it("let in, every text still reads: sentences joined by one space, nothing left empty", () => {
    for (const [where, t] of TEXTS) {
      const now = compose(t, ALL);
      const then = compose(t, ALL, { later: true });
      expect(then, where).not.toMatch(/ {2}|^ | $/);
      expect(then.length, where).toBeGreaterThanOrEqual(now.length);
      for (const p of t.filter(later)) expect(then, where).toContain(wordsText(p.text));
    }
  });
});
