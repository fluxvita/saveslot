// The JSON Patch of `artifact.update` (04-contract-types §10.3): RFC 6902's test, add, remove,
// replace and move; all or nothing; failures at `/patch/<n>`.

import { describe, expect, it } from "vitest";
import { applyPatch, PATCH_MAX, queryPartChanged } from "./patch.ts";

const doc = () => ({
  title: "Spending",
  queries: { daily: { sql: "SELECT 1" } },
  blocks: [
    { id: "a", type: "section" },
    { id: "b", type: "section" },
  ],
});

describe("applyPatch", () => {
  it("applies the five operations in order", () => {
    const r = applyPatch(doc(), [
      { op: "test", path: "/blocks/1/id", value: "b" },
      { op: "add", path: "/blocks/-", value: { id: "c", type: "section" } },
      { op: "add", path: "/blocks/0", value: { id: "z", type: "section" } },
      { op: "remove", path: "/blocks/1" },
      { op: "replace", path: "/title", value: "Costs" },
      { op: "move", from: "/blocks/0", path: "/blocks/2" },
    ]);
    expect(r).toEqual({
      ok: true,
      value: {
        title: "Costs",
        queries: { daily: { sql: "SELECT 1" } },
        blocks: [
          { id: "b", type: "section" },
          { id: "c", type: "section" },
          { id: "z", type: "section" },
        ],
      },
    });
  });

  it("replace keeps a key where it was", () => {
    const r = applyPatch(doc(), [{ op: "replace", path: "/title", value: "Costs" }]);
    expect(r.ok && Object.keys(r.value as object)).toEqual(["title", "queries", "blocks"]);
  });

  it("all or nothing: a failed test applies nothing, and the input is left as it was", () => {
    const input = doc();
    const r = applyPatch(input, [
      { op: "replace", path: "/title", value: "Costs" },
      { op: "test", path: "/blocks/0/id", value: "b" },
    ]);
    expect(r).toEqual({ ok: false, details: [{ path: "/patch/1", code: "patch_test_failed" }] });
    expect(input).toEqual(doc());
  });

  it("test compares JSON values: objects by members, not by key order", () => {
    const r = applyPatch(doc(), [
      { op: "test", path: "/blocks/0", value: { type: "section", id: "a" } },
    ]);
    expect(r.ok).toBe(true);
  });

  const failures: Array<[string, unknown, { path: string; code: string; max?: string }]> = [
    [
      "a path that is not there",
      [{ op: "remove", path: "/blocks/5" }],
      { path: "/patch/0", code: "patch_path_missing" },
    ],
    [
      "add under a member that is not there",
      [{ op: "add", path: "/params/p", value: {} }],
      { path: "/patch/0", code: "patch_path_missing" },
    ],
    [
      "an index with a leading zero",
      [{ op: "remove", path: "/blocks/01" }],
      { path: "/patch/0", code: "patch_path_missing" },
    ],
    [
      "test of a path not there",
      [{ op: "test", path: "/x", value: 1 }],
      { path: "/patch/0", code: "patch_path_missing" },
    ],
    [
      "an operation outside the subset",
      [{ op: "copy", from: "/title", path: "/x" }],
      { path: "/patch/0", code: "malformed" },
    ],
    ["add without a value", [{ op: "add", path: "/x" }], { path: "/patch/0", code: "malformed" }],
    [
      "from on an operation other than move, though it is no pointer",
      [{ op: "remove", path: "/title", from: "not a pointer" }],
      { path: "/patch/0", code: "malformed" },
    ],
    [
      "a path that is no pointer",
      [{ op: "remove", path: "blocks/0" }],
      { path: "/patch/0", code: "malformed" },
    ],
    [
      "an unknown key in an operation",
      [{ op: "remove", path: "/title", why: "x" }],
      { path: "/patch/0/why", code: "unknown_key" },
    ],
    [
      "moving a value into itself",
      [{ op: "move", from: "/blocks", path: "/blocks/0" }],
      { path: "/patch/0", code: "malformed" },
    ],
    [
      "removing the whole Spec",
      [{ op: "remove", path: "" }],
      { path: "/patch/0", code: "malformed" },
    ],
    ["not an array", { op: "remove", path: "/title" }, { path: "/patch", code: "malformed" }],
    [
      "more than 50 operations",
      Array(PATCH_MAX + 1).fill({ op: "test", path: "/title", value: "Spending" }),
      { path: "/patch", code: "out_of_bounds", max: "50" },
    ],
  ];
  it.each(failures)("%s", (_, patch, detail) => {
    expect(applyPatch(doc(), patch)).toEqual({ ok: false, details: [detail] });
  });

  it("50 operations are taken", () => {
    const patch = Array(PATCH_MAX).fill({ op: "test", path: "/title", value: "Spending" });
    expect(applyPatch(doc(), patch).ok).toBe(true);
  });

  it("a key named __proto__ is an own member, not the prototype", () => {
    const r = applyPatch({}, [{ op: "add", path: "/__proto__", value: { polluted: true } }]);
    expect(r.ok).toBe(true);
    const v = (r as { value: Record<string, unknown> }).value;
    expect(Object.hasOwn(v, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("a value nested deeper than the limit is malformed at its operation, not a crash", () => {
    let deep: unknown = [];
    for (let k = 0; k < 30_000; k++) deep = [deep];
    expect(applyPatch(doc(), [{ op: "add", path: "/x", value: deep }])).toEqual({
      ok: false,
      details: [{ path: "/patch/0", code: "malformed" }],
    });
    expect(applyPatch(doc(), [{ op: "test", path: "/title", value: deep }])).toEqual({
      ok: false,
      details: [{ path: "/patch/0", code: "malformed" }],
    });
  });
});

describe("queryPartChanged", () => {
  // As a Spec writes them: `params` a record by name (01-spec-format §4).
  const spec = {
    title: "Spend",
    queries: { q: { sql: "SELECT 1 AS x", args: ["days"] } },
    params: { days: { kind: "choice", options: ["7", "30"], default: "7" } },
    blocks: [{ id: "b", type: "table", query: "q" }],
  };
  it("the display part changed, or the query part written in another key order: unchanged", () => {
    expect(queryPartChanged(spec, { ...spec, title: "Other", blocks: [] })).toBe(false);
    expect(
      queryPartChanged(spec, { ...spec, queries: { q: { args: ["days"], sql: "SELECT 1 AS x" } } }),
    ).toBe(false);
  });
  it("no params is {}", () => {
    const { params: _, ...bare } = spec;
    expect(queryPartChanged(bare, { ...bare, params: {} })).toBe(false);
    expect(queryPartChanged({ ...bare, params: {} }, bare)).toBe(false);
  });
  it("a query, an argument, a parameter changed, added or gone: changed", () => {
    expect(
      queryPartChanged(spec, { ...spec, queries: { q: { sql: "SELECT 2 AS x", args: ["days"] } } }),
    ).toBe(true);
    expect(
      queryPartChanged(spec, { ...spec, queries: { ...spec.queries, r: { sql: "SELECT 1" } } }),
    ).toBe(true);
    expect(queryPartChanged(spec, { ...spec, params: {} })).toBe(true);
    expect(
      queryPartChanged(spec, {
        ...spec,
        params: { days: { ...spec.params.days, default: "30" } },
      }),
    ).toBe(true);
    const { params: _, ...noParams } = spec;
    expect(queryPartChanged(spec, noParams)).toBe(true);
  });
});
