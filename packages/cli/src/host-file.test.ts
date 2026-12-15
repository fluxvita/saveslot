// The `## saveslot` section of a host's instruction file (06-cli §3.4 «Finishing a connection»):
// found up to the next heading of the same or a higher level, `#` in code blocks not headings, the
// rest of the file left as it is; what saveslot last wrote recorded under the home; written through a
// temporary file and a rename, through a link to the file it points to.

import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyHostFile,
  applyRemove,
  hostFilePath,
  lineDiff,
  planHostFile,
  planRemove,
  recordPath,
  sectionOf,
  withoutSection,
  withSection,
} from "./host-file.ts";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "saveslot-hostfile-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SECTION = "## saveslot\nMy own things are in saveslot.\n- R1. Ask me first.";

describe("where the file is", () => {
  it("Claude Code's ~/.claude/CLAUDE.md; Codex's AGENTS.md in CODEX_HOME, or ~/.codex", () => {
    expect(hostFilePath("claude-code", { HOME: "/u" })).toBe("/u/.claude/CLAUDE.md");
    expect(hostFilePath("codex", { HOME: "/u" })).toBe("/u/.codex/AGENTS.md");
    expect(hostFilePath("codex", { HOME: "/u", CODEX_HOME: "/c" })).toBe("/c/AGENTS.md");
    expect(hostFilePath("claude-code", {})).toBeUndefined();
    expect(hostFilePath("claude-code", { HOME: "relative" })).toBeUndefined();
  });
});

describe("the section in a file", () => {
  it("runs to the next heading of the same or a higher level; a deeper one belongs to it", () => {
    const text = "# Me\n\n## saveslot\nold\n### more\nstill old\n\n## Other\nkept\n";
    expect(sectionOf(text)).toBe("## saveslot\nold\n### more\nstill old");
    expect(withSection(text, SECTION)).toBe(`# Me\n\n${SECTION}\n\n## Other\nkept\n`);
    const top = "## saveslot\nold\n# Top\nkept\n";
    expect(withSection(top, SECTION)).toBe(`${SECTION}\n\n# Top\nkept\n`);
  });

  it("a heading inside a fenced code block is not one", () => {
    const text =
      "## saveslot\nold\n```md\n## not a heading\n```\n~~~\n# nor this\n~~~\ntail\n## Next\n";
    expect(sectionOf(text)).toBe(
      "## saveslot\nold\n```md\n## not a heading\n```\n~~~\n# nor this\n~~~\ntail",
    );
    // A `## saveslot` inside a code block is not the section.
    const fenced = "# Notes\n```\n## saveslot\n```\n";
    expect(sectionOf(fenced)).toBeUndefined();
    expect(withSection(fenced, SECTION)).toBe(
      `# Notes\n\`\`\`\n## saveslot\n\`\`\`\n\n${SECTION}\n`,
    );
  });

  it("no section: added at the end after a blank line; an empty file holds only it", () => {
    expect(withSection("# Mine\nnotes\n\n\n", SECTION)).toBe(`# Mine\nnotes\n\n${SECTION}\n`);
    expect(withSection("", SECTION)).toBe(`${SECTION}\n`);
  });

  it("keeps the file's line ends, and everything around the section byte for byte", () => {
    const text = "a\r\n## saveslot\r\nold\r\n## b\r\nc\r\n";
    expect(withSection(text, SECTION)).toBe(
      `a\r\n${SECTION.split("\n").join("\r\n")}\r\n\r\n## b\r\nc\r\n`,
    );
    expect(withoutSection(text)).toBe("a\r\n## b\r\nc\r\n");
  });

  it("removed: the rest stays, blank lines at the end with it", () => {
    expect(withoutSection(`# Mine\n\n${SECTION}\n`)).toBe("# Mine\n");
    expect(withoutSection(`${SECTION}\n`)).toBe("");
    expect(withoutSection(`# A\n\n${SECTION}\n\n## B\n`)).toBe("# A\n\n## B\n");
  });
});

describe("writing it", () => {
  it("a missing file is made; the record holds the path and the hash; again: the same", async () => {
    const home = temp();
    const path = join(temp(), "sub", "CLAUDE.md");
    const plan = await planHostFile(home, path, SECTION);
    expect(plan).toMatchObject({ kind: "write", create: true });
    expect("replaces" in plan).toBe(false);
    expect(await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>)).toEqual({
      ok: true,
    });
    expect(readFileSync(path, "utf8")).toBe(`${SECTION}\n`);
    const record = JSON.parse(readFileSync(recordPath(home), "utf8"));
    expect(Object.keys(record.files)).toEqual([path]);
    expect(record.files[path].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(recordPath(home)).mode & 0o777).toBe(0o600);
    expect((await planHostFile(home, path, SECTION)).kind).toBe("same");
    // No temporary file left beside it.
    expect(readdirSync(join(path, ".."))).toEqual(["CLAUDE.md"]);
  });

  it("saveslot's own section is replaced and shown as such; the user's is shown whole", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    writeFileSync(path, "# Mine\n");
    const first = await planHostFile(home, path, SECTION);
    await applyHostFile(home, first as Extract<typeof first, { kind: "write" }>);
    const next = `${SECTION}\n- R2. More.`;
    expect(await planHostFile(home, path, next)).toMatchObject({
      kind: "write",
      replaces: { text: SECTION, own: false },
    });
    // The user edits it: theirs now.
    writeFileSync(path, readFileSync(path, "utf8").replace("Ask me first.", "Ask me twice."));
    expect(await planHostFile(home, path, next)).toMatchObject({
      kind: "write",
      replaces: { own: true },
    });
    // A section with no record of a write is the user's own.
    const other = join(temp(), "AGENTS.md");
    writeFileSync(other, "## saveslot\nmy own words\n");
    expect(await planHostFile(home, other, SECTION)).toMatchObject({
      kind: "write",
      replaces: { text: "## saveslot\nmy own words", own: true },
    });
  });

  it("through a link: the file it points to is written, the link kept", async () => {
    const home = temp();
    const d = temp();
    const real = join(d, "real.md");
    writeFileSync(real, "# Mine\n", { mode: 0o640 });
    const link = join(d, "CLAUDE.md");
    symlinkSync(real, link);
    const plan = await planHostFile(home, link, SECTION);
    expect(await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>)).toEqual({
      ok: true,
    });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe(`# Mine\n\n${SECTION}\n`);
    expect(statSync(real).mode & 0o777).toBe(0o640);
  });

  it("a file changed since it was shown, a link to nowhere, a directory: not written", async () => {
    const home = temp();
    const d = temp();
    const path = join(d, "CLAUDE.md");
    writeFileSync(path, "# Mine\n");
    const plan = await planHostFile(home, path, SECTION);
    writeFileSync(path, "# Mine, changed\n");
    expect(await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>)).toEqual({
      ok: false,
      reason: "changed",
    });
    expect(readFileSync(path, "utf8")).toBe("# Mine, changed\n");
    const dangling = join(d, "AGENTS.md");
    symlinkSync(join(d, "nowhere.md"), dangling);
    expect((await planHostFile(home, dangling, SECTION)).kind).toBe("unusable");
    mkdirSync(join(d, "dir.md"));
    expect((await planHostFile(home, join(d, "dir.md"), SECTION)).kind).toBe("unusable");
  });

  it("a directory that cannot be written: the write fails, said, nothing changed", async () => {
    const home = temp();
    const d = temp();
    const path = join(d, "ro", "CLAUDE.md");
    mkdirSync(join(d, "ro"), { mode: 0o500 });
    try {
      const plan = await planHostFile(home, path, SECTION);
      const r = await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
      expect(r).toMatchObject({ ok: false });
    } finally {
      // So that the directory can be removed.
      chmodSync(join(d, "ro"), 0o700);
    }
  });
});

describe("removing it", () => {
  it("only the section saveslot last wrote; another is shown against what saveslot wrote", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    writeFileSync(path, "# Mine\n");
    expect((await planRemove(home, path)).kind).toBe("none");
    const plan = await planHostFile(home, path, SECTION);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    writeFileSync(path, readFileSync(path, "utf8").replace("Ask me first.", "Ask me twice."));
    const differs = await planRemove(home, path);
    expect(differs).toMatchObject({ kind: "differs", last: SECTION });
    expect(readFileSync(path, "utf8")).toContain("Ask me twice.");
    writeFileSync(path, `# Mine\n\n${SECTION}\n`);
    const remove = await planRemove(home, path);
    expect(remove.kind).toBe("remove");
    expect(await applyRemove(home, remove as Extract<typeof remove, { kind: "remove" }>)).toEqual({
      ok: true,
    });
    expect(readFileSync(path, "utf8")).toBe("# Mine\n");
    expect(JSON.parse(readFileSync(recordPath(home), "utf8")).files).toEqual({});
    // A section never written by saveslot is left, with no record to show against.
    writeFileSync(path, "## saveslot\nmy own\n");
    expect(await planRemove(home, path)).toMatchObject({ kind: "differs", last: undefined });
  });

  it("the difference, line by line", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual(["  a", "- b", "+ x", "  c"]);
  });
});
