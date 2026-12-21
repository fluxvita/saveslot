// `saveslot skill install | uninstall <host> --skill <id>` (06-cli §3.5 «An official skill»): the
// skill read from the service, `SKILL.md` and its list of files first, then each other file; shown
// and agreed first; installed as saveslot's own skill is (a manifest, replaced only when unedited),
// in a directory named after the id, beside saveslot's own; an answer that cannot be installed, a
// hidden or unknown id, writes nothing.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  isOfficialId,
  officialSkillFiles,
  SkillAnswerBad,
  safeSkillPath,
} from "./official-skill.ts";
import { run } from "./run.ts";
import { MANIFEST } from "./skill.ts";
import { TEXTS } from "./texts.ts";

const SOURCE = fileURLToPath(new URL("../../../skills/saveslot", import.meta.url));
const SESSION = `sls_${"S".repeat(43)}`;
const root = mkdtempSync(join(tmpdir(), "saveslot-official-skill-"));
const home = join(root, "home");
let server: Server;
const seen: string[] = [];

/** The skill the service serves: its files by path. */
let served: Record<string, string>;
/** The file list the service gives, when not the served files' paths. */
let listed: string[] | undefined;

const SKILL_MD = "---\nname: fitness-log\ndescription: Records workouts.\n---\n\n# Health Log\n";

const json = (res: ServerResponse, status: number, v: unknown): void => {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
};

function answer(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://x");
  const m = /^\/v1\/skills\/([^/]+)$/.exec(url.pathname);
  if (m === null || decodeURIComponent(m[1] as string) !== "fitness-log") {
    json(res, 404, {
      error: { code: "not_found", message: "no such skill", details: { reason: "skill" } },
    });
    return;
  }
  const file = url.searchParams.get("file") ?? "SKILL.md";
  const text = served[file];
  if (text === undefined) {
    json(res, 404, {
      error: { code: "not_found", message: "no such file", details: { reason: "skill_file" } },
    });
    return;
  }
  json(res, 200, {
    id: "fitness-log",
    file,
    text,
    files: listed ?? Object.keys(served).sort(),
  });
}

beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "credentials", "session"), SESSION, { mode: 0o600 });
  server = createServer((req, res) => {
    seen.push(req.url ?? "");
    req.resume();
    req.on("end", () => answer(req, res));
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  seen.length = 0;
  listed = undefined;
  served = {
    "SKILL.md": SKILL_MD,
    "console.json": "{}\n",
    "references/table-schemas/memory.json": '{"table":"memory"}\n',
  };
});

let users = 0;
const newUser = (): string => {
  const d = join(root, `user-${users++}`);
  mkdirSync(d);
  return d;
};

async function cli(
  argv: string[],
  o: { user: string; answers?: string[]; asked?: string[]; env?: object },
): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await run(
    ["--home", home, ...argv],
    { HOME: o.user, ...o.env },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
      skill: { dir: SOURCE, version: "9.8.0" },
      ...(o.answers !== undefined
        ? {
            stdinIsTTY: true,
            ask: async (prompt: string) => {
              o.asked?.push(prompt.replace(/<\/?untrusted-data-[0-9a-f]+>/g, ""));
              return o.answers?.shift();
            },
          }
        : { stdinIsTTY: false }),
    },
  );
  const plain = (x: string) => x.replace(/<\/?untrusted-data-[0-9a-f]+>/g, "");
  return { code, out: plain(out), err: plain(err) };
}

const skillDir = (user: string, id = "fitness-log") => join(user, ".claude", "skills", id);

describe("skill install --skill", () => {
  it("reads SKILL.md and its list, then each file; shows them, asks, writes with a manifest", async () => {
    const user = newUser();
    const dir = skillDir(user);
    const asked: string[] = [];
    const r = await cli(["skill", "install", "claude-code", "--skill", "fitness-log"], {
      user,
      answers: [""],
      asked,
    });
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(seen).toEqual([
      "/v1/skills/fitness-log",
      "/v1/skills/fitness-log?file=console.json",
      "/v1/skills/fitness-log?file=references%2Ftable-schemas%2Fmemory.json",
    ]);
    expect(asked[0]).toContain(`${TEXTS.officialWillInstall("fitness-log")} ${dir}:`);
    for (const f of Object.keys(served)) expect(asked[0]).toContain(`    ${f}`);
    expect(r.out).toBe(`${TEXTS.officialInstalled("fitness-log")} ${dir}\n`);
    const manifest = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8"));
    expect(manifest.saveslot).toBe("9.8.0");
    expect(Object.keys(manifest.files).sort()).toEqual(Object.keys(served).sort());
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toContain('saveslot-version: "9.8.0"');
    expect(readFileSync(join(dir, "references/table-schemas/memory.json"), "utf8")).toBe(
      served["references/table-schemas/memory.json"],
    );
    const again = await cli(
      ["skill", "install", "claude-code", "--skill", "fitness-log", "--json"],
      { user },
    );
    expect(again.code).toBe(0);
    expect(JSON.parse(again.out)).toEqual({
      host: "claude-code",
      skill: "fitness-log",
      dir,
      installed: true,
      version: "9.8.0",
    });
  });

  it("sits beside saveslot's own skill; neither replaces the other", async () => {
    const user = newUser();
    expect((await cli(["skill", "install", "claude-code", "--yes"], { user })).code).toBe(0);
    const r = await cli(["skill", "install", "claude-code", "--skill", "fitness-log", "--yes"], {
      user,
    });
    expect(r.code).toBe(0);
    expect(existsSync(join(skillDir(user, "saveslot"), "SKILL.md"))).toBe(true);
    expect(existsSync(join(skillDir(user), "SKILL.md"))).toBe(true);
    const gone = await cli(
      ["skill", "uninstall", "claude-code", "--skill", "fitness-log", "--yes"],
      {
        user,
      },
    );
    expect(gone.code).toBe(0);
    expect(existsSync(skillDir(user))).toBe(false);
    expect(existsSync(join(skillDir(user, "saveslot"), "SKILL.md"))).toBe(true);
  });

  it("the service's text changed: an update in place, shown as one", async () => {
    const user = newUser();
    const dir = skillDir(user);
    await cli(["skill", "install", "claude-code", "--skill", "fitness-log", "--yes"], { user });
    served["console.json"] = '{"v":2}\n';
    delete served["references/table-schemas/memory.json"];
    const asked: string[] = [];
    const r = await cli(["skill", "install", "claude-code", "--skill", "fitness-log"], {
      user,
      answers: ["y"],
      asked,
    });
    expect(r.code).toBe(0);
    expect(asked[0]).toContain(`${TEXTS.officialWillUpdate("fitness-log")} ${dir}`);
    expect(r.out).toBe(`${TEXTS.officialUpdated("fitness-log")} ${dir}\n`);
    expect(readFileSync(join(dir, "console.json"), "utf8")).toBe('{"v":2}\n');
    expect(existsSync(join(dir, "references"))).toBe(false);
  });

  it("Codex: its own home only, never ~/.agents/skills", async () => {
    const user = newUser();
    const r = await cli(["skill", "install", "codex", "--skill", "fitness-log", "--yes"], { user });
    expect(r.code).toBe(0);
    expect(existsSync(join(user, ".codex", "skills", "fitness-log", "SKILL.md"))).toBe(true);
    expect(existsSync(join(user, ".agents"))).toBe(false);
  });

  it("no terminal and no --yes: not done, 8; edited, the user's own, a link: left, 5", async () => {
    const user = newUser();
    const dir = skillDir(user);
    const argv = ["skill", "install", "claude-code", "--skill", "fitness-log"];
    expect((await cli(argv, { user })).code).toBe(8);
    expect(existsSync(dir)).toBe(false);
    await cli([...argv, "--yes"], { user });
    writeFileSync(join(dir, "notes.md"), "mine\n");
    const edited = await cli([...argv, "--yes"], { user });
    expect(edited.code).toBe(5);
    expect(edited.err).toContain(TEXTS.skillEdited("claude-code", "fitness-log"));
    expect(edited.err).toContain("--skill fitness-log --force");
    expect(readFileSync(join(dir, "notes.md"), "utf8")).toBe("mine\n");

    const own = newUser();
    mkdirSync(skillDir(own), { recursive: true });
    writeFileSync(join(skillDir(own), "SKILL.md"), "the user's own\n");
    const foreign = await cli([...argv, "--yes"], { user: own });
    expect(foreign.code).toBe(5);
    expect(foreign.err).toContain(TEXTS.skillForeign);
    expect(readFileSync(join(skillDir(own), "SKILL.md"), "utf8")).toBe("the user's own\n");

    const linked = newUser();
    mkdirSync(join(linked, ".claude", "skills"), { recursive: true });
    symlinkSync(dir, skillDir(linked));
    const link = await cli([...argv, "--yes", "--json"], { user: linked });
    expect(link.code).toBe(5);
    expect(JSON.parse(link.out)).toMatchObject({ installed: false, why: "link" });
  });

  it("a hidden or unknown id: not_found, nothing written", async () => {
    const user = newUser();
    const r = await cli(["skill", "install", "claude-code", "--skill", "no-such-skill", "--yes"], {
      user,
    });
    expect(r.code).toBe(4);
    expect(r.err).toContain("not_found");
    expect(existsSync(join(user, ".claude"))).toBe(false);
  });

  it("an answer naming a path outside the skill, or no SKILL.md: refused, nothing written", async () => {
    for (const bad of [
      ["SKILL.md", "../escape.md"],
      ["SKILL.md", "/etc/x"],
      ["SKILL.md", MANIFEST],
      ["SKILL.md", "a/./b"],
      ["console.json"],
    ]) {
      const user = newUser();
      listed = bad;
      const r = await cli(["skill", "install", "claude-code", "--skill", "fitness-log", "--yes"], {
        user,
      });
      expect(r.code).toBe(1);
      expect(r.err).toContain(TEXTS.officialAnswerBad("fitness-log"));
      expect(existsSync(join(user, ".claude"))).toBe(false);
      expect(existsSync(join(root, "escape.md"))).toBe(false);
    }
  });

  it("--skill takes one official id: not saveslot, not a path; a host is still needed", async () => {
    const user = newUser();
    for (const id of ["saveslot", "../x", "Fitness", "a/b", ""]) {
      const r = await cli(["skill", "install", "claude-code", "--skill", id, "--yes"], { user });
      expect(r.code).toBe(2);
    }
    expect(
      (await cli(["skill", "install", "--skill", "fitness-log", "--yes"], { user })).code,
    ).toBe(2);
    const twice = ["--skill", "fitness-log", "--skill", "baby-care", "--yes"];
    expect((await cli(["skill", "install", "claude-code", ...twice], { user })).code).toBe(2);
    expect((await cli(["skill", "--skill", "fitness-log"], { user })).code).toBe(2);
    expect(seen).toEqual([]);
  });
});

describe("skill uninstall --skill", () => {
  it("removes the unedited one without connecting; edited only with --force; never another", async () => {
    const user = newUser();
    const dir = skillDir(user);
    const argv = ["skill", "uninstall", "claude-code", "--skill", "fitness-log"];
    const none = await cli([...argv, "--yes"], { user });
    expect([none.code, none.out]).toEqual([0, `${TEXTS.officialNone("fitness-log")} ${dir}\n`]);
    await cli(["skill", "install", "claude-code", "--skill", "fitness-log", "--yes"], { user });
    seen.length = 0;
    const asked: string[] = [];
    const r = await cli(argv, { user, answers: ["y"], asked });
    expect([r.code, r.out]).toEqual([0, `${TEXTS.officialRemoved("fitness-log")} ${dir}\n`]);
    expect(asked[0]).toContain(TEXTS.officialRemoveAsk("fitness-log"));
    expect(existsSync(dir)).toBe(false);
    expect(seen).toEqual([]);

    await cli(["skill", "install", "claude-code", "--skill", "fitness-log", "--yes"], { user });
    writeFileSync(join(dir, "SKILL.md"), "mine\n");
    const edited = await cli([...argv, "--yes", "--json"], { user });
    expect(edited.code).toBe(5);
    expect(JSON.parse(edited.out)).toEqual({
      host: "claude-code",
      skill: "fitness-log",
      dir,
      removed: false,
      why: "edited",
    });
    expect((await cli([...argv, "--yes", "--force"], { user })).code).toBe(0);
    expect(existsSync(dir)).toBe(false);

    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "the user's own\n");
    const own = await cli([...argv, "--yes", "--force"], { user });
    expect(own.code).toBe(5);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("the user's own\n");
  });
});

describe("the official skill's files", () => {
  it("a path inside the skill: relative, no empty, . or .. part, not the manifest", () => {
    for (const p of ["SKILL.md", "console.json", "references/table-schemas/memory.json", ".x/y"])
      expect(safeSkillPath(p)).toBe(true);
    for (const p of [
      "",
      "/a",
      "a//b",
      "../a",
      "a/..",
      "./a",
      "a\\b",
      "a\nb",
      MANIFEST,
      MANIFEST.toUpperCase(),
    ])
      expect(safeSkillPath(p)).toBe(false);
  });

  it("an id: the official ids' form, at most 64 characters, not saveslot's own", () => {
    for (const id of ["fitness-log", "baby-care", "a", "x1"]) expect(isOfficialId(id)).toBe(true);
    for (const id of ["saveslot", "-a", "a-", "a--b", "A", "a_b", "a.b", "a".repeat(65)])
      expect(isOfficialId(id)).toBe(false);
  });

  it("an answer for another file, two paths of one name in any case, or a file and a directory: refused", async () => {
    const read = (files: string[], other?: string) => async (p: { id: string; file?: string }) => ({
      id: p.id,
      file: other ?? p.file ?? "SKILL.md",
      text: p.file === undefined ? SKILL_MD : "x",
      files,
    });
    await expect(
      officialSkillFiles(read(["SKILL.md", "a"], "SKILL.md"), "s", "1.0.0"),
    ).rejects.toThrow(SkillAnswerBad);
    await expect(officialSkillFiles(read(["SKILL.md", "a", "a/b"]), "s", "1.0.0")).rejects.toThrow(
      SkillAnswerBad,
    );
    for (const files of [
      ["SKILL.md", "Guide.md", "guide.md"],
      ["SKILL.md", "skill.md"],
      ["SKILL.md", "A", "a/b"],
      ["SKILL.md", "\u00e9.md", "e\u0301.md"],
    ])
      await expect(officialSkillFiles(read(files), "s", "1.0.0")).rejects.toThrow(SkillAnswerBad);
    await expect(
      officialSkillFiles(read(["SKILL.md", "Guide.md", "guide.md"]), "s", "1.0.0"),
    ).rejects.toThrow("guide.md: another path in the list is the same file");
    const ok = await officialSkillFiles(read(["SKILL.md", "a"]), "s", "1.0.0");
    expect([...ok.keys()]).toEqual(["SKILL.md", "a"]);
  });
});
