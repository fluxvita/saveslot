// saveslot's skill (06-cli §3.5): its generated part against the rules' source, word for word as
// `instructions` has them; and installing, updating and removing it, touching only saveslot's own
// directory as saveslot left it.

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_TOOLS, renderAgentRules } from "@fluxvita/saveslot-client";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyInstall,
  applyUninstall,
  GENERATED_END,
  GENERATED_START,
  MANIFEST,
  olderSkills,
  olderThan,
  planInstall,
  planUninstall,
  SkillChanged,
  skillFiles,
  skillRules,
  skillState,
  skillTarget,
  withRules,
  withVersion,
} from "./skill.ts";

const SOURCE = fileURLToPath(new URL("../../../skills/saveslot", import.meta.url));
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "saveslot-skill-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("the skill's source", () => {
  it("has its generated part as the rules' source renders it (pnpm exec vitest run -u to update)", async () => {
    const md = readFileSync(join(SOURCE, "SKILL.md"), "utf8");
    await expect(withRules(md)).toMatchFileSnapshot("../../../skills/saveslot/SKILL.md");
  });

  it("renders the glossary, the routing table and every rule as instructions does, by name", () => {
    const md = readFileSync(join(SOURCE, "SKILL.md"), "utf8");
    const part = md.slice(
      md.indexOf(GENERATED_START) + GENERATED_START.length,
      md.indexOf(GENERATED_END),
    );
    const paragraphs = renderAgentRules(ALL_TOOLS, { range: "all", voice: "names" });
    expect(part.trim()).toBe(paragraphs.join("\n\n"));
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) expect(part).toContain(`R${n}. `);
    expect(skillRules()).toBe(paragraphs.join("\n\n"));
  });

  it("has a description header with its name, and the installing version goes in it", () => {
    const md = readFileSync(join(SOURCE, "SKILL.md"), "utf8");
    expect(md.startsWith("---\nname: saveslot\ndescription: ")).toBe(true);
    const v = withVersion(md, "9.8.0");
    expect(v).toContain('\nmetadata:\n  saveslot-version: "9.8.0"\n---\n');
    // Again: one version, the new one.
    const again = withVersion(v, "9.8.1");
    expect(again.match(/saveslot-version/g)).toHaveLength(1);
    expect(again).toContain('saveslot-version: "9.8.1"');
    expect(again.slice(again.indexOf("\n---\n"))).toBe(md.slice(md.indexOf("\n---\n")));
  });
});

describe("where it goes", () => {
  it("Claude Code: ~/.claude/skills/saveslot; Codex: only its own home, never ~/.agents", () => {
    expect(skillTarget("claude-code", { HOME: "/u" })).toBe("/u/.claude/skills/saveslot");
    expect(skillTarget("codex", { HOME: "/u" })).toBe("/u/.codex/skills/saveslot");
    expect(skillTarget("codex", { HOME: "/u", CODEX_HOME: "/c" })).toBe("/c/skills/saveslot");
    expect(skillTarget("claude-code", {})).toBeUndefined();
    expect(skillTarget("codex", {})).toBeUndefined();
  });
});

/** A source skill of a SKILL.md and one reference file. */
function source(body = "body"): string {
  const d = temp();
  mkdirSync(join(d, "references"));
  writeFileSync(join(d, "SKILL.md"), `---\nname: saveslot\ndescription: x\n---\n${body}\n`);
  writeFileSync(join(d, "references", "a.md"), "a\n");
  return d;
}

async function installed(src: string, version = "9.8.0"): Promise<string> {
  const dir = join(temp(), "skills", "saveslot");
  const plan = await planInstall(dir, src, version);
  if (plan.kind !== "install") throw new Error(plan.kind);
  await applyInstall(plan, version);
  return dir;
}

describe("installing", () => {
  it("writes the files and a manifest of their hashes and the version", async () => {
    const src = source();
    const dir = await installed(src);
    expect(readFileSync(join(dir, "references", "a.md"), "utf8")).toBe("a\n");
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toContain('saveslot-version: "9.8.0"');
    const m = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8"));
    expect(m.saveslot).toBe("9.8.0");
    expect(Object.keys(m.files).sort()).toEqual(["SKILL.md", "references/a.md"]);
    expect(await skillState(dir)).toMatchObject({ kind: "saveslot", version: "9.8.0" });
    // Nothing left beside it.
    expect(readdirSync(join(dir, ".."))).toEqual(["saveslot"]);
  });

  it("the same again: nothing to do; a newer version or other files: an update in place", async () => {
    const src = source();
    const dir = await installed(src);
    expect((await planInstall(dir, src, "9.8.0")).kind).toBe("same");
    const newer = await planInstall(dir, src, "9.8.1");
    expect(newer).toMatchObject({ kind: "update", from: "9.8.0" });
    await applyInstall(newer as Extract<typeof newer, { kind: "update" }>, "9.8.1");
    expect(await skillState(dir)).toMatchObject({ kind: "saveslot", version: "9.8.1" });
    writeFileSync(join(src, "references", "a.md"), "changed\n");
    const changed = await planInstall(dir, src, "9.8.1");
    expect(changed.kind).toBe("update");
    await applyInstall(changed as Extract<typeof changed, { kind: "update" }>, "9.8.1");
    expect(readFileSync(join(dir, "references", "a.md"), "utf8")).toBe("changed\n");
  });

  it("leaves an edited one, one with a file more, the user's own and a linked directory", async () => {
    const src = source();
    const edited = await installed(src);
    writeFileSync(join(edited, "SKILL.md"), "mine\n");
    expect(await planInstall(edited, src, "9.8.1")).toMatchObject({
      kind: "refused",
      why: "edited",
    });
    const more = await installed(src);
    writeFileSync(join(more, "notes.md"), "mine\n");
    expect(await planInstall(more, src, "9.8.1")).toMatchObject({ kind: "refused", why: "edited" });
    const own = join(temp(), "saveslot");
    mkdirSync(own);
    writeFileSync(join(own, "SKILL.md"), "the user's\n");
    expect(await planInstall(own, src, "9.8.1")).toMatchObject({ kind: "refused", why: "foreign" });
    expect(readFileSync(join(own, "SKILL.md"), "utf8")).toBe("the user's\n");
    const real = await installed(src);
    const link = join(temp(), "saveslot");
    symlinkSync(real, link);
    expect(await planInstall(link, src, "9.8.1")).toMatchObject({ kind: "refused", why: "link" });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it("an entry that is a link is hashed as the link, never followed", async () => {
    const src = source();
    const dir = await installed(src);
    const outside = join(temp(), "outside.md");
    writeFileSync(outside, "outside\n");
    symlinkSync(outside, join(dir, "link.md"));
    // A link added is an entry more: edited.
    expect((await skillState(dir)).kind).toBe("edited");
    // Forced away, the link goes and what it points to stays.
    const plan = await planUninstall(dir, true);
    expect(plan.kind).toBe("remove");
    await applyUninstall(plan as Extract<typeof plan, { kind: "remove" }>, true);
    expect(existsSync(dir)).toBe(false);
    expect(readFileSync(outside, "utf8")).toBe("outside\n");
  });

  it("an edit between the plan and the rename: nothing replaced", async () => {
    const src = source();
    const dir = await installed(src);
    const plan = await planInstall(dir, src, "9.8.1");
    writeFileSync(join(dir, "SKILL.md"), "edited meanwhile\n");
    await expect(
      applyInstall(plan as Extract<typeof plan, { kind: "update" }>, "9.8.1"),
    ).rejects.toBeInstanceOf(SkillChanged);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("edited meanwhile\n");
    expect(readdirSync(join(dir, ".."))).toEqual(["saveslot"]);
  });

  it("the files as installed come from the package's directory, with the version", async () => {
    const files = await skillFiles(SOURCE, "9.9.9");
    expect(files.get("SKILL.md")).toContain('saveslot-version: "9.9.9"');
  });
});

describe("what a crash left beside it", () => {
  it("temporary directories of a process no longer running go; a running one's and others stay", async () => {
    const src = source();
    const parent = temp();
    const left = (name: string) => {
      mkdirSync(join(parent, name));
      writeFileSync(join(parent, name, "SKILL.md"), "---\nname: saveslot\n---\n");
    };
    // A process ID no process has: beyond the largest any system gives.
    left(".saveslot-skill-new-2147483646-0123456789ab");
    left(".saveslot-skill-old-2147483646-ba9876543210");
    left(`.saveslot-skill-old-${process.pid}-0123456789ab`);
    left(".saveslot-skill-mine");
    const plan = await planInstall(join(parent, "saveslot"), src, "0.5.0");
    await applyInstall(plan as Extract<typeof plan, { kind: "install" }>, "0.5.0");
    expect(readdirSync(parent).sort()).toEqual(
      [
        `.saveslot-skill-old-${process.pid}-0123456789ab`,
        ".saveslot-skill-mine",
        "saveslot",
      ].sort(),
    );
    // Uninstalling clears them too.
    left(".saveslot-skill-new-2147483646-0123456789ab");
    const remove = await planUninstall(join(parent, "saveslot"), false);
    await applyUninstall(remove as Extract<typeof remove, { kind: "remove" }>, false);
    expect(readdirSync(parent).sort()).toEqual(
      [`.saveslot-skill-old-${process.pid}-0123456789ab`, ".saveslot-skill-mine"].sort(),
    );
  });

  it("one that cannot be removed stays and stops neither install nor uninstall", async () => {
    const src = source();
    const parent = temp();
    const stuck = join(parent, ".saveslot-skill-old-2147483646-0123456789ab");
    mkdirSync(join(stuck, "references"), { recursive: true });
    writeFileSync(join(stuck, "references", "a.md"), "x");
    // Its contents cannot be deleted by this user: rm fails with EACCES.
    chmodSync(stuck, 0o500);
    try {
      const plan = await planInstall(join(parent, "saveslot"), src, "0.5.0");
      await applyInstall(plan as Extract<typeof plan, { kind: "install" }>, "0.5.0");
      expect(readdirSync(parent).sort()).toEqual([basename(stuck), "saveslot"].sort());
      const remove = await planUninstall(join(parent, "saveslot"), false);
      await applyUninstall(remove as Extract<typeof remove, { kind: "remove" }>, false);
      expect(readdirSync(parent)).toEqual([basename(stuck)]);
    } finally {
      chmodSync(stuck, 0o700);
    }
    // Once it can be, the next run removes it.
    const plan = await planInstall(join(parent, "saveslot"), src, "0.5.0");
    await applyInstall(plan as Extract<typeof plan, { kind: "install" }>, "0.5.0");
    expect(readdirSync(parent)).toEqual(["saveslot"]);
  });
});

describe("uninstalling", () => {
  it("removes saveslot's unedited directory; an edited one only with --force; never another", async () => {
    const src = source();
    const dir = await installed(src);
    const plan = await planUninstall(dir, false);
    expect(plan).toMatchObject({ kind: "remove", files: ["SKILL.md", "references/a.md"] });
    await applyUninstall(plan as Extract<typeof plan, { kind: "remove" }>, false);
    expect(existsSync(dir)).toBe(false);
    expect((await planUninstall(dir, false)).kind).toBe("none");

    const edited = await installed(src);
    writeFileSync(join(edited, "SKILL.md"), "mine\n");
    expect(await planUninstall(edited, false)).toMatchObject({ kind: "refused", why: "edited" });
    expect((await planUninstall(edited, true)).kind).toBe("remove");

    const own = join(temp(), "saveslot");
    mkdirSync(own);
    writeFileSync(join(own, "SKILL.md"), "the user's\n");
    expect(await planUninstall(own, true)).toMatchObject({ kind: "refused", why: "foreign" });
    const link = join(temp(), "saveslot");
    symlinkSync(own, link);
    expect(await planUninstall(link, true)).toMatchObject({ kind: "refused", why: "link" });
    expect(readlinkSync(link)).toBe(own);
  });
});

describe("the version", () => {
  it("compares as x.y.z, a pre-release before its release", () => {
    expect(olderThan("1.2.9", "1.3.0")).toBe(true);
    expect(olderThan("9.8.0", "9.8.0")).toBe(false);
    expect(olderThan("9.8.1", "9.8.0")).toBe(false);
    expect(olderThan("0.10.0", "0.9.9")).toBe(false);
    expect(olderThan("9.8.0-rc.1", "9.8.0")).toBe(true);
    expect(olderThan("9.8.0", "9.8.0-rc.1")).toBe(false);
    expect(olderThan("9.8.0-rc.9", "9.8.0-rc.10")).toBe(true);
    expect(olderThan("9.8.0-rc.10", "9.8.0-rc.9")).toBe(false);
  });

  it("an installed skill older than this saveslot is found for the hint", async () => {
    const home = temp();
    const src = source();
    const dir = join(home, ".claude", "skills", "saveslot");
    const plan = await planInstall(dir, src, "0.4.0");
    await applyInstall(plan as Extract<typeof plan, { kind: "install" }>, "0.4.0");
    expect(await olderSkills({ HOME: home }, "9.8.0")).toEqual([
      { host: "claude-code", dir, version: "0.4.0" },
    ]);
    expect(await olderSkills({ HOME: home }, "0.4.0")).toEqual([]);
  });
});
