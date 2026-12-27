import type { Notice, Warning } from "@fluxvita/saveslot-client";
import { NOTICE_CODES, WARNING_CODES } from "@fluxvita/saveslot-client";
import { describe, expect, it } from "vitest";
import { TEXTS } from "../texts.ts";
import { warningsAndNotices } from "./results.ts";
import { type Boundary, render } from "./text.ts";

const plain: Boundary = { kind: "plain" };
const ID = (p: string) => `${p}_01JF0000000000000000000000`;
const VER = `v12.${"0"}`;

/** One of each code, with the fields the contract gives (04-contract-types §7). */
const WARNINGS: Record<Warning["code"], Warning> = {
  unit_converted: {
    code: "unit_converted",
    op: 0,
    field: "distance",
    from: { value: "5", unit: "mi" },
    to: { value: "8.04672", unit: "km" },
  } as Warning,
  rounded: {
    code: "rounded",
    op: 1,
    field: "amount",
    from: "1.005",
    to: "1.01",
    scale: 2,
  } as Warning,
  timezone_assumed: {
    code: "timezone_assumed",
    op: 0,
    field: "at",
    timezone: "Asia/Shanghai",
  } as Warning,
  time_truncated: {
    code: "time_truncated",
    param: "valid_at",
    from: "2026-11-10T13:04:00.000Z",
    to: "2026-11-10",
  } as Warning,
  local_time_shifted: {
    code: "local_time_shifted",
    op: 0,
    field: "at",
    from: "2026-03-29T02:30:00[Europe/Paris]",
    to: "2026-03-29T03:30:00+02:00[Europe/Paris]",
  } as Warning,
  local_time_ambiguous: {
    code: "local_time_ambiguous",
    param: "valid_at",
    from: "2026-10-25T02:30:00",
    to: "2026-10-25T00:30:00.000Z",
  } as Warning,
  ver_fallback: { code: "ver_fallback", op: 0, ver: VER, read: ID("rd") } as Warning,
  sv_fallback: { code: "sv_fallback", sv: 3, from_write: 41 } as Warning,
  item_ver_fallback: { code: "item_ver_fallback", item_ver: ID("iv") } as Warning,
  period_not_applied: { code: "period_not_applied", table: "sleep.notes" } as Warning,
  group_by_unavailable: {
    code: "group_by_unavailable",
    table: "health.workouts",
    field: "started",
  } as Warning,
  renamed: { code: "renamed", op: 0, table: "health.runs", from: "km", to: "distance" } as Warning,
  multi_segment_unmapped: {
    code: "multi_segment_unmapped",
    op: 2,
    fields: ["distance", "date"],
  } as Warning,
  evidence_unreferenced: { code: "evidence_unreferenced", evidence: [1, 2] } as Warning,
  overwrote_corroborated: {
    code: "overwrote_corroborated",
    op: 0,
    field: "amount",
    valid: { valid_from: "2026-11-02", valid_to: null },
    sources: [ID("s")],
  } as Warning,
  pending_deletion_on_target: {
    code: "pending_deletion_on_target",
    op: 1,
    item: ID("pi"),
    expires_at: "2026-11-11T08:00:00.000Z",
  } as Warning,
  clock_behind_log: { code: "clock_behind_log", behind_seconds: 600 } as Warning,
  premise_ver_fallback: {
    code: "premise_ver_fallback",
    op: 0,
    premise: 1,
    ver: VER,
    read: ID("rd"),
  } as Warning,
  premise_already_changed: {
    code: "premise_already_changed",
    op: 0,
    premise: 0,
    since: 57,
  } as Warning,
  evidence_not_stored: {
    code: "evidence_not_stored",
    evidence: [0],
    op_evidence: [{ op: 1, evidence: [0, 1] }],
  } as Warning,
  external_key_skipped: { code: "external_key_skipped", ops: [1, 3] } as Warning,
  external_key_resync: {
    code: "external_key_resync",
    rows: [{ table: "health.runs", row: ID("r") }],
    rows_total: 1,
  } as Warning,
  single_field_external_key: { code: "single_field_external_key", table: "health.runs" } as Warning,
  group_key_free_text: { code: "group_key_free_text", table: "health.weekly" } as Warning,
  sql_rewritten: {
    code: "sql_rewritten",
    from: "date - INTERVAL '1 month'",
    to: "(date::timestamp - interval '1 month')::date",
    line: 3,
  } as Warning,
  query_empty: { code: "query_empty", path: "/queries/daily" },
  scalar_missing: { code: "scalar_missing", path: "/blocks/0/value/column" },
  query_unused: { code: "query_unused", path: "/queries/spare" },
  derived_candidate: {
    code: "derived_candidate",
    path: "/queries/daily/sql",
    table: "health.daily",
  },
  insight_literal_number: { code: "insight_literal_number", path: "/blocks/3/body" },
};
const NOTICES: Record<Notice["code"], Notice> = {
  pending_items: {
    code: "pending_items",
    slot: "health",
    count: 2,
    oldest_opened_at: "2026-11-10T13:04:00.000Z",
  } as Notice,
  schema_updated: {
    code: "schema_updated",
    slot: "health",
    from: 1,
    to: 2,
    changed: ["health.runs.pace"],
  } as Notice,
  migration_progress: {
    code: "migration_progress",
    slot: "health",
    target_sv: 3,
    done: 40,
    total: 100,
    item: ID("pi"),
  } as Notice,
  deletion_overdue: { code: "deletion_overdue", slot: "health", item: ID("pi") } as Notice,
};

describe("warnings and notices (06 §6.1)", () => {
  it("every code the contract has is a sentence, not its fields", () => {
    expect(Object.keys(WARNINGS).sort()).toEqual([...WARNING_CODES].sort());
    expect(Object.keys(NOTICES).sort()).toEqual([...NOTICE_CODES].sort());
    const lines = render(
      warningsAndNotices({ warnings: Object.values(WARNINGS), notices: Object.values(NOTICES) }),
      plain,
    ).split("\n");
    expect(lines).toHaveLength(WARNING_CODES.length + NOTICE_CODES.length);
    for (const [i, l] of lines.entries()) {
      const label = i < WARNING_CODES.length ? TEXTS.warning : TEXTS.notice;
      expect(l.startsWith(`${label}: `)).toBe(true);
      // No code and no key=value: a sentence.
      expect(l).not.toMatch(/\w+=/);
      expect(l).not.toContain("undefined");
    }
  });

  it("a row written to that a pending deletion affects: which op, which deletion, when due, and that it can no longer be cancelled", () => {
    const text = (w: Warning) => render(warningsAndNotices({ warnings: [w] }), plain);
    const w = WARNINGS.pending_deletion_on_target;
    expect(text(w)).toBe(
      `${TEXTS.warning}: op 1: a row written to or named as a premise is affected by a deletion in its grace period (${ID("pi")}, due 2026-11-11T08:00:00.000Z): after this write, that deletion can no longer be cancelled; saveslot deletion status ${ID("pi")}`,
    );
    // From a service that does not give the instant.
    expect(text({ code: w.code, item: ID("pi") } as Warning)).toContain(
      `(${ID("pi")}): after this write`,
    );
  });

  it("a local time a change of time moved or chose: where, as written, as taken", () => {
    const text = (w: Warning) => render(warningsAndNotices({ warnings: [w] }), plain);
    expect(text(WARNINGS.local_time_shifted)).toBe(
      `${TEXTS.warning}: op 0: at: 2026-03-29T02:30:00[Europe/Paris] does not exist in its time zone (the clock skips it); taken as 2026-03-29T03:30:00+02:00[Europe/Paris]`,
    );
    expect(text(WARNINGS.local_time_ambiguous)).toBe(
      `${TEXTS.warning}: valid_at: 2026-10-25T02:30:00 occurs twice in its time zone (the clock goes back); the earlier was taken: 2026-10-25T00:30:00.000Z`,
    );
  });

  it("a moment of record time read in the slot's zone: the instant taken, when given", () => {
    const text = (w: Warning) => render(warningsAndNotices({ warnings: [w] }), plain);
    const w = { code: "timezone_assumed", param: "as_of", timezone: "Asia/Shanghai" } as Warning;
    expect(text(w)).toBe(
      `${TEXTS.warning}: as_of: a moment without a time zone was taken in Asia/Shanghai`,
    );
    expect(text({ ...w, to: "2026-11-03T13:05:00.000Z" } as Warning)).toBe(
      `${TEXTS.warning}: as_of: a moment without a time zone was taken in Asia/Shanghai: 2026-11-03T13:05:00.000Z`,
    );
  });

  it("a notice ends with the CLI command that shows more", () => {
    const text = (n: Notice) => render(warningsAndNotices({ notices: [n] }), plain);
    expect(text(NOTICES.pending_items)).toBe(
      `${TEXTS.notice}: health has 2 pending items, the oldest opened 2026-11-10T13:04:00.000Z: saveslot pending list --slot health`,
    );
    expect(text(NOTICES.schema_updated)).toBe(
      `${TEXTS.notice}: the schema of health was updated from v1 to v2; changed: health.runs.pace: saveslot slot describe health`,
    );
    expect(text(NOTICES.migration_progress)).toContain(
      `40 of 100 done: saveslot pending show ${ID("pi")}`,
    );
    const { item: _, ...noItem } = NOTICES.migration_progress as Notice & { item?: string };
    expect(text(noItem as Notice)).toContain("40 of 100 done: saveslot pending list --slot health");
    expect(text(NOTICES.deletion_overdue)).toBe(
      `${TEXTS.notice}: a deletion in health (${ID("pi")}) is past its time and not carried out yet: saveslot pending show ${ID("pi")}`,
    );
  });

  it("one of something is said in the singular, more in the plural", () => {
    const text = (w: Warning) => render(warningsAndNotices({ warnings: [w] }), plain);
    const one = (w: Warning, x: object) => text({ ...w, ...x } as Warning);
    expect(one(WARNINGS.rounded, { scale: 1 })).toContain("rounded to 1 decimal place:");
    expect(text(WARNINGS.rounded)).toContain("rounded to 2 decimal places:");
    expect(one(WARNINGS.evidence_unreferenced, { evidence: [1] })).toContain(
      "evidence segment 1 is cited by no op: stored as source data, but no value comes from it",
    );
    expect(text(WARNINGS.evidence_unreferenced)).toContain(
      "evidence segments 1, 2 are cited by no op",
    );
    expect(one(WARNINGS.external_key_skipped, { ops: [3] })).toContain(
      "op 3 was skipped; it says why above",
    );
    expect(text(WARNINGS.external_key_skipped)).toContain("ops 1, 3 were skipped; each says why");
    expect(text(WARNINGS.external_key_resync)).toContain("1 row loses its source key");
    expect(one(WARNINGS.external_key_resync, { rows_total: 12 })).toContain(
      "12 rows lose their source key",
    );
    expect(text(WARNINGS.evidence_not_stored)).toContain("segment 0; op 1's own segments 0, 1");
  });

  it("a warning says what it carries", () => {
    const text = (w: Warning) => render(warningsAndNotices({ warnings: [w] }), plain);
    expect(text(WARNINGS.unit_converted)).toBe(
      `${TEXTS.warning}: op 0: distance converted to the field's unit: 5 mi → 8.04672 km`,
    );
    expect(text(WARNINGS.clock_behind_log)).toBe(
      `${TEXTS.warning}: the service's clock is 10 min behind the log's end; the time recorded is the log's end`,
    );
    expect(text(WARNINGS.sv_fallback)).toContain(
      "schema v3 was used, the one the receipt of #41 gave",
    );
  });

  it("a code the contract does not have, or one without its fields: its fields, as before", () => {
    const text = render(
      warningsAndNotices({
        warnings: [{ code: "not_a_code", x: 1 } as never],
        notices: [{ code: "pending_items", slot: "health" } as never],
      }),
      plain,
    );
    expect(text.split("\n")).toEqual([
      `${TEXTS.warning} not_a_code x=1`,
      `${TEXTS.notice} pending_items slot="health"`,
    ]);
  });
});
