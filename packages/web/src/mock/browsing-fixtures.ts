// Fictional browsing fixtures for the 0.6.0 web viewer dev mock and unit tests (#639).
// Uses type-only workspace imports so `vite.config.ts` can load the mock without built packages.

import type {
  Actor,
  CatalogTable,
  DateStr,
  PendingListItem,
  SlotId,
} from "@fluxvita/saveslot-contract";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import { USER } from "./fixtures.ts";

/** A table's ID as the contract types it (`t` and a number). */
type TableId = CatalogTable["table_id"];

const DESKTOP_AGENT: Actor = {
  kind: "connection",
  id: `cn_${"2".repeat(16)}`,
  name: "Desktop assistant",
};

const SYNC_AGENT: Actor = {
  kind: "connection",
  id: `cn_${"5".repeat(16)}`,
  name: "Health sync connector",
};

export const MOCK_LEDGER_SLOT_ID: SlotId = `sl_${"3".repeat(16)}`;
export const MOCK_HEALTH_SLOT_ID: SlotId = `sl_${"4".repeat(16)}`;
export const MOCK_READING_SLOT_ID: SlotId = `sl_${"5".repeat(16)}`;

export const MOCK_TABLE_EXPENSES_ID: TableId = "t101";
export const MOCK_TABLE_BUDGETS_ID: TableId = "t102";
export const MOCK_TABLE_MONTHLY_SUMMARY_ID: TableId = "t103";
export const MOCK_TABLE_WORKOUTS_ID: TableId = "t104";
export const MOCK_TABLE_WEIGHT_ID: TableId = "t105";
export const MOCK_TABLE_WEARABLE_SLEEP_ID: TableId = "t106";
export const MOCK_TABLE_BOOKS_ID: TableId = "t107";

export interface MockSlotFixture {
  readonly summary: BrowsingCatalogSlot;
  readonly tables: readonly BrowsingCatalogTable[];
}

const ledgerTables: readonly BrowsingCatalogTable[] = [
  {
    table: "ledger.expenses",
    table_id: MOCK_TABLE_EXPENSES_ID,
    slot: "ledger",
    sv: 4,
    timezone: "Asia/Shanghai",
    kind: "base",
    description: "Daily spending records with merchant, category, amount, and payment method.",
    label: { en: "Expenses", "zh-CN": "日常支出" },
    time: { type: "event", field: "spent_on" },
    external_key: ["receipt_id"],
    duplicate_keys: [["spent_on", "merchant", "amount"]],
    together: [["amount", "currency"]],
    fields: [
      {
        name: "spent_on",
        type: "date",
        description: "Date when the expense took place.",
        label: { en: "Spent date", "zh-CN": "消费日期" },
        required: true,
        examples: ["2026-12-14", "2026-12-12"],
      },
      {
        name: "merchant",
        type: "text",
        description: "Merchant or payee name.",
        label: { en: "Merchant", "zh-CN": "商户" },
        required: true,
        examples: ["Fresh Market", "City Transit"],
      },
      {
        name: "category",
        type: "enum",
        description: "Spending category.",
        label: { en: "Category", "zh-CN": "分类" },
        required: true,
        values: ["Groceries", "Dining", "Transport", "Utilities", "Housing", "Other"],
        examples: ["Groceries", "Dining"],
      },
      {
        name: "amount",
        type: "decimal",
        description: "Transaction amount.",
        label: { en: "Amount", "zh-CN": "金额" },
        required: true,
        min: "0.01",
        precision: { scale: 2, rounding: "half_even" },
        examples: ["128.40", "42.00"],
      },
      {
        name: "currency",
        type: "enum",
        description: "ISO currency code.",
        label: { en: "Currency", "zh-CN": "币种" },
        required: true,
        values: ["USD", "CNY", "EUR"],
        examples: ["USD"],
      },
      {
        name: "receipt_id",
        type: "text",
        description: "External receipt reference if imported.",
        label: { en: "Receipt ID", "zh-CN": "小票编号" },
      },
      {
        name: "note",
        type: "text",
        description: "Optional note on the purchase.",
        label: { en: "Note", "zh-CN": "备注" },
      },
    ],
    profile: {
      rows: 248,
      time_range: { from: "2026-01-03", to: "2026-12-14" },
    },
    described_by: { actor: DESKTOP_AGENT, sv: 4 },
  },
  {
    table: "ledger.monthly_budgets",
    table_id: MOCK_TABLE_BUDGETS_ID,
    slot: "ledger",
    sv: 4,
    timezone: "Asia/Shanghai",
    kind: "base",
    description: "Monthly target cap per category across validity intervals.",
    label: { en: "Monthly budgets", "zh-CN": "月度预算" },
    time: { type: "state", granularity: "date" },
    entity_key: ["category"],
    fields: [
      {
        name: "category",
        type: "enum",
        description: "Budget category key.",
        label: { en: "Category", "zh-CN": "分类" },
        required: true,
        values: ["Groceries", "Dining", "Transport", "Utilities", "Housing", "Other"],
      },
      {
        name: "limit_amount",
        type: "decimal",
        description: "Monthly spending target.",
        label: { en: "Monthly limit", "zh-CN": "月度上限" },
        required: true,
        min: "0",
        precision: { scale: 2, rounding: "half_even" },
        examples: ["2500.00", "900.00"],
      },
      {
        name: "owner_note",
        type: "text",
        description: "Context behind the chosen cap.",
        label: { en: "Rationale", "zh-CN": "调整说明" },
      },
    ],
    profile: {
      rows: 6,
      time_range: { from: "2026-01-01" },
    },
    described_by: { actor: USER, sv: 3 },
  },
  {
    table: "ledger.monthly_summary",
    table_id: MOCK_TABLE_MONTHLY_SUMMARY_ID,
    slot: "ledger",
    sv: 4,
    timezone: "Asia/Shanghai",
    kind: "derived",
    description: "Category totals aggregated by calendar month from ledger.expenses.",
    label: { en: "Monthly category rollup", "zh-CN": "月度分类汇总" },
    fields: [
      {
        name: "month",
        type: "text",
        description: "Calendar month (YYYY-MM).",
        label: { en: "Month", "zh-CN": "月份" },
      },
      {
        name: "category",
        type: "text",
        description: "Expense category.",
        label: { en: "Category", "zh-CN": "分类" },
      },
      {
        name: "total_amount",
        type: "decimal",
        description: "Sum of amounts in the month.",
        label: { en: "Total spent", "zh-CN": "累计金额" },
      },
      {
        name: "entry_count",
        type: "integer",
        description: "Number of expense records.",
        label: { en: "Entries", "zh-CN": "笔数" },
      },
    ],
    rule: {
      id: "rl_ledger_monthly_01",
      version: 2,
      sql: "SELECT substr(spent_on, 1, 7) AS month, category, sum(amount) AS total_amount, count(*) AS entry_count FROM expenses GROUP BY 1, 2",
      time_dependency: "none",
      depends_on: ["expenses.spent_on", "expenses.category", "expenses.amount"],
    },
    profile: {
      rows: 42,
    },
  },
];

const healthTables: readonly BrowsingCatalogTable[] = [
  {
    table: "health.workouts",
    table_id: MOCK_TABLE_WORKOUTS_ID,
    slot: "health",
    sv: 2,
    timezone: "Asia/Shanghai",
    kind: "base",
    description: "Logged runs, strength sessions, and cycling workouts.",
    label: { en: "Workouts", "zh-CN": "运动记录" },
    time: { type: "event", field: "performed_at" },
    fields: [
      {
        name: "performed_at",
        type: "zoned_datetime",
        description: "Start time of the workout.",
        label: { en: "Time", "zh-CN": "开始时间" },
        required: true,
      },
      {
        name: "activity",
        type: "enum",
        description: "Workout discipline.",
        label: { en: "Activity", "zh-CN": "项目" },
        required: true,
        values: ["Run", "Strength", "Cycling", "Swim", "Walk"],
      },
      {
        name: "duration_min",
        type: "integer",
        description: "Active workout duration.",
        label: { en: "Duration", "zh-CN": "时长" },
        required: true,
        unit: "min",
        min: "1",
        max: "600",
        examples: ["35", "50"],
      },
      {
        name: "distance_km",
        type: "quantity",
        description: "Distance covered when applicable.",
        label: { en: "Distance", "zh-CN": "距离" },
        unit: "km",
        examples: ["5.2", "10.0"],
      },
    ],
    profile: {
      rows: 84,
      time_range: { from: "2026-06-01T07:15:00+08:00", to: "2026-12-14T07:30:00+08:00" },
    },
    described_by: { actor: SYNC_AGENT, sv: 2 },
  },
  {
    table: "health.body_metrics",
    table_id: MOCK_TABLE_WEIGHT_ID,
    slot: "health",
    sv: 2,
    timezone: "Asia/Shanghai",
    kind: "base",
    description: "Ongoing body metrics tracked over time.",
    label: { en: "Body metrics", "zh-CN": "身体指标" },
    time: { type: "state", granularity: "date" },
    entity_key: ["metric"],
    fields: [
      {
        name: "metric",
        type: "enum",
        description: "Tracked metric identifier.",
        label: { en: "Metric", "zh-CN": "指标" },
        required: true,
        values: ["weight", "resting_hr", "vo2_max"],
      },
      {
        name: "value",
        type: "quantity",
        description: "Recorded measurement value.",
        label: { en: "Value", "zh-CN": "数值" },
        required: true,
        unit: "kg",
        examples: ["68.0", "67.4"],
      },
      {
        name: "source_device",
        type: "text",
        description: "Scale or wearable that recorded the reading.",
        label: { en: "Device", "zh-CN": "设备" },
      },
    ],
    profile: {
      rows: 19,
      time_range: { from: "2026-06-01" },
    },
    described_by: { actor: DESKTOP_AGENT, sv: 2 },
  },
  {
    table: "health.wearable_sleep",
    table_id: MOCK_TABLE_WEARABLE_SLEEP_ID,
    slot: "health",
    sv: 2,
    timezone: "Asia/Shanghai",
    kind: "linked",
    description: "Read-only nightly sleep sessions fetched from the connected wearable provider.",
    label: { en: "Wearable sleep", "zh-CN": "睡眠同步（只读）" },
    link: {
      provider: "wearable-health",
      facts: {
        rows: 120,
        earliest: "2026-08-15T15:00:00.000Z",
        latest: "2026-12-14T00:00:00.000Z",
      },
    },
    time: { type: "event", field: "sleep_date" },
    fields: [
      {
        name: "sleep_date",
        type: "date",
        description: "Wake-up calendar date.",
        label: { en: "Date", "zh-CN": "日期" },
        required: true,
      },
      {
        name: "duration_min",
        type: "integer",
        description: "Total sleep duration in minutes.",
        label: { en: "Sleep duration", "zh-CN": "睡眠时长" },
        unit: "min",
      },
      {
        name: "readiness_score",
        type: "integer",
        description: "Provider readiness score (0–100).",
        label: { en: "Readiness", "zh-CN": "恢复评分" },
        min: "0",
        max: "100",
      },
    ],
  },
];

const readingTables: readonly BrowsingCatalogTable[] = [
  {
    table: "reading.books",
    table_id: MOCK_TABLE_BOOKS_ID,
    slot: "reading",
    sv: 1,
    timezone: "Asia/Shanghai",
    kind: "base",
    description: "Books read, reading status, and key takeaways.",
    label: { en: "Books", "zh-CN": "书单" },
    time: { type: "none" },
    fields: [
      {
        name: "title",
        type: "text",
        description: "Book title.",
        label: { en: "Title", "zh-CN": "书名" },
        required: true,
        examples: ["Designing Data-Intensive Applications"],
      },
      {
        name: "author",
        type: "text",
        description: "Author name.",
        label: { en: "Author", "zh-CN": "作者" },
      },
      {
        name: "status",
        type: "enum",
        description: "Reading progress.",
        label: { en: "Status", "zh-CN": "状态" },
        values: ["queued", "reading", "finished"],
      },
      {
        name: "rating",
        type: "integer",
        description: "Personal rating from 1 to 5.",
        label: { en: "Rating", "zh-CN": "评分" },
        min: "1",
        max: "5",
      },
    ],
    profile: {
      rows: 14,
    },
    described_by: { actor: USER, sv: 1 },
  },
];

function summarizeSlot(
  slot: string,
  slotId: SlotId,
  sv: number,
  description: string,
  tables: readonly BrowsingCatalogTable[],
  counts: { rows: number; pending: number },
  latest?: DateStr,
): MockSlotFixture {
  return {
    summary: {
      slot,
      slot_id: slotId,
      sv,
      timezone: "Asia/Shanghai",
      description,
      counts,
      hints: {
        rows_about: counts.rows >= 100 ? "100+" : counts.rows >= 10 ? "10+" : "<10",
        ...(latest !== undefined ? { latest } : {}),
      },
      tables: tables.map((t) => ({
        table: t.table,
        table_id: t.table_id,
        kind: t.kind,
        description: t.description,
        ...(t.aliases !== undefined ? { aliases: t.aliases } : {}),
        ...(t.label !== undefined ? { label: t.label } : {}),
        ...(t.profile !== undefined ? { profile: t.profile } : {}),
      })),
    },
    tables,
  };
}

export const MOCK_SLOTS: readonly MockSlotFixture[] = [
  summarizeSlot(
    "ledger",
    MOCK_LEDGER_SLOT_ID,
    4,
    "Personal expenses, monthly budgets, and rolled-up category totals.",
    ledgerTables,
    { rows: 254, pending: 2 },
    "2026-12-14",
  ),
  summarizeSlot(
    "health",
    MOCK_HEALTH_SLOT_ID,
    2,
    "Workouts, body metrics, and synced wearable sleep records.",
    healthTables,
    { rows: 103, pending: 1 },
    "2026-12-14",
  ),
  summarizeSlot(
    "reading",
    MOCK_READING_SLOT_ID,
    1,
    "Books, notes, and reading progress.",
    readingTables,
    { rows: 14, pending: 0 },
  ),
];

export const MOCK_PENDING_ITEMS: readonly PendingListItem[] = [
  {
    id: `pi_${"1".repeat(16)}`,
    type: "conflict",
    status: "open",
    slot: "ledger",
    sv: 4,
    // As the service gives it: the table by name, the row, and the conflict unit by field names.
    target: {
      table: "ledger.expenses",
      row: `r_${"A".repeat(26)}`,
      unit: ["amount", "currency"],
    },
    reason: "stale_write",
    opened_at: "2026-12-14T07:45:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { fields: ["amount", "currency"] },
  },
  {
    id: `pi_${"2".repeat(16)}`,
    type: "awaiting_confirmation",
    status: "open",
    slot: "ledger",
    sv: 4,
    // A state table's entity, with the item's spans (date granularity: no inclusive end when open).
    target: {
      table: "ledger.monthly_budgets",
      entity: `e_${"B".repeat(26)}`,
      unit: ["limit_amount"],
      spans: [{ valid_from: "2026-12-01", valid_to: null }],
    },
    reason: "other_writer",
    opened_at: "2026-12-14T07:10:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { fields: ["limit_amount"] },
  },
  {
    id: `pi_${"3".repeat(16)}`,
    type: "conflict",
    status: "open",
    slot: "health",
    sv: 2,
    target: {
      table: "health.body_metrics",
      entity: `e_${"C".repeat(26)}`,
      unit: ["value"],
      spans: [
        { valid_from: "2026-12-10", valid_to: "2026-12-14", valid_to_inclusive: "2026-12-13" },
      ],
    },
    reason: "stale_write",
    opened_at: "2026-12-14T06:30:00.000Z",
    opened_by: SYNC_AGENT,
    summary: { fields: ["value"] },
  },
];
