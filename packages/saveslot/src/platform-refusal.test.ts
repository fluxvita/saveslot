// Where the lock's addon has no prebuild (a musl Linux such as Alpine), a command that takes the
// home's lock refuses with one plain line naming the platform and what is needed, exit 5 (06-cli
// §6.2); a command that takes no lock still runs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { dispatch } from "./dispatch.ts";

// The addon as the store package resolves it (this package does not depend on it by name).
const addon = vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const store = new URL("../../store-pglite/package.json", import.meta.url);
  return createRequire(store).resolve("fs-native-extensions");
});
vi.mock(await addon, () => ({
  // As the addon's loader throws it on a platform it has no prebuild for.
  get default() {
    throw Object.assign(new Error("Cannot find addon '.'"), { code: "ADDON_NOT_FOUND" });
  },
}));

const root = mkdtempSync(join(tmpdir(), "saveslot-platform-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function saveslot(home: string, ...argv: string[]) {
  let out = "";
  let err = "";
  const code = await dispatch(
    [...argv, "--home", home],
    {},
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
      stdinIsTTY: false,
    },
  );
  return { code, out, err };
}

const said =
  /^error: the local storage's lock cannot be taken on [a-z0-9]+-[a-z0-9]+(?:-musl)?: it needs macOS, or Linux with glibc\.\n$/;

describe("no lock can be taken on this platform", () => {
  for (const argv of [["init"], ["start"], ["status"], ["stop"], ["setup", "--yes"]]) {
    it(`${argv.join(" ")}: refused in one line, exit 5`, async () => {
      const home = mkdtempSync(join(root, "home-"));
      const r = await saveslot(home, ...argv);
      expect(r.err).toMatch(said);
      expect(r.code).toBe(5);
      expect(r.out).toBe("");
    });
  }

  it("--version and --help still run", async () => {
    expect((await dispatch(["--version"], {}, io())).valueOf()).toBe(0);
    expect(await dispatch(["--help"], {}, io())).toBe(0);
  });
});

function io() {
  return { out: () => {}, err: () => {}, stdoutIsTTY: false, stderrIsTTY: false };
}
