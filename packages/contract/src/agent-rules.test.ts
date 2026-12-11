// The rules' one source against each of its renderings (06-cli §3.4 item 3: "a test checks that
// every rendering comes from that source, with nothing added and nothing dropped"): each voice is
// the source with its references to tools written that voice's way, and only those differ.

import { describe, expect, it } from "vitest";
import {
  AGENT_RULES,
  type AgentRules,
  ALL_TOOLS,
  commandOf,
  refText,
  renderAgentRules,
  type Text,
  TOOL_NAMES,
  type ToolName,
  type ToolRef,
  type Voice,
  type Words,
} from "./agent-rules.ts";

const VOICES: readonly Voice[] = ["names", "commands", "user"];

/** Some tool lists: every tool, read only, read and write without deletion, read and schema. */
const READS: readonly ToolName[] = [
  "slot_list",
  "slot_describe",
  "slot_definition",
  "record_read",
  "record_sql",
  "history_show",
  "history_as_of",
  "history_changes",
  "source_find",
  "source_get",
  "pending_list",
  "pending_show",
  "deletion_preview",
];
const TOOLSETS: readonly ReadonlySet<ToolName>[] = [
  ALL_TOOLS,
  new Set(READS),
  new Set([...READS, "record_write", "record_undo", "record_upsert", "pending_resolve"]),
  new Set([...READS, "slot_create", "slot_change", "pending_resolve"]),
  new Set(["slot_list", "record_read"]),
];

/**
 * The source with each reference replaced by a mark that holds its index into `refs`: a rendering
 * of it with these marks is the source's text, and only the marks remain to be written.
 */
function marked(refs: ToolRef[]): AgentRules {
  const words = (w: Words): Words =>
    typeof w === "string"
      ? w
      : w.map((x) => {
          if (typeof x === "string") return x;
          refs.push(x);
          return `⟦${refs.length - 1}⟧`;
        });
  const text = (t: Text): Text =>
    t.map((p) =>
      typeof p === "string" || Array.isArray(p)
        ? words(p as Words)
        : { ...(p as { text: Words }), text: words((p as { text: Words }).text) },
    ) as Text;
  return {
    glossary: text(AGENT_RULES.glossary),
    routing: {
      lead: AGENT_RULES.routing.lead,
      entries: AGENT_RULES.routing.entries.map((e) => ({ ...e, text: words(e.text) })),
    },
    rules: AGENT_RULES.rules.map(text),
  };
}

describe("the rules' one source", () => {
  it("each voice is the source with only its references written differently", () => {
    const refs: ToolRef[] = [];
    const source = marked(refs);
    for (const tools of TOOLSETS) {
      for (const range of ["all", "scoped"] as const) {
        // The source rendered with its marks, through the same composing as every voice.
        const plain = renderAgentRules(tools, { range, voice: "names" });
        const withMarks = renderWith(source, tools, range);
        for (const voice of VOICES) {
          const expected = withMarks.map((p) =>
            p.replace(/⟦(\d+)⟧/g, (_, i) => refText(refs[Number(i)] as ToolRef, voice)),
          );
          expect(renderAgentRules(tools, { range, voice })).toEqual(expected);
        }
        expect(plain.length).toBeGreaterThan(0);
      }
    }
  });

  it("every reference names a tool and has words of its own", () => {
    const refs: ToolRef[] = [];
    marked(refs);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) {
      expect(TOOL_NAMES).toContain(r.tool);
      expect(r.words.trim()).not.toBe("");
      expect(r.words).not.toMatch(/[a-z]+_[a-z_]+/);
    }
  });

  it("the user's voice names no tool, and the commands' voice writes each as a command", () => {
    const tool = new RegExp(`\\b(${TOOL_NAMES.join("|")})\\b`);
    for (const tools of TOOLSETS) {
      expect(renderAgentRules(tools, { voice: "user" }).join("\n")).not.toMatch(tool);
      expect(renderAgentRules(tools, { voice: "commands" }).join("\n")).not.toMatch(tool);
    }
    expect(renderAgentRules(ALL_TOOLS, { voice: "commands" }).join("\n")).toContain(
      "saveslot pending resolve",
    );
  });

  it("all eight rules are there for every tool, and the write rules only with record_write", () => {
    const all = renderAgentRules(ALL_TOOLS, { range: "all" }).join("\n");
    for (let i = 1; i <= 8; i++) expect(all).toContain(`R${i}. `);
    const reads = renderAgentRules(new Set(READS), { range: "all" }).join("\n");
    for (const r of ["R2. ", "R4. ", "R5. ", "R6. "]) expect(reads).not.toContain(r);
  });
});

describe("a tool's command", () => {
  it("is saveslot, the group, then the action with each _ a -", () => {
    expect(commandOf("record_write")).toBe("saveslot record write");
    expect(commandOf("history_as_of")).toBe("saveslot history as-of");
    expect(commandOf("channel_tables")).toBe("saveslot channel tables");
    for (const t of TOOL_NAMES) {
      const c = commandOf(t);
      expect(c.split(" ")).toHaveLength(3);
      // Back to the name: the words after saveslot joined by _, each - a _.
      expect(c.slice("saveslot ".length).replace(/[ -]/g, "_")).toBe(t);
    }
  });
});

/** The marked source rendered for these tools and range: as renderAgentRules composes it. */
function renderWith(
  source: AgentRules,
  tools: ReadonlySet<ToolName>,
  range: "all" | "scoped",
): string[] {
  // The marks are strings, so the voice leaves them be.
  return renderAgentRules(tools, { range, voice: "names" }, source);
}
