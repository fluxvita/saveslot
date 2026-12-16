// `saveslot artifact delete` against a real service (06-cli §4, the `saveslot artifact` rows): the
// Artifact and its revisions shown before the y/N question, from the service's own answer to
// `artifact.get`; answered y, deleted; a `--base-rev` that is not the current revision's token
// said before the question, then refused by the service. Fictional data.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommandIO, serviceCommand } from "@fluxvita/saveslot-daemon";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dispatch } from "./dispatch.ts";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-delete-"));
const home = join(root, "home");
const quiet: CommandIO = { out: () => {}, err: () => {} };

async function saveslot(argv: string[], answers?: string[]) {
  let out = "";
  let err = "";
  const asked: string[] = [];
  const code = await dispatch(
    [...argv, "--home", home],
    { NO_COLOR: "1" },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: true,
      stderrIsTTY: true,
      stdinIsTTY: answers !== undefined,
      ask: async (p) => {
        asked.push(p);
        return answers?.shift();
      },
    },
  );
  return { code, out, err, asked };
}

const SPEC = {
  spec_version: 1,
  title: "Meals by day",
  queries: { daily: { sql: "SELECT day, count(*) AS n FROM meals GROUP BY 1 ORDER BY 1" } },
  blocks: [{ id: "trend", type: "chart", query: "daily", kind: "line", x: "day", y: ["n"] }],
};

/** An Artifact made from SPEC, then changed once: its ID, at revision 2. */
async function made(title: string): Promise<string> {
  const file = join(root, `${title}.json`);
  writeFileSync(file, JSON.stringify({ ...SPEC, title }));
  const c = await saveslot(["artifact", "create", "food", file, "--json"]);
  expect(c.code, c.err).toBe(0);
  const id = (JSON.parse(c.out) as { artifact: { id: string } }).artifact.id;
  writeFileSync(file, JSON.stringify({ ...SPEC, title: `${title}, again` }));
  const u = await saveslot(["artifact", "update", "--id", id, "--base-rev", "1.0", file]);
  expect(u.code, u.err).toBe(0);
  return id;
}

beforeAll(async () => {
  expect((await saveslot(["init"])).code).toBe(0);
  expect((await saveslot(["start"])).code).toBe(0);
  const file = join(root, "food.json");
  writeFileSync(
    file,
    JSON.stringify({
      timezone: "UTC",
      tables: [
        {
          name: "meals",
          kind: "base",
          description: "a meal",
          time: { type: "event", field: "day" },
          fields: [
            { name: "day", type: "date", required: true, description: "the day" },
            { name: "dish", type: "text", description: "what was eaten" },
          ],
        },
      ],
    }),
  );
  expect((await saveslot(["slot", "create", "food", "--file", file])).code).toBe(0);
});

afterAll(async () => {
  await serviceCommand("stop", ["--home", home], quiet);
  rmSync(root, { recursive: true, force: true });
});

describe("saveslot artifact delete", () => {
  it("shows the Artifact and its revisions before y/N; answered y, deleted", async () => {
    const id = await made("Meals");
    const r = await saveslot(["artifact", "delete", "--id", id, "--base-rev", "2.0"], ["y"]);
    expect(r.code, r.err).toBe(0);
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]).toContain(id);
    expect(r.asked[0]).toContain("2 revisions");
    const list = await saveslot(["artifact", "list", "--json"]);
    expect((JSON.parse(list.out) as { artifacts: unknown[] }).artifacts).toEqual([]);
  });

  it("a --base-rev not the current revision's: said before the question; the service refuses it", async () => {
    const id = await made("Lunches");
    const r = await saveslot(["artifact", "delete", "--id", id, "--base-rev", "1.0"], ["y"]);
    expect(r.asked[0]).toContain("--base-rev 1.0 is not its current revision token 2.0");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("artifact_outdated");
    const list = await saveslot(["artifact", "list", "--json"]);
    expect(
      (JSON.parse(list.out) as { artifacts: { id: string }[] }).artifacts.map((a) => a.id),
    ).toEqual([id]);
  });
});
