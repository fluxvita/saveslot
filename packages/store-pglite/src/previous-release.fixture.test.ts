// The check that a previous release's directory holds the version its line is pinned to
// (previous-release.fixture.ts, the store-pglite copy): the only thing between the tests against a previous release and
// a wrong install. Fake installs, a package.json and an empty bin.js each.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkInstall } from "./previous-release.fixture.ts";

const root = mkdtempSync(join(tmpdir(), "saveslot-previous-check-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A directory holding saveslot `version` as an install of it looks; none when undefined. */
function install(version: string | undefined): string {
  const dir = mkdtempSync(join(root, "install-"));
  if (version === undefined) return dir;
  const pkg = join(dir, "node_modules", "@fluxvita", "saveslot");
  mkdirSync(join(pkg, "dist"), { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(pkg, "dist", "bin.js"), "");
  return dir;
}

describe("a previous release's directory holds the version its line is pinned to", () => {
  let versions: string | undefined;
  beforeEach(() => {
    versions = process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"];
    process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"] = "0.3.0 0.4.3";
  });
  afterEach(() => {
    if (versions === undefined) delete process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"];
    else process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"] = versions;
  });

  it("the version pinned: taken", () => {
    expect(checkInstall(install("0.4.3"), "0.4")).toBe("0.4.3");
  });

  it.each([
    ["another line's release", "0.3.0", "holds saveslot 0.3.0, not 0.4.3"],
    ["another release of the line", "0.4.2", "holds saveslot 0.4.2, not 0.4.3"],
    ["nothing installed", undefined, "no saveslot installed"],
  ])("%s: an error", (_, version, message) => {
    expect(() => checkInstall(install(version), "0.4")).toThrow(message);
  });

  it("a line the list pins no version of: an error", () => {
    process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"] = "0.3.0";
    expect(() => checkInstall(install("0.4.3"), "0.4")).toThrow(
      "SAVESLOT_TEST_PREVIOUS_VERSIONS pins no version of 0.4",
    );
  });
});
