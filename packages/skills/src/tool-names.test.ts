// The tools a skill names are the tools of the saveslot version it goes with (README "Which saveslot
// version"): every name in a skill's text that reads as a tool's (`saveslot_…`, or one of the
// tools' groups and an underscore) is one of the MCP tools this version lists. A tool renamed in
// saveslot, and a name misspelled, fail here, naming the skill, the file and the name.

import { describe, expect, it } from "vitest";
import { RESULT_KIND } from "../../server/src/mcp/names.ts";
import { skillFiles, skillIds } from "./skills-folder.ts";

/** The MCP tools of this saveslot version. */
const TOOLS = new Set(Object.keys(RESULT_KIND));

/** A word in backticks that reads as a tool's name: the old prefix, or a tool group's. */
const TOOLISH =
  /`((?:saveslot|slot|record|history|source|pending|deletion|channel|skill|artifact)_[a-z_]+)`/g;

describe("the tools the skills name", () => {
  it("the tool list is the one the skills are written for (group_action names)", () => {
    expect(TOOLS.has("channel_list")).toBe(true);
    expect(TOOLS.has("slot_change")).toBe(true);
    expect([...TOOLS].some((t) => t.startsWith("saveslot_"))).toBe(false);
  });

  it.each(skillIds())("%s names only tools this version has", (id) => {
    const named = skillFiles(id).flatMap((f) =>
      [...f.content.matchAll(TOOLISH)].map((m) => ({ file: f.path, name: m[1] as string })),
    );
    expect(named.filter((x) => !TOOLS.has(x.name))).toEqual([]);
  });
});
