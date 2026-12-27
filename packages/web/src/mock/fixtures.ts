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
    description: "Expenses, category share, merchant ranking, and monthly budgets.",
    params: {
      period: {
        kind: "date_range",
        label: "Period",
        default: "this_month",
        presets: ["this_month", "last_month", "last_30_days"],
        custom: true,
        max_days: 90,
      },
    },
    queries: {
      summary: {
        sql: "SELECT count(*) AS entries, sum(amount) AS total, avg(amount) AS avg_entry FROM expenses WHERE spent_on BETWEEN $1 AND $2",
        args: [
          { param: "period", part: "from" },
          { param: "period", part: "to" },
        ],
      },
      daily: {
        sql: "SELECT spent_on, sum(amount) AS total, sum(amount) > 800 AS is_spike FROM expenses WHERE spent_on BETWEEN $1 AND $2 GROUP BY spent_on ORDER BY spent_on",
        args: [
          { param: "period", part: "from" },
          { param: "period", part: "to" },
        ],
      },
      by_category: {
        sql: "SELECT category, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2 GROUP BY category ORDER BY total DESC",
        args: [
          { param: "period", part: "from" },
          { param: "period", part: "to" },
        ],
      },
      top_merchants: {
        sql: "SELECT merchant, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2 GROUP BY merchant ORDER BY total DESC",
        args: [
          { param: "period", part: "from" },
          { param: "period", part: "to" },
        ],
      },
      budgets: {
        sql: "SELECT category, spent, limit_amount, polarity FROM monthly_budgets",
      },
      recent: {
        sql: "SELECT spent_on, merchant, amount, status, tone FROM expenses WHERE spent_on BETWEEN $1 AND $2 ORDER BY spent_on DESC",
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
          { label: "Average entry", column: "avg_entry" },
        ],
      },
      {
        id: "daily_trend",
        type: "chart",
        width: "two_thirds",
        title: "Daily spending",
        query: "daily",
        kind: "bar",
        x: "spent_on",
        y: [{ column: "total", label: "Spent" }],
        highlight_column: "is_spike",
      },
      {
        id: "category_share",
        type: "chart",
        width: "third",
        title: "By category",
        query: "by_category",
        kind: "donut",
        x: "category",
        y: ["total"],
      },
      {
        id: "merchant_rank",
        type: "chart",
        width: "two_thirds",
        title: "Top merchants",
        query: "top_merchants",
        kind: "hbar",
        x: "merchant",
        y: [{ column: "total", label: "Spent" }],
      },
      {
        id: "summary_note",
        type: "insight",
        width: "third",
        title: "Agent note",
        based_on: ["summary"],
        body: "Total spending is {{summary.total}} across {{summary.entries}} entries.",
      },
      {
        id: "budget_goals",
        type: "goals",
        width: "full",
        title: "Monthly budgets",
        query: "budgets",
        label_column: "category",
        current_column: "spent",
        target_column: "limit_amount",
        polarity_column: "polarity",
        start_column: "began_at",
      },
      {
        id: "recent_table",
        type: "table",
        width: "full",
        title: "Recent entries",
        query: "recent",
        bar_column: "amount",
        columns: [
          { label: "Merchant", column: "merchant" },
          { label: "Date", column: "spent_on" },
          { label: "Amount", column: "amount" },
          { label: "Status", column: "status", tone_column: "tone" },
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
    timezone: "Asia/Shanghai",
    etag: "e-spending-1",
    tables_changed_at: "2026-12-13T18:00:00.000Z",
    blocks_meta: {
      summary_note: { written_at: "2026-12-13T18:00:00.000Z", stale: true },
    },
    queries: {
      summary: {
        status: "ok",
        columns: [
          { name: "entries", type: "integer" },
          { name: "total", type: "decimal", unit: "CNY" },
          { name: "avg_entry", type: "decimal", unit: "CNY" },
        ],
        rows: [[12, "1834.50", "152.88"]],
      },
      daily: {
        status: "ok",
        columns: [
          { name: "spent_on", type: "date" },
          { name: "total", type: "decimal", unit: "CNY" },
          { name: "is_spike", type: "boolean" },
        ],
        rows: [
          ["2026-12-02", "124.00", false],
          ["2026-12-05", "310.50", false],
          ["2026-12-08", "920.00", true],
          ["2026-12-10", "195.00", false],
          ["2026-12-13", "285.00", false],
        ],
      },
      by_category: {
        status: "ok",
        columns: [
          { name: "category", type: "text" },
          { name: "total", type: "decimal", unit: "CNY" },
        ],
        rows: [
          ["Groceries", "680.50"],
          ["Hardware", "540.00"],
          ["Dining", "394.00"],
          ["Transport", "220.00"],
        ],
      },
      top_merchants: {
        status: "ok",
        columns: [
          { name: "merchant", type: "text" },
          { name: "total", type: "decimal", unit: "CNY" },
        ],
        rows: [
          ["Fresh Market Central", "520.50"],
          ["Tech Supply Direct", "540.00"],
          ["Corner Bistro", "244.00"],
          ["City Metro Pass", "220.00"],
          ["Roastery Cafe", "160.00"],
          ["Local Bakery", "150.00"],
        ],
      },
      budgets: {
        status: "ok",
        columns: [
          { name: "category", type: "text" },
          { name: "spent", type: "decimal", unit: "CNY" },
          { name: "limit_amount", type: "decimal", unit: "CNY" },
          { name: "polarity", type: "text" },
          { name: "began_at", type: "decimal", unit: "CNY" },
        ],
        rows: [
          ["Dining", "394.00", "350.00", "down_good", null],
          ["Groceries", "680.50", "900.00", "down_good", null],
          ["Transport", "220.00", "300.00", "down_good", null],
          ["Card balance", "2600.00", "500.00", "down_to", "5000.00"],
        ],
      },
      recent: {
        status: "ok",
        columns: [
          { name: "spent_on", type: "date" },
          { name: "merchant", type: "text" },
          { name: "amount", type: "decimal", unit: "CNY" },
          { name: "status", type: "enum" },
          { name: "tone", type: "text" },
        ],
        rows: [
          ["2026-12-13", "Fresh Market Central", "285.00", "Confirmed", "good"],
          ["2026-12-10", "Corner Bistro", "195.00", "Awaiting", "warn"],
          ["2026-12-08", "Tech Supply Direct", "540.00", "Confirmed", "good"],
          ["2026-12-05", "Roastery Cafe", "160.00", "Confirmed", "good"],
          ["2026-12-02", "Local Bakery", "124.00", "Confirmed", "good"],
        ],
        marks_summary: {
          disputed: 0,
          awaiting: 1,
          flagged: 0,
          premise_changed: 0,
          possibly_affected: 1,
          // An item the mock has (MOCK_PENDING_2_ID of ./browsing-fixtures.ts, which imports this file).
          items: [`pi_${"2".repeat(16)}`],
        },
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
    timezone: "Asia/Shanghai",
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
    timezone: "Asia/Shanghai",
    etag: "e-garden-1",
    queries: { last: { status: "source_removed" } },
  },
};

/** The mock's Artifacts: one that evaluates, one whose query fails, one whose slot was removed. */
export const ARTIFACTS: readonly MockArtifact[] = [spending, broken, removed];

export const USER = owner;
export const REVISION_ACTOR = agent;
