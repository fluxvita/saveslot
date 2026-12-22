// The link line of a write's receipt on the command line (05-surfaces §6 «The link in a receipt»;
// 06-cli §4): the same line as MCP's, after the first; `saveslot open` in local mode; none for a
// value not of a link's shape. Fictional data.

import type { WriteResult } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { render } from "./text.ts";
import { writeReceipt } from "./writes.ts";

const SLOT = "sl_0123456789ABCDEF";
const receipt = (link?: string, path?: string) =>
  ({
    status: "saved",
    sv: 1,
    seq: 7,
    ops: [],
    derived: [],
    derived_total: 0,
    pending: [],
    superseded: [],
    ...(link !== undefined ? { link } : {}),
    ...(path !== undefined ? { path } : {}),
  }) as unknown as WriteResult;
const lines = (link?: string, path?: string) =>
  render(writeReceipt(receipt(link, path)), { kind: "tagged" }).split("\n");

describe("the link in a CLI receipt", () => {
  it("is the line after the first, outside the boundary", () => {
    const link = `https://app.example.com/view/slots/${SLOT}/tables/t1`;
    expect(lines(link)[1]).toBe(`View: ${link}`);
  });

  it("in local mode is saveslot open with the page's address, from path", () => {
    expect(lines(undefined, `/slots/${SLOT}`)[1]).toBe(`View: saveslot open /slots/${SLOT}`);
  });

  it("is not written for a value not of a link's shape", () => {
    for (const link of [undefined, "https://attacker.example/x", `/slots/${SLOT}`]) {
      expect(lines(link).join("\n")).not.toContain("View:");
    }
  });
});
