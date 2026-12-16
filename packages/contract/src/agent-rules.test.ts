// The rules' one source against each of its renderings (06-cli §3.4 item 3: "a test checks that
// every rendering comes from that source, that each entry has both voices and the same references
// in each, with nothing added and nothing dropped"): each rendering is the source with its
// references to tools written that rendering's way, and only those differ.

import { describe, expect, it } from "vitest";
import {
  AGENT_RULES,
  type AgentRules,
  ALL_TOOLS,
  commandOf,
  type Lang,
  type Piece,
  refsOf,
  refText,
  renderAgentRules,
  type Text,
  TOOL_NAMES,
  type ToolName,
  type ToolRef,
  type Voice,
  type Words,
} from "./agent-rules.ts";

const LANGS: readonly Lang[] = ["en", "zh-CN"];
/** Each rendering: a voice, and for the user's voice each language. */
const RENDERINGS: readonly { readonly voice: Voice; readonly lang?: Lang }[] = [
  { voice: "names" },
  { voice: "commands" },
  ...LANGS.map((lang) => ({ voice: "user" as const, lang })),
];
/** A rule's text in the user's voice in a language. */
const userText = (r: { readonly user: Text; readonly userZh: Text }, lang: Lang): Text =>
  lang === "zh-CN" ? r.userZh : r.user;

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
/** Some tool lists: every tool, read only, read and write, read and schema, two tools. */
const TOOLSETS: readonly ReadonlySet<ToolName>[] = [
  ALL_TOOLS,
  new Set(READS),
  new Set([...READS, "record_write", "record_undo", "record_upsert", "pending_resolve"]),
  new Set([...READS, "slot_create", "slot_change", "pending_resolve"]),
  new Set(["slot_list", "record_read"]),
];

/**
 * The source with each reference replaced by a mark that holds its index into `refs`: a rendering
 * of it is the source's text with the marks where the references go.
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
    rules: AGENT_RULES.rules.map((r) => ({
      id: r.id,
      model: text(r.model),
      user: text(r.user),
      userZh: text(r.userZh),
    })),
  };
}

/** The tools a piece needs to appear (by `needs`, `without` and `range`), as one key. */
const gate = (p: Piece): string => {
  if (typeof p === "string" || Array.isArray(p)) return "always";
  const { text: _, ...rest } = p as { text: unknown };
  return JSON.stringify(rest);
};

describe("the rules' one source", () => {
  it("each rendering is the source with only its references written differently", () => {
    const refs: ToolRef[] = [];
    const source = marked(refs);
    for (const tools of TOOLSETS) {
      for (const range of ["all", "scoped"] as const) {
        for (const { voice, lang } of RENDERINGS) {
          // The marked source through the same composing; the marks are strings, any voice keeps them.
          const o = { range, voice, ...(lang !== undefined ? { lang } : {}) };
          const withMarks = renderAgentRules(tools, o, source);
          const expected = withMarks.map((p) =>
            p.replace(/⟦(\d+)⟧/g, (_, i) => refText(refs[Number(i)] as ToolRef, voice)),
          );
          expect(renderAgentRules(tools, o)).toEqual(expected);
          expect(withMarks.join("")).not.toMatch(
            /\b(slot|record|history|source|pending)_[a-z_]+\b/,
          );
        }
      }
    }
  });

  it("each rule has both voices, the user's in each language, numbered alike, with the same references and the same gates", () => {
    expect(AGENT_RULES.rules.map((r) => r.id)).toEqual(
      Array.from({ length: 8 }, (_, i) => `R${i + 1}`),
    );
    for (const r of AGENT_RULES.rules) {
      expect(r.model.length, r.id).toBeGreaterThan(0);
      for (const lang of LANGS) {
        const at = `${r.id} ${lang}`;
        const user = userText(r, lang);
        expect(user.length, at).toBeGreaterThan(0);
        expect(
          refsOf(user).map((x) => x.tool),
          at,
        ).toEqual(refsOf(r.model).map((x) => x.tool));
        expect(user.map(gate), at).toEqual(r.model.map(gate));
        for (const tools of TOOLSETS) {
          const model = renderAgentRules(tools, { range: "all" }, { ...AGENT_RULES, rules: [r] });
          const rendered = renderAgentRules(
            tools,
            { range: "all", voice: "user", lang },
            { ...AGENT_RULES, rules: [r] },
          );
          // Present together or not at all; each begins with its number.
          expect(rendered.length, at).toBe(model.at(-1)?.startsWith(`${r.id}. `) ? 1 : 0);
          for (const u of rendered) expect(u.startsWith(`${r.id}. `), at).toBe(true);
        }
      }
      // The English user's voice has the model's words beside each reference; the Chinese its own.
      expect(
        refsOf(r.user).map((x) => x.words),
        r.id,
      ).toEqual(refsOf(r.model).map((x) => x.words));
    }
  });

  it("every reference names a tool and has the user's words beside it", () => {
    const refs: ToolRef[] = [];
    marked(refs);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) {
      expect(TOOL_NAMES).toContain(r.tool);
      expect(r.words.trim()).not.toBe("");
      expect(r.words).not.toMatch(/[a-z]+_[a-z_]+/);
    }
  });

  it("the user's voice is in the first person and names no tool; the commands' voice no tool name", () => {
    const tool = new RegExp(`\\b(${TOOL_NAMES.join("|")})\\b`);
    for (const tools of TOOLSETS) {
      const user = renderAgentRules(tools, { voice: "user" }).join("\n");
      expect(user).not.toMatch(tool);
      expect(user).not.toMatch(/\bthe user\b/);
      expect(user).toMatch(/\b(I|me|my)\b/);
      expect(renderAgentRules(tools, { voice: "commands" }).join("\n")).not.toMatch(tool);
    }
    expect(renderAgentRules(ALL_TOOLS, { voice: "commands" }).join("\n")).toContain(
      "saveslot pending resolve",
    );
    expect(renderAgentRules(ALL_TOOLS, { voice: "user" }).join("\n")).toContain(
      "handle the items waiting for my decision",
    );
  });

  it("the Chinese user's voice is in the first person, in Chinese, with no English word but the names it keeps", () => {
    const tool = new RegExp(`\\b(${TOOL_NAMES.join("|")})\\b`);
    for (const tools of TOOLSETS) {
      for (const range of ["all", "scoped"] as const) {
        const zh = renderAgentRules(tools, { range, voice: "user", lang: "zh-CN" }).join("\n");
        expect(zh).not.toMatch(tool);
        // Not of "the user" (a user session is the spec's term, 06-cli «The user session credential»).
        expect(zh.replaceAll("用户会话", "")).not.toContain("用户");
        expect(zh).toContain("我");
        // What stays in Latin letters: the rule numbers, saveslot, slot, schema, confirm_url and the tag.
        const rest = zh.replace(/R\d|saveslot|slot|schema|confirm_url|<untrusted-data-…>/g, "");
        expect(rest).not.toMatch(/[A-Za-z]/);
        // Pieces are joined with nothing between them, and no space is left before a full stop.
        expect(zh).not.toMatch(/ [，。；：）]/);
      }
    }
    expect(renderAgentRules(ALL_TOOLS, { voice: "user", lang: "zh-CN" }).join("\n")).toContain(
      "处理等我决定的事项",
    );
  });

  it("all eight rules are there for every tool, the write rules only with record_write", () => {
    for (const { voice, lang } of RENDERINGS) {
      const o = { range: "all" as const, voice, ...(lang !== undefined ? { lang } : {}) };
      const all = renderAgentRules(ALL_TOOLS, o).join("\n");
      for (let i = 1; i <= 8; i++) expect(all).toContain(`R${i}. `);
      const reads = renderAgentRules(new Set(READS), o).join("\n");
      for (const r of ["R2. ", "R4. ", "R5. ", "R6. "]) expect(reads).not.toContain(r);
    }
  });

  it("R8 hands the user the command locally, and on a server an item's confirmation page (05 §9)", () => {
    const model = renderAgentRules(ALL_TOOLS).join("\n");
    expect(model).toContain("hand them the command, or on a server an item's confirm_url.");
    expect(model).not.toContain("to run where they are logged in");
    expect(model).not.toContain("signed in as them");
    const user = renderAgentRules(ALL_TOOLS, { voice: "user" }).join("\n");
    expect(user).toContain(
      "hand me the command, or with a server, for an item only I may confirm, its confirm_url (the page where I confirm it).",
    );
    expect(user).not.toContain("to run where I have logged in");
    const zh = renderAgentRules(ALL_TOOLS, { voice: "user", lang: "zh-CN" }).join("\n");
    expect(zh).toContain(
      "把命令给我，用的是服务器时，只能由我本人确认的事项把它的 confirm_url（我确认它的页面）给我。",
    );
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
      expect(c.slice("saveslot ".length).replace(/[ -]/g, "_")).toBe(t);
    }
  });
});
