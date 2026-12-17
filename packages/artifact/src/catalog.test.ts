// The block catalog (04-contract-types §10.2), and the warnings that need no query result
// (01-spec-format «Warnings»).

import { describe, expect, it } from "vitest";
import { catalog, ENTRIES, PATTERNS } from "./catalog.ts";
import { BLOCK_TYPES, DATA_BLOCKS } from "./schema.ts";
import { validateSpec } from "./validate.ts";
import { specWarnings } from "./warnings.ts";

describe("catalog", () => {
  it("lists every block type, in the order 02-blocks gives, without schemas", () => {
    const c = catalog();
    expect(c?.blocks.map((b) => b.type)).toEqual(BLOCK_TYPES);
    expect(c?.blocks.every((b) => b.schema === undefined && b.example === undefined)).toBe(true);
    expect(c?.guidance.length).toBeGreaterThan(0);
  });

  it("lists the five page patterns of 02-blocks §7, naming only known block types", () => {
    const c = catalog();
    const known = new Set<string>(BLOCK_TYPES);
    expect(c?.patterns).toEqual(PATTERNS);
    expect(PATTERNS.map((p) => p.name)).toEqual([
      "daily_overview",
      "trend_review",
      "goal_progress",
      "record_list",
      "timeline",
    ]);
    for (const p of PATTERNS) {
      expect(p.summary.trim().length).toBeGreaterThan(0);
      expect(p.blocks.length).toBeGreaterThan(0);
      for (const b of p.blocks) expect(known.has(b)).toBe(true);
    }
  });

  it("one type: its JSON Schema, strict, with the limits of the definition", () => {
    const c = catalog("stats");
    const schema = c?.blocks[0]?.schema as Record<string, unknown>;
    expect(schema["additionalProperties"]).toBe(false);
    expect(schema["required"]).toEqual(["id", "type", "items"]);
    const items = (schema["properties"] as Record<string, Record<string, unknown>>)["items"];
    expect([items?.["minItems"], items?.["maxItems"]]).toEqual([1, 4]);
    expect(schema["$schema"]).toBeUndefined();
  });

  it("a type this version does not know", () => {
    expect(catalog("html")).toBeUndefined();
  });

  it.each(BLOCK_TYPES)("the example of %s is a valid block", (type) => {
    const example = ENTRIES[type].example;
    const refs = new Set<string>();
    if (typeof example["query"] === "string") refs.add(example["query"]);
    for (const q of (example["based_on"] as string[] | undefined) ?? []) refs.add(q);
    for (const m of String(example["body"] ?? "").matchAll(/\{\{([a-z_]+)\./g))
      refs.add(m[1] as string);
    const queries = Object.fromEntries([...refs].map((q) => [q, { sql: "SELECT 1 AS x" }]));
    if (refs.size === 0) queries["unused"] = { sql: "SELECT 1 AS x" };
    const r = validateSpec({ spec_version: 1, title: "T", queries, blocks: [example] });
    expect(r.ok ? [] : r.details).toEqual([]);
    if (DATA_BLOCKS.has(type)) expect(typeof example["query"]).toBe("string");
  });
});

describe("specWarnings", () => {
  const spec = (blocks: unknown[]) => {
    const r = validateSpec({
      spec_version: 1,
      title: "T",
      queries: {
        a: { sql: "SELECT 1 AS n" },
        b: { sql: "SELECT 2 AS n" },
        c: { sql: "SELECT 3 AS n" },
      },
      blocks,
    });
    if (!r.ok) throw new Error(JSON.stringify(r.details));
    return r.spec;
  };

  it("a query no block refers to; one referred to only from a body counts as used", () => {
    const s = spec([
      { id: "x", type: "list", query: "a", column: "n" },
      { id: "y", type: "text", body: "{{b.n}}" },
    ]);
    expect(specWarnings(s)).toEqual([{ code: "query_unused", path: "/queries/c" }]);
  });

  it("a number written into an insight's body, outside {{…}}", () => {
    const s = spec([
      { id: "x", type: "insight", body: "Up {{a.n}} since {{b.n}}.", based_on: ["a", "b", "c"] },
      { id: "y", type: "insight", body: "Up 12% this week, {{a.n}}.", based_on: ["a"] },
    ]);
    expect(specWarnings(s)).toEqual([{ code: "insight_literal_number", path: "/blocks/1/body" }]);
  });
});
