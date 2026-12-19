// The components' version, and when the layout editor edits against a service: only at the same
// minor version (13-web-viewer/02-sessions «Endpoints», `WebSession.version`).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editsAgainst, UI_VERSION } from "./version.ts";

describe("editsAgainst", () => {
  it("edits against the same minor version, whatever the patch or prerelease", () => {
    for (const v of ["0.5.0", "0.5.1", "0.5.12", "0.5.0-rc.1", "0.5.3+build.7"]) {
      expect(editsAgainst(v, "0.5.0")).toBe(true);
    }
    expect(editsAgainst("1.2.0", "1.2.9")).toBe(true);
  });

  it("is read-only against another minor or major, and against a version it cannot read", () => {
    for (const v of ["0.4.9", "0.6.0", "0.6.0-rc.1", "1.5.0", "0.50.0", "0.5", "", "t", "v0.5.0"]) {
      expect(editsAgainst(v, "0.5.0"), v).toBe(false);
    }
    expect(editsAgainst("0.5.0", "not-a-version")).toBe(false);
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
