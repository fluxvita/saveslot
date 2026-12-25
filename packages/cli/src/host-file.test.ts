// The `## saveslot` section of a host's instruction file (06-cli §3.4 «Finishing a connection»):
// found up to the next heading of the same or a higher level, `#` in code blocks not headings, the
// rest of the file left as it is; what saveslot last wrote recorded under the home; written through a
// temporary file and a rename, through a link to the file it points to.

import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyHostFile,
  applyRemove,
  codexHome,
  codexHomeIgnored,
  type HostFilePlan,
  hashOf,
  hostFilePath,
  lineDiff,
  placed,
  planHostFile,
  planRemove,
  processGone,
  recordPath,
  sectionOf,
  withoutSection,
  withSection,
} from "./host-file.ts";
import { hostText } from "./texts.ts";

// realpath as it is, but for a case that makes it fail for another reason than a missing path.
const fsp = vi.hoisted(() => ({ failRealpath: undefined as string | undefined }));
vi.mock("node:fs/promises", async (actual) => {
  const real = await actual<typeof import("node:fs/promises")>();
  return {
    ...real,
    realpath: (async (p: Parameters<typeof real.realpath>[0], ...more: unknown[]) => {
      if (fsp.failRealpath !== undefined) {
        throw Object.assign(new Error(fsp.failRealpath), { code: fsp.failRealpath });
      }
      return (real.realpath as (...a: unknown[]) => Promise<string>)(p, ...more);
    }) as typeof real.realpath,
  };
});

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

  it("a relative CODEX_HOME is ignored, and known to be: ~/.codex is taken", () => {
    expect(codexHome({ HOME: "/u", CODEX_HOME: "rel/codex" })).toBe("/u/.codex");
    expect(codexHomeIgnored({ HOME: "/u", CODEX_HOME: "rel/codex" })).toBe("rel/codex");
    expect(codexHomeIgnored({ HOME: "/u", CODEX_HOME: "/c" })).toBeUndefined();
    expect(codexHomeIgnored({ HOME: "/u", CODEX_HOME: "" })).toBeUndefined();
    expect(codexHomeIgnored({ HOME: "/u" })).toBeUndefined();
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

  it("no section: added at the end after a blank line, the text before kept; an empty file holds only it", () => {
    expect(withSection("# Mine\nnotes\n", SECTION)).toBe(`# Mine\nnotes\n\n${SECTION}\n`);
    expect(withSection("# Mine\nnotes\n\n\n", SECTION)).toBe(`# Mine\nnotes\n\n\n\n${SECTION}\n`);
    expect(withSection("# Mine", SECTION)).toBe(`# Mine\n\n${SECTION}\n`);
    expect(withSection("", SECTION)).toBe(`${SECTION}\n`);
  });

  it("the bytes outside the section are never rewritten: mixed line ends, a lone CR, a BOM", () => {
    const before = "# Mine\r\none CRLF line\nan LF line\rafter a lone CR\n";
    const after = "## Other\r\nkept\n\tas is\r";
    const text = `\uFEFF${before}## saveslot\nold\n\n${after}`;
    const written = withSection(text, SECTION);
    // The section takes the file's first line end; around it, nothing moved.
    expect(written).toBe(`\uFEFF${before}${SECTION.split("\n").join("\r\n")}\r\n\r\n${after}`);
    expect(sectionOf(written)).toBe(SECTION);
    expect(withoutSection(written)).toBe(`\uFEFF${before}${after}`);
    // Written to the end and removed again: the file as it was, with no final newline too.
    for (const t of [before, `\uFEFF${before}`, "a\n\n\n", "a\r\n", "a", "a\r", "", "\uFEFF"]) {
      const p = placed(t, SECTION);
      expect(withoutSection(p.text, p.lead)).toBe(t);
    }
  });

  it("a BOM before a first-line heading: the same section, not a second one", () => {
    const text = `\uFEFF${SECTION}\n`;
    expect(sectionOf(text)).toBe(SECTION);
    expect(withSection(text, SECTION)).toBe(text);
  });

  it("a setext heading or an HTML block ends it; what follows is the user's, left as it is", () => {
    const tail = "Mine\n====\nkept\n";
    expect(sectionOf(`## saveslot\nold\n\n${tail}`)).toBe("## saveslot\nold");
    expect(withSection(`## saveslot\nold\n\n${tail}`, SECTION)).toBe(`${SECTION}\n\n${tail}`);
    expect(withoutSection(`## saveslot\nold\n\nMine\n---\nkept\n`)).toBe("Mine\n---\nkept\n");
    // A `---` after a blank line is a rule, not a heading; it stays in the section.
    expect(sectionOf("## saveslot\nold\n\n---\nmore\n")).toBe("## saveslot\nold\n\n---\nmore");
    const html = "<details>\n## mine\n</details>\n";
    expect(sectionOf(`## saveslot\nold\n${html}`)).toBe("## saveslot\nold");
    expect(withoutSection(`# A\n\n## saveslot\nold\n${html}`)).toBe(`# A\n\n${html}`);
  });

  it("a fence never closed before it: the section is still found, written once, removable", () => {
    const text = "# Notes\n```\nunclosed code\n";
    const once = withSection(text, SECTION);
    expect(once).toBe(`${text}\n${SECTION}\n`);
    expect(sectionOf(once)).toBe(SECTION);
    expect(withSection(once, SECTION)).toBe(once);
    expect(withoutSection(once, placed(text, SECTION).lead)).toBe(text);
    // A closed fence still hides a heading inside it.
    expect(sectionOf("```\n## saveslot\n```\n")).toBeUndefined();
  });

  it("keeps the file's line ends, and everything around the section byte for byte", () => {
    const text = "a\r\n## saveslot\r\nold\r\n## b\r\nc\r\n";
    expect(withSection(text, SECTION)).toBe(
      `a\r\n${SECTION.split("\n").join("\r\n")}\r\n\r\n## b\r\nc\r\n`,
    );
    expect(withoutSection(text)).toBe("a\r\n## b\r\nc\r\n");
  });

  it("removed: the rest stays; at the end, only the line ends added before it go with it", () => {
    expect(withoutSection(`# Mine\n\n${SECTION}\n`, "\n")).toBe("# Mine\n");
    expect(withoutSection(`# Mine\n\n${SECTION}\n`, "\n\n")).toBe("# Mine");
    expect(withoutSection(`${SECTION}\n`)).toBe("");
    expect(withoutSection(`# A\n\n${SECTION}\n\n## B\n`)).toBe("# A\n\n## B\n");
    // The user's own blank lines before a section that replaced theirs in place are theirs.
    expect(withoutSection(`a\n\n\n${SECTION}\n`)).toBe("a\n\n\n");
    // Text added after the section since: the line ends added before it stay.
    expect(withoutSection(`a\n\n${SECTION}\n## Later\n`, "\n\n")).toBe("a\n\n## Later\n");
  });

  it("a rule or `===` right under a list item or a quote is not a setext heading: the section goes on", () => {
    for (const rule of ["---", "===", "***"]) {
      const text = `${SECTION}\n${rule}\nmine\n`;
      expect(sectionOf(text)).toBe(`${SECTION}\n${rule}\nmine`);
      // The rule and what follows are in the section: a rewrite leaves no line of the old one behind.
      expect(withSection(text, SECTION)).toBe(`${SECTION}\n`);
    }
    expect(sectionOf("## saveslot\n> quoted\n---\nmore\n")).toBe(
      "## saveslot\n> quoted\n---\nmore",
    );
    // Lazy text under an item is in it too.
    expect(sectionOf("## saveslot\n- item\nlazy\n---\n")).toBe("## saveslot\n- item\nlazy\n---");
    // After a blank line, unindented text has left the item: `---` under it is a heading again.
    expect(sectionOf("## saveslot\n- item\n\nMine\n---\n")).toBe("## saveslot\n- item");
    expect(sectionOf("## saveslot\n- item\n\n  more of it\n---\n")).toBe(
      "## saveslot\n- item\n\n  more of it\n---",
    );
    // A heading ends the item.
    expect(sectionOf("## saveslot\n- item\n### sub\nMine\n---\n")).toBe(
      "## saveslot\n- item\n### sub",
    );
  });

  it("a blank line ends a quote, indented text after it too; a list item goes on past it", () => {
    // After a quote and a blank line, indented text is a paragraph: `---` under it is a heading.
    expect(sectionOf("## saveslot\n> quoted\n\n  Mine\n---\n")).toBe("## saveslot\n> quoted");
    expect(sectionOf("## saveslot\n> quoted\n\nMine\n---\n")).toBe("## saveslot\n> quoted");
    // A quote inside a list item: the blank line ends the quote, not the item.
    expect(sectionOf("## saveslot\n- item\n  > quoted\n\n  more\n---\n")).toBe(
      "## saveslot\n- item\n  > quoted\n\n  more\n---",
    );
  });

  it("an HTML block starts as CommonMark's do: an autolink or an inline tag in text does not end it", () => {
    for (const line of [
      "<https://example.com>",
      "<me@example.com>",
      "<span>inline</span> text",
      "<b>bold</b>",
      "<notatag",
    ])
      expect(sectionOf(`## saveslot\nold\n${line}\n`)).toBe(`## saveslot\nold\n${line}`);
    // A whole tag on its own line does not interrupt text, but starts a block after a blank line.
    expect(sectionOf("## saveslot\nold\n<span>\n")).toBe("## saveslot\nold\n<span>");
    expect(sectionOf("## saveslot\nold\n\n<span>\nmine\n")).toBe("## saveslot\nold");
    expect(sectionOf('## saveslot\nold\n\n<my-tag a="1">\n')).toBe("## saveslot\nold");
    // Types 1 to 6 end it even right under text.
    for (const line of [
      "<div>",
      "</div>",
      "<DIV class=x>",
      "<!-- c -->",
      "<?php",
      "<!DOCTYPE html>",
      "<![CDATA[",
      "<pre>",
      "<script src=a>",
      "<table/>",
      "<p",
    ])
      expect(sectionOf(`## saveslot\nold\n${line}\nmine\n`)).toBe("## saveslot\nold");
  });

  it("a lone CR is a line end, and the blank lines between the section and the next heading are kept", () => {
    const text = "intro\r\r## saveslot\rold\r\r\r## Next\rtail\r";
    expect(sectionOf(text)).toBe("## saveslot\nold");
    expect(withSection(text, SECTION)).toBe(
      `intro\r\r${SECTION.split("\n").join("\r")}\r\r\r## Next\rtail\r`,
    );
    expect(withSection("## saveslot\nold\n\n\n\n# Top\n", SECTION)).toBe(
      `${SECTION}\n\n\n\n# Top\n`,
    );
  });
  it("the blank line added before it goes on removal only while it is there: the user's own line end is kept", () => {
    for (const t of ["a\n", "a\r\n", "a\r"]) {
      const p = placed(t, SECTION);
      const eol = t.slice(1);
      // The user deleted the blank line saveslot added: the line before the section is theirs.
      const edited = p.text.replace(eol + eol, eol);
      expect(withoutSection(edited, p.lead)).toBe(t);
      expect(withoutSection(p.text, p.lead)).toBe(t);
    }
    // A file without a final newline: both added line ends go only while the blank line is there.
    expect(withoutSection(`a\n${SECTION}\n`, "\n\n")).toBe("a\n");
  });

  it("a setext heading takes its whole paragraph: the section ends before the paragraph's first line", () => {
    const text = "## saveslot\nold\n\nnote one\nnote two\n---\nmine\n";
    expect(sectionOf(text)).toBe("## saveslot\nold");
    expect(withSection(text, SECTION)).toBe(`${SECTION}\n\nnote one\nnote two\n---\nmine\n`);
    expect(withoutSection(text)).toBe("note one\nnote two\n---\nmine\n");
  });

  it("a thematic break ends a paragraph, a list item and a quote", () => {
    // After a rule, the list item is over: `Foo` and `---` are a heading that ends the section.
    expect(sectionOf("## saveslot\n- a\n---\nFoo\n---\n")).toBe("## saveslot\n- a\n---");
    expect(sectionOf("## saveslot\n> q\n***\nFoo\n===\n")).toBe("## saveslot\n> q\n***");
    // A rule is not paragraph text: `---` or `===` under it is not an underline.
    expect(sectionOf("## saveslot\nold\n\n***\n---\nmore\n")).toBe(
      "## saveslot\nold\n\n***\n---\nmore",
    );
    expect(sectionOf("## saveslot\nold\n\n---\n===\nmore\n")).toBe(
      "## saveslot\nold\n\n---\n===\nmore",
    );
    // A whole tag on its own line right after a rule starts an HTML block.
    expect(sectionOf("## saveslot\nold\n***\n<span>\nmine\n")).toBe("## saveslot\nold\n***");
  });

  it("an autolink after a blank line or right under the heading, and indented code under text, stay in it", () => {
    expect(sectionOf("## saveslot\n<https://example.com>\nmore\n")).toBe(
      "## saveslot\n<https://example.com>\nmore",
    );
    expect(sectionOf("## saveslot\nold\n\n</https://example.com>\n")).toBe(
      "## saveslot\nold\n\n</https://example.com>",
    );
    expect(sectionOf("## saveslot\nold\n\n<a/b>\n")).toBe("## saveslot\nold\n\n<a/b>");
    // Indented code is not paragraph text: a line under it is not a setext underline.
    expect(sectionOf("## saveslot\nold\n\n    code\n---\nmore\n")).toBe(
      "## saveslot\nold\n\n    code\n---\nmore",
    );
  });
});

describe("the line ends added before it, in the record", () => {
  it("kept when the user changed saveslot's section and it was rewritten: removal gives the file back", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    writeFileSync(path, "# Mine\n");
    const first = await planHostFile(home, path, SECTION);
    await applyHostFile(home, first as Extract<typeof first, { kind: "write" }>);
    writeFileSync(path, readFileSync(path, "utf8").replace("Ask me first.", "Ask me twice."));
    const again = await planHostFile(home, path, SECTION);
    expect(again).toMatchObject({ kind: "write", replaces: { own: true } });
    await applyHostFile(home, again as Extract<typeof again, { kind: "write" }>);
    const removal = await planRemove(home, path);
    expect(removal.kind).toBe("remove");
    await applyRemove(home, removal as Extract<typeof removal, { kind: "remove" }>);
    expect(readFileSync(path, "utf8")).toBe("# Mine\n");
  });

  it("a recorded lead that is not only line ends is ignored", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    writeFileSync(path, "# Mine\n");
    const first = await planHostFile(home, path, SECTION);
    await applyHostFile(home, first as Extract<typeof first, { kind: "write" }>);
    const record = JSON.parse(readFileSync(recordPath(home), "utf8"));
    record.files[realpathSync(path)].lead = "Mine\n\n";
    writeFileSync(recordPath(home), JSON.stringify(record));
    const removal = await planRemove(home, path);
    await applyRemove(home, removal as Extract<typeof removal, { kind: "remove" }>);
    expect(readFileSync(path, "utf8")).toBe("# Mine\n\n");
  });
});

describe("saveslot's own text", () => {
  it("is one whole section for every language and set of scopes: no line of it ends it", () => {
    const all = ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"] as const;
    let n = 0;
    for (const lang of ["en", "zh-CN"] as const)
      for (let mask = 1; mask < 1 << all.length; mask++)
        for (const range of ["all", "scoped"] as const) {
          const scopes = all.filter((_, i) => (mask & (1 << i)) !== 0);
          const text = hostText(lang, scopes, range).join("\n");
          expect(sectionOf(`${withSection("# Mine\n", text)}\n## Next\n`)).toBe(text);
          n++;
        }
    expect(n).toBe(60);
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
    // By the path with its links resolved (the temporary directory may itself be under a link).
    const key = realpathSync(path);
    expect(Object.keys(record.files)).toEqual([key]);
    expect(record.files[key].sha256).toMatch(/^[0-9a-f]{64}$/);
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

  it("two links to one file: one record, saveslot's section known by either", async () => {
    const home = temp();
    const d = temp();
    const real = join(d, "shared.md");
    writeFileSync(real, "# Mine\n");
    const claude = join(d, "CLAUDE.md");
    const codex = join(d, "AGENTS.md");
    symlinkSync(real, claude);
    symlinkSync(real, codex);
    const plan = await planHostFile(home, claude, SECTION);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    // The other host's file shows the same section as saveslot's: replaced without a warning.
    const next = `${SECTION}\n- R2. More.`;
    expect(await planHostFile(home, codex, next)).toMatchObject({
      kind: "write",
      replaces: { text: SECTION, own: false },
    });
    expect((await planRemove(home, codex)).kind).toBe("remove");
    const record = JSON.parse(readFileSync(recordPath(home), "utf8"));
    expect(Object.keys(record.files)).toEqual([realpathSync(real)]);
  });

  it("a file in directories not made yet, under a linked parent: the same key before and after", async () => {
    const home = temp();
    const real = temp();
    const linked = join(temp(), "home");
    symlinkSync(real, linked);
    // Neither the file nor its directory exists; the write creates both.
    const path = join(linked, ".claude", "CLAUDE.md");
    const plan = await planHostFile(home, path, SECTION);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    const record = JSON.parse(readFileSync(recordPath(home), "utf8"));
    expect(Object.keys(record.files)).toEqual([realpathSync(path)]);
    // Known as saveslot's: rewritten without a warning, and removable.
    expect(await planHostFile(home, path, `${SECTION}\n- R2. More.`)).toMatchObject({
      kind: "write",
      replaces: { text: SECTION, own: false },
    });
    expect((await planRemove(home, path)).kind).toBe("remove");
  });

  it("a path that cannot be resolved for another reason than a missing part: not written or removed by a guessed key", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    fsp.failRealpath = "EACCES";
    try {
      expect(await planHostFile(home, path, SECTION)).toEqual({
        kind: "unusable",
        path,
        reason: "EACCES",
      });
    } finally {
      fsp.failRealpath = undefined;
    }
    writeFileSync(path, `${SECTION}\n`);
    fsp.failRealpath = "ELOOP";
    try {
      expect(await planRemove(home, path)).toEqual({ kind: "unusable", path, reason: "ELOOP" });
    } finally {
      fsp.failRealpath = undefined;
    }
    expect(existsSync(recordPath(home))).toBe(false);
  });

  it("through a temporary file renamed over it, never in place: a hard link keeps the old text", async () => {
    const home = temp();
    const d = temp();
    const path = join(d, "CLAUDE.md");
    writeFileSync(path, "# Mine\n");
    const other = join(d, "hard.md");
    linkSync(path, other);
    const plan = await planHostFile(home, path, SECTION);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    expect(readFileSync(path, "utf8")).toBe(`# Mine\n\n${SECTION}\n`);
    // Written in place, the other link would show the new text too.
    expect(readFileSync(other, "utf8")).toBe("# Mine\n");
  });

  it("a new file takes what the umask leaves; an existing one keeps its bits", async () => {
    const home = temp();
    const d = temp();
    const path = join(d, "CLAUDE.md");
    const was = process.umask(0o077);
    try {
      const plan = await planHostFile(home, path, SECTION);
      await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    } finally {
      process.umask(was);
    }
    expect(statSync(path).mode & 0o777).toBe(0o600);
    chmodSync(path, 0o640);
    const plan = await planHostFile(home, path, `${SECTION}\n- R2. More.`);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    expect(statSync(path).mode & 0o777).toBe(0o640);
  });

  it("temporary files a crashed write left are removed; a running process's are not", async () => {
    const home = temp();
    const d = temp();
    const path = join(d, "CLAUDE.md");
    // A process ID no process has: beyond the largest any system gives.
    const gone = join(d, ".saveslot-2147483646-0123456789ab.tmp");
    const live = join(d, `.saveslot-${process.pid}-0123456789ab.tmp`);
    const user = join(d, ".saveslot-notes.tmp");
    for (const f of [gone, live, user]) writeFileSync(f, "half");
    const plan = await planHostFile(home, path, SECTION);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    expect(readdirSync(d).sort()).toEqual(
      [".saveslot-notes.tmp", `.saveslot-${process.pid}-0123456789ab.tmp`, "CLAUDE.md"].sort(),
    );
  });

  it("a process signal 0 cannot reach (another user's) counts as running; only no such process is gone", () => {
    const kill = vi.spyOn(process, "kill");
    try {
      const fail = (code: string) => () => {
        throw Object.assign(new Error(code), { code });
      };
      kill.mockImplementation(fail("EPERM"));
      expect(processGone(4242)).toBe(false);
      kill.mockImplementation(fail("ESRCH"));
      expect(processGone(4242)).toBe(true);
      kill.mockImplementation(() => true);
      expect(processGone(4242)).toBe(false);
    } finally {
      kill.mockRestore();
    }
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

describe("files left as they are", () => {
  it("a file the user made read-only: not written, not replaced, said", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    writeFileSync(path, "# Mine\n", { mode: 0o444 });
    try {
      expect(await planHostFile(home, path, SECTION)).toEqual({
        kind: "unusable",
        path,
        reason: "read-only",
      });
      expect((await planRemove(home, path)).kind).toBe("unusable");
      expect(readFileSync(path, "utf8")).toBe("# Mine\n");
      expect(statSync(path).mode & 0o777).toBe(0o444);
    } finally {
      chmodSync(path, 0o644);
    }
  });

  it("a file that is not UTF-8: not written, its bytes kept", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    const bytes = Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]);
    writeFileSync(path, bytes);
    expect(await planHostFile(home, path, SECTION)).toEqual({
      kind: "unusable",
      path,
      reason: "not UTF-8",
    });
    expect(readFileSync(path).equals(bytes)).toBe(true);
  });

  it("written, rewritten and removed: the file as it was before, byte for byte", async () => {
    for (const before of ["# Mine", "# Mine\n", "a\n\n", "a\r\n\r\n\r\n", "a\r", "", "\uFEFF"]) {
      const home = temp();
      const path = join(temp(), "CLAUDE.md");
      writeFileSync(path, before);
      for (const section of [SECTION, `${SECTION}\n- R2. More.`]) {
        const plan = await planHostFile(home, path, section);
        expect(await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>)).toEqual({
          ok: true,
        });
      }
      const removal = await planRemove(home, path);
      expect(removal.kind).toBe("remove");
      await applyRemove(home, removal as Extract<typeof removal, { kind: "remove" }>);
      expect(readFileSync(path, "utf8")).toBe(before);
    }
  });

  it("a BOM and mixed line ends survive a write and a removal, byte for byte", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    const bytes = Buffer.from("\uFEFF# Mine\r\nend\n", "utf8");
    writeFileSync(path, bytes);
    const plan = await planHostFile(home, path, SECTION);
    await applyHostFile(home, plan as Extract<typeof plan, { kind: "write" }>);
    const removal = await planRemove(home, path);
    expect(removal.kind).toBe("remove");
    await applyRemove(home, removal as Extract<typeof removal, { kind: "remove" }>);
    expect(readFileSync(path).equals(bytes)).toBe(true);
  });
});

describe("a write stopped part way", () => {
  it("a write that fails after the record: the record already holds the new section, keeping the old as prior", async () => {
    const home = temp();
    const d = temp();
    const dir = join(d, "host");
    mkdirSync(dir);
    const path = join(dir, "CLAUDE.md");
    writeFileSync(path, "# Mine");
    const first = await planHostFile(home, path, SECTION);
    await applyHostFile(home, first as Extract<typeof first, { kind: "write" }>);
    const next = `${SECTION}\n- R2. More.`;
    const plan = (await planHostFile(home, path, next)) as Extract<HostFilePlan, { kind: "write" }>;
    // The file's directory cannot take the temporary file: the write fails after the record.
    chmodSync(dir, 0o500);
    try {
      expect(await applyHostFile(home, plan)).toMatchObject({ ok: false });
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(JSON.parse(readFileSync(recordPath(home), "utf8")).files[path]).toEqual({
      sha256: hashOf(next),
      text: next,
      prior: { sha256: hashOf(SECTION), text: SECTION },
      lead: "\n\n",
    });
    expect(readFileSync(path, "utf8")).toBe(`# Mine\n\n${SECTION}\n`);
    expect((await planRemove(home, path)).kind).toBe("remove");
  });

  it("the record is written first, keeping what it replaces; the file's section stays saveslot's", async () => {
    const home = temp();
    const path = join(temp(), "CLAUDE.md");
    const first = await planHostFile(home, path, SECTION);
    await applyHostFile(home, first as Extract<typeof first, { kind: "write" }>);
    const next = `${SECTION}\n- R2. More.`;
    const plan = (await planHostFile(home, path, next)) as Extract<HostFilePlan, { kind: "write" }>;
    // Stopped after the record and before the file: the record is ahead of the file.
    const record = JSON.parse(readFileSync(recordPath(home), "utf8"));
    const entry = record.files[realpathSync(path)];
    writeFileSync(
      recordPath(home),
      JSON.stringify({
        files: {
          [realpathSync(path)]: {
            sha256: hashOf(next),
            text: next,
            prior: { sha256: entry.sha256, text: entry.text },
          },
        },
      }),
    );
    // The section in the file is still known as saveslot's: replaced as such, and removable.
    expect(await planHostFile(home, path, next)).toMatchObject({
      kind: "write",
      replaces: { text: SECTION, own: false },
    });
    expect((await planRemove(home, path)).kind).toBe("remove");
    // Written again, then finished: only the new section is recorded.
    expect(await applyHostFile(home, plan)).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(recordPath(home), "utf8")).files[path]).toEqual({
      sha256: hashOf(next),
      text: next,
    });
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
