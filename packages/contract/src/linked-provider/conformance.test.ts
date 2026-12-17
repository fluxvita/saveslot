// The conformance kit against the fake provider: it passes every case; each defect the fake can be
// given fails the case that looks at it, and only checks that would fail. The schemas use only
// keywords the check knows. Fictional names.

import { describe, expect, it } from "vitest";
import { checkLinkedProvider, dateInRange, valueProblems } from "./conformance.ts";
import { type FakeDefect, fakeLinkedProvider } from "./fake-provider.fixture.ts";
import { resolutionProblem, resolutionProblems } from "./resolution.ts";
import { RESOLUTION_CASES } from "./resolution-cases.fixture.ts";
import { LINKED_PROVIDER_SCHEMAS } from "./schemas.ts";
import { assertKnownKeywords, validate } from "./validate.ts";

const failing = async (defects: FakeDefect[] = []) => {
  const p = await fakeLinkedProvider({ defects });
  try {
    const cases = await checkLinkedProvider({ url: p.url, key: p.key, scenario: p.scenario });
    return { all: cases.length, failed: cases.filter((c) => c.problems.length > 0) };
  } finally {
    await p.close();
  }
};

describe("the conformance kit", () => {
  it("the fake provider passes every case", async () => {
    const r = await failing();
    expect(r.failed).toEqual([]);
    expect(r.all).toBe(12);
  });

  it.each([
    ["no_key_check", "the key"],
    ["unknown_call_ok", "a call it does not know"],
    ["missing_call", "capabilities"],
    ["extra_rows", "read: rows"],
    ["outside_range", "read: rows"],
    ["number_value", "read: rows"],
    ["any_version", "read: a structure version"],
    ["resolves_anything", "resolve: a target it does not have"],
    ["enum_without_values", "resolve: the target"],
    ["extra_member", "resolve: the target"],
    ["missing_target_rows", "read: a target it does not have"],
    ["capabilities_key_only", "the key"],
    ["null_time_row", "read: rows"],
    ["ignores_fields", "read: rows"],
    ["catalog_drops_target", "catalog:"],
    ["empty_subset_rows", "read: rows"],
    ["no_truncated_mark", "read: rows"],
    ["key_compared_in_part", "the key"],
  ] as const)("a provider that %s fails the case that starts '%s'", async (defect, starts) => {
    const r = await failing([defect]);
    expect(r.failed.map((c) => c.name).some((n) => n.startsWith(starts))).toBe(true);
  });

  it("a provider not there: every case says it was not answered", async () => {
    const p = await fakeLinkedProvider();
    const url = p.url;
    await p.close();
    const cases = await checkLinkedProvider({ url, key: p.key, scenario: p.scenario });
    expect(cases.every((c) => c.problems.length > 0)).toBe(true);
  });
});

describe("the schemas", () => {
  it("use only keywords the check knows", () => {
    for (const call of Object.values(LINKED_PROVIDER_SCHEMAS))
      for (const s of Object.values(call)) assertKnownKeywords(s);
  });

  it("an answer of a shape the interface does not have is told where", () => {
    expect(
      validate(LINKED_PROVIDER_SCHEMAS.resolve.answer, { outcome: "refused", reason: 7 }),
    ).not.toEqual([]);
    expect(
      validate(LINKED_PROVIDER_SCHEMAS.channels.answer, {
        outcome: "channels",
        channels: [
          { channel: "c", name: "n", connected: true, tables: [], last_sync: "yesterday" },
        ],
      }),
    ).toEqual(["/channels/0/last_sync: not an RFC 3339 date-time"]);
    expect(validate(LINKED_PROVIDER_SCHEMAS.resolve.answer, { outcome: "not_found" })).toEqual([]);
    expect(
      validate(LINKED_PROVIDER_SCHEMAS.channels.answer, {
        outcome: "channels",
        channels: [
          {
            channel: "c",
            name: "n",
            connected: true,
            tables: [],
            last_sync: "2026-02-31T00:00:00Z",
          },
        ],
      }),
    ).toEqual(["/channels/0/last_sync: not an RFC 3339 date-time"]);
  });
});

describe("a value by its field's type (04-contract-types §1.4)", () => {
  it.each([
    [{ type: "integer" }, "12", true],
    [{ type: "integer" }, 12, false],
    [{ type: "integer" }, "1.5", false],
    [{ type: "decimal", scale: 1 }, "1.5", true],
    [{ type: "decimal", scale: 1 }, "1.55", false],
    [{ type: "quantity", unit: "min", scale: 0 }, { value: "3", unit: "min" }, true],
    [{ type: "quantity", unit: "min", scale: 0 }, { value: "3", unit: "h" }, false],
    [{ type: "enum", values: ["a"] }, "b", false],
    [{ type: "date" }, "2026-12-01", true],
    [{ type: "date" }, "2026-12-01T00:00:00Z", false],
    [{ type: "date" }, "2026-02-31", false],
    [{ type: "date" }, "2028-02-29", true],
    [{ type: "date" }, "2026-02-29", false],
    [{ type: "integer" }, "9223372036854775807", true],
    [{ type: "integer" }, "-9223372036854775808", true],
    [{ type: "integer" }, "9223372036854775808", false],
    [{ type: "integer" }, "123456789012345678901234567890", false],
    [{ type: "zoned_datetime" }, "2026-12-01T23:00:00+08:00[Asia/Shanghai]", true],
    [{ type: "zoned_datetime" }, "2026-12-01T23:00:00.250+08:00[Asia/Shanghai]", true],
    [{ type: "zoned_datetime" }, "2026-12-01T15:00:00+00:00[UTC]", true],
    [{ type: "zoned_datetime" }, "2026-12-01 23:00", false],
    // 04-contract-types §1.3: seconds, ±HH:MM, the zone's name; milliseconds only when not 0.
    [{ type: "zoned_datetime" }, "2026-12-01T23:00Z", false],
    [{ type: "zoned_datetime" }, "2026-12-01T23:00:00+08:00", false],
    [{ type: "zoned_datetime" }, "2026-12-01T15:00:00Z[UTC]", false],
    [{ type: "zoned_datetime" }, "2026-12-01T23:00:00.000+08:00[Asia/Shanghai]", false],
    [{ type: "zoned_datetime" }, "2026-12-01T23:00:00.5+08:00[Asia/Shanghai]", false],
    [{ type: "zoned_datetime" }, "2026-02-31T23:00:00+08:00[Asia/Shanghai]", false],
    [{ type: "boolean" }, "true", false],
    [{ type: "text" }, null, true],
  ] as const)("%j: %j is %s", (field, value, ok) => {
    expect(valueProblems(field, value, "/v").length === 0).toBe(ok);
  });
});

describe("a date event table's range (02 «Calls and shapes», read)", () => {
  it.each([
    ["2026-12-01", { from: "2026-12-01T00:00:00+08:00", to: "2026-12-04T00:00:00+08:00" }, true],
    ["2026-11-30", { from: "2026-12-01T00:00:00+08:00", to: "2026-12-04T00:00:00+08:00" }, false],
    ["2026-12-03", { from: "2026-12-01T00:00:00+08:00", to: "2026-12-04T00:00:00+08:00" }, true],
    ["2026-12-04", { from: "2026-12-01T00:00:00+08:00", to: "2026-12-04T00:00:00+08:00" }, false],
    // Each end read in its own offset: the day the kernel meant, whatever the provider's zone.
    ["2026-11-30", { from: "2026-11-30T16:00:00Z", to: "2026-12-01T16:00:00Z" }, true],
    ["2026-12-09", { from: "2026-12-01T00:00:00Z" }, true],
  ] as const)("%s in %j: %s", (date, range, inside) => {
    expect(dateInRange(date, range)).toBe(inside);
  });
});

describe("a resolution held to the rules saveslot compiles one by", () => {
  it.each(RESOLUTION_CASES)("%s: %s", (_, r, problem) => {
    expect(resolutionProblem(r)).toBe(problem);
  });

  it("a channel table's table and target are members it may have; the problem is told where", () => {
    const r = RESOLUTION_CASES[0]?.[1] as Record<string, unknown>;
    expect(
      resolutionProblems({ ...r, table: "t", target: "x" }, "/tables/0", ["table", "target"]),
    ).toEqual([]);
    expect(resolutionProblems({ ...r, table: "t" })).toEqual([
      "/resolution: answer_shape: a member the interface does not have, or one of the wrong kind",
    ]);
  });
});
