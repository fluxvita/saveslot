// The mock's data: fictional Artifacts, typed by the contract's types, so a change there that the
// mock no longer fits fails the type check instead of drifting apart from the service.

import type {
  Actor,
  ArtifactEvaluation,
  ArtifactGetResult,
  ArtifactProblem,
  ArtifactSummary,
} from "@fluxvita/saveslot-contract";

const owner: Actor = { kind: "user", id: `u_${"1".repeat(26)}`, name: "alex" };
const agent: Actor = { kind: "connection", id: `cn_${"2".repeat(16)}`, name: "Desktop assistant" };
const SLOT = `sl_${"3".repeat(16)}` as ArtifactSummary["slot"];
const AT = "2026-12-14T08:00:00.000Z";

/** An Artifact of the mock: its summary, its stored Spec, and what an evaluation gives. */
export interface MockArtifact {
  readonly summary: ArtifactSummary;
  readonly spec: ArtifactGetResult["spec"];
  readonly evaluation?: ArtifactEvaluation;
  readonly problems?: ArtifactProblem[];
}

const spending: MockArtifact = {
  summary: {
    id: `ar_${"A".repeat(16)}`,
    slot: SLOT,
    title: "Spending this month",
    rev: 3,
    rev_token: "3.0",
    updated_at: AT,
    updated_by: agent,
    health: "ok",
  },
  spec: {
    spec_version: 1,
    title: "Spending this month",
    params: {
      period: {
        kind: "date_range",
        label: "Period",
        default: "this_month",
        presets: ["this_month", "last_month"],
      },
    },
    queries: {
      summary: {
        sql: "SELECT count(*) AS entries, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2",
        args: [
          { param: "period", part: "from" },
          { param: "period", part: "to" },
        ],
      },
    },
    blocks: [
      {
        id: "kpis",
        type: "stats",
        width: "full",
        query: "summary",
        items: [
          { label: "Entries", column: "entries" },
          { label: "Spent", column: "total" },
        ],
      },
    ],
  },
  evaluation: {
    artifact: `ar_${"A".repeat(16)}`,
    rev: 3,
    at: AT,
    params: {
      period: { kind: "date_range", preset: "this_month", from: "2026-12-01", to: "2026-12-31" },
    },
    sv: 2,
    etag: "e-spending-1",
    queries: {
      summary: {
        status: "ok",
        columns: [
          { name: "entries", type: "integer" },
          { name: "total", type: "decimal", unit: "CNY" },
        ],
        rows: [[12, "1834.50"]],
      },
    },
  },
};

const broken: MockArtifact = {
  summary: {
    id: `ar_${"B".repeat(16)}`,
    slot: SLOT,
    title: "Runs by week",
    rev: 1,
    rev_token: "1.0",
    updated_at: AT,
    updated_by: owner,
    health: "broken",
  },
  spec: {
    spec_version: 1,
    title: "Runs by week",
    queries: { weekly: { sql: "SELECT week, km FROM weekly_runs ORDER BY week" } },
    blocks: [
      {
        id: "trend",
        type: "chart",
        width: "full",
        query: "weekly",
        kind: "line",
        x: "week",
        y: ["km"],
      },
    ],
  },
  evaluation: {
    artifact: `ar_${"B".repeat(16)}`,
    rev: 1,
    at: AT,
    params: {},
    sv: 2,
    etag: "e-runs-1",
    queries: {
      weekly: { status: "failed", error: { code: "sql_rejected", reason: "unknown_name" } },
    },
  },
  problems: [
    {
      path: "/queries/weekly",
      code: "sql_rejected",
      sql_reason: "unknown_name",
      blocks: ["trend"],
    },
  ],
};

const removed: MockArtifact = {
  summary: {
    id: `ar_${"C".repeat(16)}`,
    slot: `sl_${"4".repeat(16)}` as ArtifactSummary["slot"],
    title: "Garden watering",
    rev: 2,
    rev_token: "2.0",
    updated_at: AT,
    updated_by: agent,
    health: "source_removed",
  },
  spec: {
    spec_version: 1,
    title: "Garden watering",
    queries: { last: { sql: "SELECT plant, watered_on FROM watering ORDER BY watered_on DESC" } },
    blocks: [
      {
        id: "list",
        type: "table",
        width: "full",
        query: "last",
        columns: [{ label: "Plant", column: "plant" }],
      },
    ],
  },
  evaluation: {
    artifact: `ar_${"C".repeat(16)}`,
    rev: 2,
    at: AT,
    params: {},
    sv: 1,
    etag: "e-garden-1",
    queries: { last: { status: "source_removed" } },
  },
};

/** The mock's Artifacts: one that evaluates, one whose query fails, one whose slot was removed. */
export const ARTIFACTS: readonly MockArtifact[] = [spending, broken, removed];

export const USER = owner;
export const REVISION_ACTOR = agent;
