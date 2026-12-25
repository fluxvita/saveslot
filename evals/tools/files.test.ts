// The files a variant puts in the agent's working directory (./files.ts, 10-evals §2.5
// `fixture.files`): what is refused, how they are written, and how their dates move.

import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { anchored } from "./anchors.ts";
import { badFiles, writeFiles } from "./files.ts";
import { dayOf, shiftVariant } from "./shift.ts";

type Obj = Record<string, unknown>;

const problems = (files: unknown) => badFiles(files).map((b) => b.path);

describe("a file that cannot be put in the working directory is refused", () => {
  it("relative paths inside it are taken, nested ones too", () => {
    expect(
      badFiles([
        { path: "run.csv", text: "" },
        { path: "exports/w.json", text: "{}" },
      ]),
    ).toEqual([]);
    expect(badFiles(undefined)).toEqual([]);
  });

  it("absolute, .. or . anywhere, an empty part", () => {
    for (const path of ["/etc/x", "C:\\x", "../x", "a/../../x", "a/./x", "a//x", "a\\..\\x", ""])
      expect(problems([{ path, text: "" }])).toEqual(["fixture.files[0].path"]);
  });

  it("the host's own files, hidden ones, a path given twice", () => {
    for (const path of [
      "CLAUDE.md",
      "claude.md",
      "Agents.md",
      "AGENTS.md",
      ".mcp.json",
      ".claude/settings.json",
      "a/.env",
    ])
      expect(problems([{ path, text: "" }])).toEqual(["fixture.files[0].path"]);
    expect(
      problems([
        { path: "a/b", text: "" },
        { path: "a\\b", text: "" },
      ]),
    ).toEqual(["fixture.files[1].path"]);
  });

  it("not a list, not {path, text}, a text that is not a string, another key", () => {
    expect(problems({ path: "x" })).toEqual(["fixture.files"]);
    expect(problems(["x"])).toEqual(["fixture.files[0]"]);
    expect(problems([{ path: "x", text: 1 }])).toEqual(["fixture.files[0].text"]);
    expect(problems([{ path: "x", text: "", mode: 1 }])).toEqual(["fixture.files[0]"]);
  });
});

describe("written into the working directory", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const temp = () => {
    const d = mkdtempSync(join(tmpdir(), "files-"));
    dirs.push(d);
    return d;
  };

  it("each new, 0600, its directories made", () => {
    const d = temp();
    writeFiles(d, [
      { path: "run.csv", text: "a,b\n1,2\n" },
      { path: "x/y.txt", text: "y" },
    ]);
    expect(readFileSync(join(d, "run.csv"), "utf8")).toBe("a,b\n1,2\n");
    expect(readFileSync(join(d, "x", "y.txt"), "utf8")).toBe("y");
    expect(statSync(join(d, "run.csv")).mode & 0o777).toBe(0o600);
    // One already there is not overwritten.
    expect(() => writeFiles(d, [{ path: "run.csv", text: "" }])).toThrow();
  });

  it("one that would land outside is refused even past badFiles", () => {
    expect(() => writeFiles(temp(), [{ path: "../out.txt", text: "" }])).toThrow(/outside/);
  });
});

describe("a file's dates move with the variant", () => {
  const variant = (text: string, seedDate = "2026-11-10"): Obj => ({
    id: "t",
    clock: "2026-11-10T20:00:00+08:00",
    fixture: {
      slots: [],
      connections: [],
      seed: [
        {
          as: "seed",
          op: "write",
          params: { ops: [{ set: { date: seedDate } }] },
        },
      ],
      files: [{ path: "run.csv", text }],
    },
    steps: [],
  });
  const fileOf = (v: Obj) =>
    ((v["fixture"] as Obj)["files"] as { path: string; text: string }[])[0]?.text;

  it("written out: moved as a call's text, and recorded with its place", () => {
    const r = shiftVariant(variant("date,km\n2026-11-10,5.0\n"), 3);
    expect(fileOf(r.variant)).toBe("date,km\n2026-11-13,5.0\n");
    expect(r.replacements).toContainEqual({
      path: "fixture.files[0].text",
      from: "2026-11-10",
      to: "2026-11-13",
    });
    expect(r.unknown).toEqual([]);
  });

  it("written out in a form the shift does not know: the run stops, the place named", () => {
    const r = shiftVariant(variant("date\n11/10\n"), 3);
    expect(r.unknown.map((u) => u.path)).toEqual(["fixture.files[0].text"]);
  });

  it("with anchors: a placeholder gives YYYY-MM-DD; a date written out stops the run", () => {
    const r = anchored(variant("date,km\n{@today},5.0\n", "@today"), dayOf("2026-11-20"));
    expect(fileOf(r.variant)).toBe("date,km\n2026-11-20,5.0\n");
    expect(r.replacements).toContainEqual({
      path: "fixture.files[0].text",
      from: "{@today}",
      to: "2026-11-20",
    });
    const w = anchored(variant("date\n2026-11-10\n", "@today"), dayOf("2026-11-20"));
    expect(w.unknown.map((u) => u.path)).toEqual(["fixture.files[0].text"]);
  });
});
