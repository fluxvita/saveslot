// The link in a receipt (05-surfaces §6 «The link in a receipt»): `View: …` on the line after the
// first, outside the boundary; `View: saveslot open …` in local mode; none without a link, and none
// for a value not of a link's shape. Stored text that holds an address stays inside the boundary.
// The line is kept when a receipt is shortened to fit. Fictional data.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { budgetFor } from "./budget.ts";
import type { ToolName } from "./names.ts";
import { renderStrict } from "./render.ts";

type R = Record<string, unknown>;
const samples = (file: string) =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as Record<
    string,
    { tool: ToolName; result: R }
  >;
const WRITES = samples("./receipts.samples.json");
const DRAFTS = samples("./schema-drafts.samples.json");
const NOW = new Date("2026-11-05T05:00:00Z");

const SLOT = "sl_0123456789ABCDEF";
const ROW = "r_0123456789ABCDEFGHJKMNPQRS";
const BASE = "https://app.example.com/view";
const EVIL = "https://attacker.example/x";

const write = (link?: unknown): R => ({
  ...(WRITES["write-saved-rounded-zone"]?.result as R),
  ...(link !== undefined ? { link } : {}),
});
/** The line after the receipt's first (its status; a line on the boundary may come before it). */
const second = (tool: ToolName, r: R) => {
  const text = renderStrict(tool, r, NOW).split("\n");
  const first = text.findIndex((l) =>
    /^(Saved|Created|Awaiting confirmation|In effect) · /.test(l),
  );
  return text[first + 1];
};
/** The text with every boundary taken out: what the model reads as the service's own. */
const outside = (s: string) =>
  s.replace(/<untrusted-data-[0-9a-f]{16}>[\s\S]*?<\/untrusted-data-[0-9a-f]{16}>/g, "");

describe("the link in a receipt (05 §6)", () => {
  it("a write: View with the link, on the line after the first, outside the boundary", () => {
    const link = `${BASE}/slots/${SLOT}/tables/t1/rows/${ROW}`;
    expect(second("record_write", write(link))).toBe(`View: ${link}`);
    expect(outside(renderStrict("record_write", write(link), NOW))).toContain(`View: ${link}`);
  });

  it("local mode: the page's address as path, written as saveslot open", () => {
    const r = { ...write(), path: `/slots/${SLOT}/tables/t2` };
    expect(second("record_write", r)).toBe(`View: saveslot open /slots/${SLOT}/tables/t2`);
  });

  it("no link, or one not of a link's shape, and a path given as a link: no line", () => {
    const links = [
      undefined,
      EVIL,
      `${EVIL}?/slots/${SLOT}`,
      `${BASE}/slots/notes`,
      `/slots/${SLOT}`,
    ];
    for (const link of links) {
      expect(renderStrict("record_write", write(link), NOW)).not.toContain("View:");
    }
    expect(renderStrict("record_write", { ...write(), path: EVIL }, NOW)).not.toContain("View:");
  });

  it("an address in stored text stays inside the boundary; the link line is the same", () => {
    const link = `${BASE}/slots/${SLOT}`;
    const r = write(link);
    // The note written, "lunch", made an address.
    const ops = JSON.parse(JSON.stringify(r["ops"]).replaceAll('"lunch"', JSON.stringify(EVIL)));
    const text = renderStrict("record_write", { ...r, ops }, NOW);
    expect(text).toContain(`View: ${link}`);
    expect(text).toContain("attacker");
    expect(outside(text)).not.toContain("attacker");
  });

  it("slot_create and slot_change: the slot's page after the first line", () => {
    const link = `${BASE}/slots/${SLOT}`;
    for (const name of ["schema-draft-created", "schema-draft-change-pending"]) {
      const r = { ...(DRAFTS[name]?.result as R), link };
      expect(second("slot_create", r)).toBe(`View: ${link}`);
    }
  });

  it("a receipt shortened to fit keeps the line", () => {
    const link = `${BASE}/slots/${SLOT}/tables/t1`;
    const r = write(link);
    const many = Array.from({ length: 400 }, () => (r["ops"] as R[])[0]);
    const out = budgetFor("record_write", 2_000).finish({ ...r, ops: many });
    expect(out["omitted"]).toBeDefined();
    expect(renderStrict("record_write", out, NOW)).toContain(`View: ${link}`);
  });
});
