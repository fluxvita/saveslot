import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyHostRules,
  displayRulePath,
  hostRulesPending,
  hostRuleTargets,
  SAVESLOT_SKILL_MD,
  saveslotRulesSection,
  upsertSaveslotSection,
} from "./host-rules.ts";

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "saveslot-host-rules-"));
  dirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("upsertSaveslotSection", () => {
  const section = saveslotRulesSection();

  it("writes the section when the file is empty or whitespace", () => {
    expect(upsertSaveslotSection("", section)).toBe(`${section}\n`);
    expect(upsertSaveslotSection("   \n\n", section)).toBe(`${section}\n`);
  });

  it("appends cleanly after existing user instructions without touching them", () => {
    const existing = "# My rules\n\n- Always write tests.\n";
    const out = upsertSaveslotSection(existing, section);
    expect(out).toBe(`# My rules\n\n- Always write tests.\n\n${section}\n`);
    // Idempotent on second pass.
    expect(upsertSaveslotSection(out, section)).toBe(out);
  });

  it("replaces an existing ## saveslot section in place and preserves surrounding sections", () => {
    const existing = [
      "# Global Rules",
      "",
      "Keep answers brief.",
      "",
      "## saveslot",
      "Old saveslot instructions.",
      "### Nested note",
      "Still part of the old saveslot section.",
      "",
      "## Git",
      "Never force push.",
      "",
    ].join("\n");
    const out = upsertSaveslotSection(existing, section);
    expect(out).toContain("# Global Rules\n\nKeep answers brief.\n\n");
    expect(out).toContain(`${section}\n\n## Git\nNever force push.\n`);
    expect(out).not.toContain("Old saveslot instructions.");
    expect(out).not.toContain("Nested note");
    expect(upsertSaveslotSection(out, section)).toBe(out);
  });

  it("ignores ## saveslot headings inside fenced code blocks", () => {
    const existing = [
      "# Docs",
      "",
      "```markdown",
      "## saveslot",
      "Example inside a code fence.",
      "```",
      "",
      "## Other",
      "Keep this too.",
      "",
    ].join("\n");
    const out = upsertSaveslotSection(existing, section);
    expect(out).toContain("```markdown\n## saveslot\nExample inside a code fence.\n```");
    expect(out.endsWith(`\n\n${section}\n`)).toBe(true);
    expect(upsertSaveslotSection(out, section)).toBe(out);
  });

  it("collapses duplicate ## saveslot sections to one canonical copy", () => {
    const existing = [
      "## saveslot",
      "First copy.",
      "",
      "## Middle",
      "Stay here.",
      "",
      "## saveslot",
      "Second copy.",
      "",
      "## Tail",
      "Also stay.",
      "",
    ].join("\n");
    const out = upsertSaveslotSection(existing, section);
    expect(out.match(/^## saveslot$/gm)).toHaveLength(1);
    expect(out).toContain("## Middle\nStay here.");
    expect(out).toContain("## Tail\nAlso stay.");
    expect(out).not.toContain("First copy.");
    expect(out).not.toContain("Second copy.");
  });
});

describe("applyHostRules", () => {
  it("skips when HOME and CODEX_HOME are absent from env", async () => {
    expect(hostRuleTargets("claude-code", {})).toEqual([]);
    expect(hostRuleTargets("codex", {})).toEqual([]);
    expect((await applyHostRules("claude-code", {})).status).toBe("skipped");
    expect((await applyHostRules("codex", {})).status).toBe("skipped");
  });

  it("creates CLAUDE.md and saveslot skills for claude-code, and is idempotent", async () => {
    const home = tempDir();
    const env = { HOME: home };

    expect(await hostRulesPending("claude-code", env)).toHaveLength(3);
    const first = await applyHostRules("claude-code", env);
    expect(first.status).toBe("written");
    expect(first.failed).toEqual([]);
    expect(first.written).toHaveLength(3);

    const claudeMd = join(home, ".claude", "CLAUDE.md");
    const claudeSkill = join(home, ".claude", "skills", "saveslot", "SKILL.md");
    const sharedSkill = join(home, ".agents", "skills", "saveslot", "SKILL.md");
    expect(readFileSync(claudeMd, "utf8")).toBe(`${saveslotRulesSection()}\n`);
    expect(readFileSync(claudeSkill, "utf8")).toBe(SAVESLOT_SKILL_MD);
    expect(readFileSync(sharedSkill, "utf8")).toBe(SAVESLOT_SKILL_MD);
    expect(displayRulePath(claudeMd, env)).toBe("~/.claude/CLAUDE.md");

    expect(await hostRulesPending("claude-code", env)).toEqual([]);
    const second = await applyHostRules("claude-code", env);
    expect(second.status).toBe("unchanged");
    expect(second.written).toEqual([]);
    expect(second.unchanged).toHaveLength(3);
  });

  it("respects CODEX_HOME for codex rules and skill while also installing shared skill in HOME", async () => {
    const root = tempDir();
    const home = join(root, "home");
    const codexHome = join(root, "custom-codex");
    mkdirSync(home, { recursive: true });
    const env = { HOME: home, CODEX_HOME: codexHome };

    const res = await applyHostRules("codex", env);
    expect(res.status).toBe("written");
    expect(readFileSync(join(codexHome, "AGENTS.md"), "utf8")).toContain("## saveslot");
    expect(readFileSync(join(codexHome, "skills", "saveslot", "SKILL.md"), "utf8")).toBe(
      SAVESLOT_SKILL_MD,
    );
    expect(readFileSync(join(home, ".agents", "skills", "saveslot", "SKILL.md"), "utf8")).toBe(
      SAVESLOT_SKILL_MD,
    );
  });

  it("updates a symlinked CLAUDE.md target in place without breaking the symlink", async () => {
    const home = tempDir();
    const dotfiles = join(home, "dotfiles");
    mkdirSync(dotfiles, { recursive: true });
    mkdirSync(join(home, ".claude"), { recursive: true });
    const realTarget = join(dotfiles, "CLAUDE.md");
    writeFileSync(realTarget, "# Personal\n\nKeep code clean.\n");
    const linkPath = join(home, ".claude", "CLAUDE.md");
    symlinkSync(realTarget, linkPath);

    const res = await applyHostRules("claude-code", { HOME: home });
    expect(res.status).toBe("written");
    expect(lstatSync(linkPath).isSymbolicLink()).toBe(true);
    const updated = readFileSync(realTarget, "utf8");
    expect(updated).toContain("# Personal\n\nKeep code clean.");
    expect(updated).toContain("## saveslot");
  });

  it("reports a non-fatal failure when a rule path is obstructed by a directory", async () => {
    const home = tempDir();
    mkdirSync(join(home, ".claude", "CLAUDE.md"), { recursive: true });

    const res = await applyHostRules("claude-code", { HOME: home });
    expect(res.status).toBe("failed");
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0]?.path).toBe(join(home, ".claude", "CLAUDE.md"));
    // Skill files still succeed even though CLAUDE.md was obstructed.
    expect(existsSync(join(home, ".claude", "skills", "saveslot", "SKILL.md"))).toBe(true);
  });
});
