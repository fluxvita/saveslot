// The components' version, and when the layout editor edits against a service: only at the same
// minor version (13-web-viewer/02-sessions «Endpoints», `WebSession.version`).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editsAgainst, UI_VERSION } from "./version.ts";

describe("editsAgainst", () => {
  it("edits against the same minor version, whatever the patch or prerelease", () => {
    for (const v of ["1.4.0", "1.4.1", "1.4.12", "1.4.0-rc.1", "1.4.3+build.7"]) {
      expect(editsAgainst(v, "1.4.0")).toBe(true);
    }
    expect(editsAgainst("1.2.0", "1.2.9")).toBe(true);
  });

  it("is read-only against another minor or major, and against a version it cannot read", () => {
    for (const v of ["1.3.9", "1.5.0", "1.5.0-rc.1", "2.4.0", "1.40.0", "1.4", "", "t", "v1.4.0"]) {
      expect(editsAgainst(v, "1.4.0"), v).toBe(false);
    }
    expect(editsAgainst("1.4.0", "not-a-version")).toBe(false);
  });
});

describe("UI_VERSION", () => {
  it("is the fixed group's minor version, as the saveslot package has it", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../../saveslot/package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(editsAgainst(pkg.version, UI_VERSION)).toBe(true);
  });
});
