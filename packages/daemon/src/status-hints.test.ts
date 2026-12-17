// `saveslot status` with what the entry package adds after the service's own lines: an installed
// skill older than this saveslot (06-cli §3.5 «Version»), said whether the service runs or not.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { status } from "./commands.ts";
import { TEXTS } from "./texts.ts";

const home = mkdtempSync(join(tmpdir(), "saveslot-status-hints-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("status: the entry package's hints", () => {
  it("after the service's lines; none given or none to give: nothing more", async () => {
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: () => {} };
    expect(await status(home, io, { hints: async () => ["an older skill"] })).toBe(7);
    expect(out).toEqual([TEXTS.statusNotRunning, "an older skill"]);
    out.length = 0;
    expect(await status(home, io, { hints: async () => [] })).toBe(7);
    expect(out).toEqual([TEXTS.statusNotRunning]);
    out.length = 0;
    // A hint that fails is no failure of status.
    expect(await status(home, io, { hints: () => Promise.reject(new Error("x")) })).toBe(7);
    expect(out).toEqual([TEXTS.statusNotRunning]);
  });
});
