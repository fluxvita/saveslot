// `saveslot snippet --write | --remove` (06-cli §3.4) and `saveslot skill`, `skill install`,
// `skill uninstall` (06-cli §3.5) as commands: shown and agreed first (Enter is yes), `--yes` with no
// terminal, and without either not done (8); only saveslot's own section and directory touched.

import {
  chmodSync,
  existsSync,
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
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "./run.ts";
import { MANIFEST } from "./skill.ts";
import { hostText, TEXTS } from "./texts.ts";

const SOURCE = fileURLToPath(new URL("../../../skills/saveslot", import.meta.url));
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "saveslot-hostcmd-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SECTION = hostText("en", ["saveslot.read", "saveslot.write", "saveslot.schema"], "all").join(
  "\n",
);

async function cli(
  argv: string[],
  o: { user: string; answers?: string[]; asked?: string[]; skill?: boolean; env?: object },
) {
  let out = "";
  let err = "";
  const code = await run(
    ["--home", join(o.user, ".saveslot"), ...argv],
    { HOME: o.user, ...o.env },
    {
      out: (s) => {
        out += s;
        return Promise.resolve(true);
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
      ...(o.skill === false ? {} : { skill: { dir: SOURCE, version: "9.8.0" } }),
      ...(o.answers !== undefined
        ? {
            stdinIsTTY: true,
            ask: async (prompt: string) => {
              o.asked?.push(prompt.replace(/<\/?untrusted-data-[0-9a-f]+>/g, ""));
              return o.answers?.shift();
            },
          }
        : {}),
    },
  );
  // The paths are written as untrusted values, tagged where stdout is no terminal.
  const plain = (x: string) => x.replace(/<\/?untrusted-data-[0-9a-f]+>/g, "");
  return { code, out: plain(out), err: plain(err) };
}

describe("snippet --write", () => {
  it("shows the file and the whole section, asks, writes; again: already there", async () => {
    const user = temp();
    const asked: string[] = [];
    const r = await cli(["snippet", "claude-code", "--write"], { user, answers: [""], asked });
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(asked[0]).toContain(`${TEXTS.finishCreate} ${join(user, ".claude", "CLAUDE.md")}:`);
    for (const l of SECTION.split("\n")) expect(asked[0]).toContain(`    ${l}`);
    expect(asked[0]).toContain(`${TEXTS.writeAsk} [Y/n] `);
    expect(r.out).toContain(TEXTS.finishWrote);
    expect(readFileSync(join(user, ".claude", "CLAUDE.md"), "utf8")).toBe(`${SECTION}\n`);
    const again = await cli(["snippet", "claude-code", "--write"], { user, answers: [] });
    expect(again.code).toBe(0);
    expect(again.out).toContain(TEXTS.finishSame);
  });

  it("the user's own section is shown whole as what would be replaced; n keeps it", async () => {
    const user = temp();
    const file = join(user, ".codex", "AGENTS.md");
    mkdirSync(join(user, ".codex"));
    writeFileSync(file, "# Mine\n\n## saveslot\nmy own words\n\n## After\nkept\n");
    const asked: string[] = [];
    const r = await cli(["snippet", "codex", "--write"], { user, answers: ["n"], asked });
    expect(r.code).toBe(8);
    expect(asked[0]).toContain(TEXTS.finishReplacesOwn);
    expect(asked[0]).toContain("    my own words");
    expect(readFileSync(file, "utf8")).toBe(
      "# Mine\n\n## saveslot\nmy own words\n\n## After\nkept\n",
    );
    const yes = await cli(["snippet", "codex", "--write", "--yes"], { user });
    expect(yes.code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(`# Mine\n\n${SECTION}\n\n## After\nkept\n`);
  });

  it("CODEX_HOME's AGENTS.md for Codex", async () => {
    const user = temp();
    const codex = join(user, "codex-home");
    const r = await cli(["snippet", "codex", "--write", "--yes"], {
      user,
      env: { CODEX_HOME: codex },
    });
    expect(r.code).toBe(0);
    expect(readFileSync(join(codex, "AGENTS.md"), "utf8")).toBe(`${SECTION}\n`);
  });

  it("a relative CODEX_HOME: ignored, ~/.codex/AGENTS.md written, and said; --remove says it too", async () => {
    const user = temp();
    const note = TEXTS.codexHomeIgnored("codex-home");
    const asked: string[] = [];
    const r = await cli(["snippet", "codex", "--write"], {
      user,
      env: { CODEX_HOME: "codex-home" },
      answers: ["y"],
      asked,
    });
    expect(r.code).toBe(0);
    expect(asked[0]).toContain(note);
    expect(r.out).toContain(note);
    expect(readFileSync(join(user, ".codex", "AGENTS.md"), "utf8")).toBe(`${SECTION}\n`);
    const removed = await cli(["snippet", "codex", "--remove", "--yes"], {
      user,
      env: { CODEX_HOME: "codex-home" },
    });
    expect(removed.code).toBe(0);
    expect(removed.err).toContain(note);
    // An absolute one, or none: nothing said.
    const plain = await cli(["snippet", "codex", "--write", "--yes"], { user });
    expect(plain.out).not.toContain("CODEX_HOME");
  });

  it("no terminal and no --yes: shown on stderr, not done, 8", async () => {
    const user = temp();
    const r = await cli(["snippet", "claude-code", "--write"], { user });
    expect(r.code).toBe(8);
    expect(r.err).toContain(TEXTS.finishCreate);
    expect(existsSync(join(user, ".claude", "CLAUDE.md"))).toBe(false);
  });

  it("a write that fails: said, with the text to place, 1", async () => {
    const user = temp();
    // A directory where the file would be.
    mkdirSync(join(user, ".claude", "CLAUDE.md"), { recursive: true });
    const r = await cli(["snippet", "claude-code", "--write", "--yes"], { user });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TEXTS.finishWriteFailed);
    expect(r.out).toContain(SECTION.split("\n")[1]);
  });

  it("only for a host whose file saveslot writes, and not with --remove", async () => {
    const user = temp();
    for (const argv of [
      ["snippet", "cursor", "--write"],
      ["snippet", "--write"],
      ["snippet", "claude-code", "--write", "--remove"],
      ["snippet", "--remove"],
    ]) {
      const r = await cli(argv, { user });
      expect([argv.join(" "), r.code]).toEqual([argv.join(" "), 2]);
    }
    expect((await cli(["snippet", "claude-code", "--yes"], { user })).code).toBe(0);
  });
});

describe("snippet --remove", () => {
  it("takes out the section saveslot wrote, the rest kept; either way round", async () => {
    const user = temp();
    const file = join(user, ".claude", "CLAUDE.md");
    mkdirSync(join(user, ".claude"));
    writeFileSync(file, "# Mine\n");
    await cli(["snippet", "claude-code", "--write", "--yes"], { user });
    const r = await cli(["snippet", "claude-code", "--remove"], { user, answers: ["y"] });
    expect([r.code, r.out]).toEqual([0, `${TEXTS.removed} ${file}\n`]);
    expect(readFileSync(file, "utf8")).toBe("# Mine\n");
    await cli(["snippet", "claude-code", "--write", "--yes"], { user });
    const before = await cli(["snippet", "--remove", "claude-code", "--yes"], { user });
    expect(before.code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe("# Mine\n");
    const none = await cli(["snippet", "claude-code", "--remove", "--yes"], { user });
    expect([none.code, none.out]).toEqual([0, `${TEXTS.removeNone} ${file}\n`]);
  });

  it("a section edited since, or never written by saveslot: left, the difference shown, 1", async () => {
    const user = temp();
    const file = join(user, ".claude", "CLAUDE.md");
    await cli(["snippet", "claude-code", "--write", "--yes"], { user });
    const edited = readFileSync(file, "utf8").replace("My own things", "My things");
    writeFileSync(file, edited);
    const r = await cli(["snippet", "claude-code", "--remove", "--yes"], { user });
    expect(r.code).toBe(5);
    expect(r.err).toContain(TEXTS.removeDiffers);
    expect(r.err).toContain("- My own things");
    expect(r.err).toContain("+ My things");
    expect(readFileSync(file, "utf8")).toBe(edited);
    const other = temp();
    mkdirSync(join(other, ".claude"));
    writeFileSync(join(other, ".claude", "CLAUDE.md"), "## saveslot\nmine\n");
    const own = await cli(["snippet", "claude-code", "--remove", "--yes"], { user: other });
    expect(own.code).toBe(5);
    expect(own.err).toContain(TEXTS.removeNoRecord);
  });
});

describe("skill", () => {
  it("prints the body, or the directory; with no skill in the installation, says so", async () => {
    const user = temp();
    const body = await cli(["skill"], { user });
    expect(body.code).toBe(0);
    // Between the first and the end line (06 §3.5); the files carry neither.
    expect(body.out).toBe(
      `${TEXTS.agentOutStart("skill", "9.8.0")}\n\n${readFileSync(join(SOURCE, "SKILL.md"), "utf8")}\n[saveslot:end] skill 9.8.0\n`,
    );
    expect(JSON.parse((await cli(["skill", "--json"], { user })).out).skill).toBe(
      readFileSync(join(SOURCE, "SKILL.md"), "utf8"),
    );
    const path = await cli(["skill", "--path"], { user });
    expect(path.out).toBe(`${SOURCE}\n`);
    const none = await cli(["skill"], { user, skill: false });
    expect(none.code).toBe(1);
    expect(none.err).toContain(TEXTS.skillMissing);
    expect((await cli(["skill", "claude-code"], { user })).code).toBe(2);
  });

  it("--out: the files skill install installs, without the manifest, only into an empty directory", async () => {
    const user = temp();
    const out = join(user, "build", "skill");
    const r = await cli(["skill", "--out", out, "--host", "codex"], { user });
    expect([r.code, r.out]).toEqual([0, `${TEXTS.skillWritten} ${out}\n`]);
    const installed = await cli(["skill", "install", "codex", "--yes"], { user });
    expect(installed.code).toBe(0);
    const dir = join(user, ".codex", "skills", "saveslot");
    for (const f of readdirSync(out, { recursive: true }) as string[])
      if (statSync(join(out, f)).isFile())
        expect(readFileSync(join(out, f), "utf8"), f).toBe(readFileSync(join(dir, f), "utf8"));
    expect(readdirSync(out)).not.toContain(MANIFEST);
    expect(readFileSync(join(out, "SKILL.md"), "utf8")).not.toContain("[saveslot:");
    // Not empty now: nothing written, exit 5; the files stay as they were.
    writeFileSync(join(out, "SKILL.md"), "mine");
    const again = await cli(["skill", "--out", out], { user });
    expect([again.code, again.err]).toEqual([5, `${out}: ${TEXTS.skillOutNotEmpty}\n`]);
    expect(readFileSync(join(out, "SKILL.md"), "utf8")).toBe("mine");
    // Neither a file, nor a link (to an empty directory or to nothing): left alone, exit 5.
    const file = join(user, "a-file");
    writeFileSync(file, "mine");
    const emptyDir = join(user, "empty");
    mkdirSync(emptyDir);
    const linked = join(user, "linked");
    symlinkSync(emptyDir, linked);
    const dangling = join(user, "dangling");
    symlinkSync(join(user, "nowhere"), dangling);
    for (const target of [file, linked, dangling]) {
      const r = await cli(["skill", "--out", target], { user });
      expect([r.code, r.err], target).toEqual([5, `${target}: ${TEXTS.skillOutNotEmpty}\n`]);
    }
    expect(readFileSync(file, "utf8")).toBe("mine");
    expect(readdirSync(emptyDir)).toEqual([]);
    expect(existsSync(join(user, "nowhere"))).toBe(false);
    // Under a parent saveslot may not write in: a permission error, exit 1, not a bug.
    if (process.getuid?.() !== 0) {
      const locked = join(user, "locked");
      mkdirSync(locked, { mode: 0o500 });
      try {
        const r = await cli(["skill", "--out", join(locked, "skill"), "--json"], { user });
        expect(r.code).toBe(1);
        expect(JSON.parse(r.out)).toEqual({
          dir: join(locked, "skill"),
          written: false,
          why: "denied",
        });
      } finally {
        chmodSync(locked, 0o700);
      }
      expect(readdirSync(locked)).toEqual([]);
    }
    for (const bad of [
      ["skill", "--out", ""],
      ["skill", "--host", "codex"],
      ["skill", "--out", out, "--host", "cursor"],
      ["skill", "--out", out, "--path"],
      ["skill", "--out", out, "--host", "codex", "--host", "claude-code"],
    ])
      expect((await cli(bad, { user })).code, bad.join(" ")).toBe(2);
  });

  it("install: the directory and its files shown, asked, written with a manifest", async () => {
    const user = temp();
    const dir = join(user, ".claude", "skills", "saveslot");
    const asked: string[] = [];
    const r = await cli(["skill", "install", "claude-code"], { user, answers: [""], asked });
    expect(r.code).toBe(0);
    expect(asked[0]).toContain(`${TEXTS.skillWillInstall} ${dir}:`);
    expect(asked[0]).toContain("    SKILL.md");
    expect(r.out).toBe(`${TEXTS.skillInstalled} ${dir}\n`);
    expect(JSON.parse(readFileSync(join(dir, MANIFEST), "utf8")).saveslot).toBe("9.8.0");
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toContain('saveslot-version: "9.8.0"');
    const again = await cli(["skill", "install", "claude-code"], { user });
    expect([again.code, again.out]).toEqual([0, `${TEXTS.skillSame} ${dir}\n`]);
  });

  it("Codex: its own home only, never ~/.agents/skills", async () => {
    const user = temp();
    const r = await cli(["skill", "install", "codex", "--yes"], { user });
    expect(r.code).toBe(0);
    expect(existsSync(join(user, ".codex", "skills", "saveslot", "SKILL.md"))).toBe(true);
    expect(existsSync(join(user, ".agents"))).toBe(false);
  });

  it("Codex refused under a relative CODEX_HOME: the note is said too", async () => {
    const user = temp();
    const dir = join(user, ".codex", "skills", "saveslot");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "the user's own\n");
    const r = await cli(["skill", "install", "codex", "--yes"], {
      user,
      env: { CODEX_HOME: "codex-home" },
    });
    expect(r.code).toBe(5);
    expect(r.err).toContain(TEXTS.codexHomeIgnored("codex-home"));
    expect(r.err).toContain(TEXTS.skillForeign);
  });

  it("no terminal and no --yes: not done, 8; an edited one, the user's, a link: left, 1", async () => {
    const user = temp();
    const dir = join(user, ".claude", "skills", "saveslot");
    expect((await cli(["skill", "install", "claude-code"], { user })).code).toBe(8);
    expect(existsSync(dir)).toBe(false);
    await cli(["skill", "install", "claude-code", "--yes"], { user });
    writeFileSync(join(dir, "notes.md"), "mine\n");
    const edited = await cli(["skill", "install", "claude-code", "--yes"], { user });
    expect(edited.code).toBe(5);
    expect(edited.err).toContain(TEXTS.skillEdited("claude-code"));
    const linked = temp();
    mkdirSync(join(linked, ".claude", "skills"), { recursive: true });
    symlinkSync(dir, join(linked, ".claude", "skills", "saveslot"));
    const link = await cli(["skill", "install", "claude-code", "--yes"], { user: linked });
    expect(link.code).toBe(5);
    expect(link.err).toContain(TEXTS.skillIsLink);
  });

  it("uninstall: saveslot's unedited one; an edited one only with --force; never the user's", async () => {
    const user = temp();
    const dir = join(user, ".claude", "skills", "saveslot");
    await cli(["skill", "install", "claude-code", "--yes"], { user });
    const r = await cli(["skill", "uninstall", "claude-code"], { user, answers: ["y"] });
    expect([r.code, r.out]).toEqual([0, `${TEXTS.skillRemoved} ${dir}\n`]);
    expect(existsSync(dir)).toBe(false);
    await cli(["skill", "install", "claude-code", "--yes"], { user });
    writeFileSync(join(dir, "SKILL.md"), "mine\n");
    expect((await cli(["skill", "uninstall", "claude-code", "--yes"], { user })).code).toBe(5);
    expect(existsSync(dir)).toBe(true);
    expect(
      (await cli(["skill", "uninstall", "claude-code", "--yes", "--force"], { user })).code,
    ).toBe(0);
    expect(existsSync(dir)).toBe(false);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "the user's own\n");
    const own = await cli(["skill", "uninstall", "claude-code", "--yes", "--force"], { user });
    expect(own.code).toBe(5);
    expect(own.err).toContain(TEXTS.skillForeign);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("the user's own\n");
    expect((await cli(["skill", "install", "--yes", "--force"], { user })).code).toBe(2);
  });
});
