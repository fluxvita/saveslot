// The tools' descriptions, one source for the server's tool list and the CLI's `--help` (#789):
// each renders in both voices with nothing added or dropped; a tool is never written by hand; the
// few places a tool and its command take an argument differently are the only ones that differ.

import { describe, expect, it } from "vitest";
import { commandOf, type Piece, TOOL_NAMES, type ToolName, type Words } from "./agent-rules.ts";
import { SLOT_DOCUMENT_GUIDE } from "./slot-document.ts";
import {
  commandHelp,
  composeDescription,
  type Description,
  descriptionPieces,
  TOOL_DESCRIPTIONS,
} from "./tool-descriptions.ts";

const ALL = new Set<ToolName>(TOOL_NAMES);
const TOOL = new RegExp(
  `\\b(${[...TOOL_NAMES].sort((a, b) => b.length - a.length).join("|")})\\b`,
  "g",
);

/** The descriptions where a tool and its command are written differently, and only these. */
const VOICED: ReadonlySet<ToolName> = new Set([
  "pending_resolve",
  "artifact_blocks",
  "artifact_get",
  "artifact_delete",
]);

/** The parts of words: strings, references and voiced texts. */
const partsOf = (w: Words): readonly unknown[] => (typeof w === "string" ? [w] : w);
const wordsOf = (p: Piece): Words =>
  typeof p === "string" || Array.isArray(p) ? (p as Words) : (p as { text: Words }).text;
const voicedIn = (d: Description) =>
  descriptionPieces(d)
    .flatMap((p) => partsOf(wordsOf(p)))
    .filter((x) => typeof x === "object" && x !== null && "names" in x);

/** A description with each voiced text taken as its names' words. */
function namesOnly<T>(x: T): T {
  if (Array.isArray(x)) return x.map(namesOnly) as T;
  if (x !== null && typeof x === "object") {
    if ("names" in x && "commands" in x) return (x as { names: string }).names as T;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, namesOnly(v)])) as T;
  }
  return x;
}

describe("the tools' descriptions", () => {
  // Agents wrote `aliases` on the slot itself, which a document does not take (07-schema-evolution «Aliases»: no
  // slot-level aliases): refused as `malformed`, with nothing saying why.
  it("slot_create and the slot-document guide say a slot takes no aliases", () => {
    const d = composeDescription(TOOL_DESCRIPTIONS.slot_create as Description, ALL, "names");
    expect(d).toContain("`aliases` goes on tables and fields only, never the slot");
    expect(SLOT_DOCUMENT_GUIDE).toContain(
      "At most 8 `aliases` on a table or field (a slot has none)",
    );
  });

  it("every tool has one", () => {
    expect(Object.keys(TOOL_DESCRIPTIONS).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("each renders as commands exactly as its names render with each tool written as its command, but where voiced", () => {
    for (const t of TOOL_NAMES) {
      const d = namesOnly(TOOL_DESCRIPTIONS[t] as Description);
      const names = composeDescription(d, ALL, "names");
      const commands = composeDescription(d, ALL, "commands");
      expect(commands, t).toBe(names.replace(TOOL, (m) => commandOf(m as ToolName)));
    }
  });

  it("a voiced text only in the descriptions that take an argument differently on the command line", () => {
    const voiced = TOOL_NAMES.filter(
      (t) => voicedIn(TOOL_DESCRIPTIONS[t] as Description).length > 0,
    );
    expect(voiced).toEqual([...VOICED]);
    // And there, the two voices differ: a voiced text that is the same both ways is not one.
    for (const t of VOICED) {
      for (const v of voicedIn(TOOL_DESCRIPTIONS[t] as Description) as {
        names: string;
        commands: string;
      }[])
        expect(v.names, t).not.toBe(v.commands);
    }
  });

  it("pending_resolve cancels a deletion; the command says which one does", () => {
    const d = TOOL_DESCRIPTIONS.pending_resolve as Description;
    const names = composeDescription(d, ALL, "names");
    expect(names).toContain("schema changes saveslot.schema, deletions saveslot.delete; others");
    expect(names).toContain("`cancel` restores what a deletion removed.");
    const commands = composeDescription(d, ALL, "commands");
    expect(commands).toContain("schema changes saveslot.schema; others");
    expect(commands).toContain("A deletion is cancelled with saveslot deletion cancel instead");
    expect(commands).not.toContain("saveslot.delete");
  });

  it("no tool written by hand: every one a reference, so that the CLI writes it as its command", () => {
    const strays: string[] = [];
    for (const t of TOOL_NAMES) {
      for (const p of descriptionPieces(TOOL_DESCRIPTIONS[t] as Description)) {
        for (const x of partsOf(wordsOf(p))) {
          const texts =
            typeof x === "string"
              ? [x]
              : typeof x === "object" && x !== null && "names" in x
                ? [(x as { names: string }).names]
                : [];
          for (const s of texts) for (const m of s.matchAll(TOOL)) strays.push(`${t}: ${m[0]}`);
        }
      }
    }
    expect(strays).toEqual([]);
  });

  it("the CLI's help: every tool's command, the description's lines in the commands' voice", () => {
    const help = commandHelp();
    expect(Object.keys(help).sort()).toEqual(
      TOOL_NAMES.map((t) => commandOf(t).slice("saveslot ".length)).sort(),
    );
    for (const t of TOOL_NAMES) {
      const lines = help[commandOf(t).slice("saveslot ".length)] ?? [];
      expect(lines.length, t).toBeGreaterThanOrEqual(4);
      expect(lines.join("\n"), t).not.toMatch(TOOL);
    }
  });
});
