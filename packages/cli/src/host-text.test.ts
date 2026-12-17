// The `## saveslot` section (06-cli §3.4 «The host's long-term memory or rules text»): the two lines
// before the rules, then every numbered rule in the user's voice, rendered from the contract
// package's one source, so no tool is named; by the connection's scopes, without the write rules
// (read-only) or the sentences on creating and changing slots (without `saveslot.schema`).

import {
  AGENT_RULES,
  renderAgentRules,
  type Scope,
  TOOL_NAMES,
  toolsOfScopes,
} from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { hostText, TEXTS } from "./texts.ts";

const ALL: readonly Scope[] = ["saveslot.read", "saveslot.write", "saveslot.schema"];
const READ: readonly Scope[] = ["saveslot.read"];
const NO_SCHEMA: readonly Scope[] = ["saveslot.read", "saveslot.write"];

const rulesOf = (lines: readonly string[]) => lines.slice(3).map((l) => l.replace(/^- /, ""));
const ids = (lines: readonly string[]) => rulesOf(lines).map((l) => l.slice(0, 2));

describe("the host text", () => {
  it("is the heading and the two lines, then the source's rules in the user's voice, each a list item", () => {
    for (const lang of ["en", "zh-CN"] as const) {
      const text = hostText(lang, ALL, "all");
      expect(text.slice(0, 3)).toEqual(TEXTS.snippetLead.get(lang));
      expect(text[0]).toBe("## saveslot");
      for (const l of text.slice(3)) expect(l.startsWith("- R")).toBe(true);
      expect(rulesOf(text)).toEqual(
        renderAgentRules(toolsOfScopes(ALL), { range: "all", voice: "user", lang }),
      );
    }
  });

  it("carries every numbered rule for the default connection, R1 to R8", () => {
    for (const lang of ["en", "zh-CN"] as const) {
      expect(ids(hostText(lang, ALL, "all"))).toEqual(AGENT_RULES.rules.map((r) => r.id));
    }
  });

  it("has the rules in Chinese in the Chinese section", () => {
    const zh = rulesOf(hostText("zh-CN", ALL, "all"));
    const en = rulesOf(hostText("en", ALL, "all"));
    for (const [i, l] of zh.entries()) {
      expect(l).toMatch(/[\u4e00-\u9fff]/);
      expect(l).not.toBe(en[i]);
    }
  });

  it("names no tool, lists no category and no slot", () => {
    for (const scopes of [ALL, READ, NO_SCHEMA, [...ALL, "saveslot.delete"] as Scope[]]) {
      for (const lang of ["en", "zh-CN"] as const) {
        const text = hostText(lang, scopes, "all").join("\n");
        for (const tool of TOOL_NAMES) expect(text, tool).not.toMatch(new RegExp(`\\b${tool}\\b`));
        for (const w of ["spending", "workouts", "budget"]) expect(text).not.toContain(w);
      }
    }
  });

  it("read-only: none of the write rules R2, R4, R5, R6", () => {
    expect(ids(hostText("en", READ, "all"))).toEqual(["R1", "R3", "R7", "R8"]);
  });

  it("without saveslot.schema, or for some slots only: no sentence on creating a slot", () => {
    const creating = "Create a slot when I ask for one";
    expect(hostText("en", ALL, "all").join("\n")).toContain(creating);
    expect(hostText("en", NO_SCHEMA, "all").join("\n")).not.toContain(creating);
    expect(hostText("en", NO_SCHEMA, "all").join("\n")).not.toContain("Make a change to a slot");
    expect(hostText("en", ALL, "scoped").join("\n")).not.toContain(creating);
    // The write rules stay without schema.
    expect(ids(hostText("en", NO_SCHEMA, "all"))).toContain("R2");
  });
});
