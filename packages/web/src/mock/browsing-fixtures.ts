// Fictional browsing fixtures for the 0.6.0 web viewer dev mock and unit tests (#639).
// Uses type-only workspace imports so `vite.config.ts` can load the mock without built packages.

import type {
  ActivityEntry,
  Actor,
  AsOfResult,
  CatalogTable,
  DateStr,
  DeleteConfirm,
  DeletionPreviewResult,
  EntityId,
  ItemId,
  PendingDetailResult,
  PendingListItem,
  Row,
  RowId,
  SlotId,
  SourceId,
  SourcesGetResult,
  TargetRef,
  TimelineResult,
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
/** An empty slot, which can be removed. */
export const MOCK_SCRATCH_SLOT_ID: SlotId = `sl_${"6".repeat(16)}`;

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
    table: "expenses",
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
    table: "monthly_budgets",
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
    table: "monthly_summary",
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
    table: "workouts",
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
    table: "body_metrics",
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
    table: "wearable_sleep",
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
    table: "books",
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
  summarizeSlot("scratch", MOCK_SCRATCH_SLOT_ID, 1, "Set up and never used.", [], {
    rows: 0,
    pending: 0,
  }),
];

export const MOCK_PENDING_1_ID: ItemId = `pi_${"1".repeat(16)}`;
export const MOCK_PENDING_2_ID: ItemId = `pi_${"2".repeat(16)}`;
export const MOCK_PENDING_3_ID: ItemId = `pi_${"3".repeat(16)}`;
export const MOCK_PENDING_4_ID: ItemId = `pi_${"4".repeat(16)}`;
export const MOCK_PENDING_5_ID: ItemId = `pi_${"5".repeat(16)}`;
export const MOCK_PENDING_6_ID: ItemId = `pi_${"6".repeat(16)}`;
export const MOCK_PENDING_7_ID: ItemId = `pi_${"7".repeat(16)}`;
export const MOCK_PENDING_8_ID: ItemId = `pi_${"8".repeat(16)}`;
export const MOCK_PENDING_9_ID: ItemId = `pi_${"9".repeat(16)}`;
export const MOCK_PENDING_10_ID: ItemId = `pi_${"A".repeat(16)}`;

export const MOCK_PENDING_ITEMS: readonly PendingListItem[] = [
  {
    id: MOCK_PENDING_1_ID,
    type: "conflict",
    status: "open",
    slot: "ledger",
    sv: 4,
    // As the service gives it: the table by name, the row, and the conflict unit by field names.
    target: { table: "ledger.expenses", row: `r_${"0".repeat(15)}1`, unit: ["amount", "currency"] },
    reason: "stale_write",
    opened_at: "2026-12-14T07:45:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { fields: ["amount", "currency"] },
  },
  {
    id: MOCK_PENDING_2_ID,
    type: "awaiting_confirmation",
    status: "open",
    slot: "ledger",
    sv: 4,
    // A state table's entity, with the item's spans (date granularity: no inclusive end when open).
    target: {
      table: "ledger.monthly_budgets",
      entity: `e_${"0".repeat(15)}1`,
      unit: ["limit_amount"],
      spans: [{ valid_from: "2026-07-01", valid_to: null }],
    },
    reason: "other_writer",
    opened_at: "2026-12-14T07:10:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { fields: ["limit_amount"] },
  },
  {
    id: MOCK_PENDING_3_ID,
    type: "conflict",
    status: "open",
    slot: "health",
    sv: 2,
    target: {
      table: "health.body_metrics",
      entity: `e_${"0".repeat(13)}101`,
      unit: ["value"],
      spans: [
        { valid_from: "2026-12-10", valid_to: "2026-12-14", valid_to_inclusive: "2026-12-13" },
      ],
    },
    reason: "stale_write",
    opened_at: "2026-12-14T06:30:00.000Z",
    opened_by: SYNC_AGENT,
    blocked: true,
    summary: { fields: ["value"] },
  },
  {
    id: MOCK_PENDING_4_ID,
    type: "deletion",
    status: "open",
    slot: "ledger",
    sv: 4,
    reason: "request",
    opened_at: "2026-12-21T08:00:00.000Z",
    opened_by: USER,
    summary: { totals: { sources: 1, rows: 54, derived: 2 } },
  },
  {
    id: MOCK_PENDING_5_ID,
    type: "schema_change",
    status: "open",
    slot: "ledger",
    sv: 4,
    reason: "schema_change",
    opened_at: "2026-12-14T04:20:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { changes: 3 },
  },
  {
    id: MOCK_PENDING_6_ID,
    type: "flagged",
    status: "open",
    slot: "ledger",
    sv: 4,
    target: { table: "ledger.expenses", row: `r_${"0".repeat(15)}2` },
    reason: "duplicate_keys",
    opened_at: "2026-12-14T03:50:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { fields: ["spent_on", "merchant", "amount"] },
  },
  {
    id: MOCK_PENDING_7_ID,
    type: "deletion",
    status: "open",
    slot: "ledger",
    sv: 4,
    reason: "request",
    opened_at: "2026-12-03T08:00:00.000Z",
    opened_by: USER,
    overdue: true,
    summary: { totals: { sources: 1, rows: 2, derived: 1 } },
  },
  {
    id: MOCK_PENDING_8_ID,
    type: "awaiting_confirmation",
    status: "resolved",
    slot: "ledger",
    sv: 4,
    target: { table: "ledger.expenses", row: `r_${"0".repeat(15)}4`, unit: ["*"] },
    reason: "undo_includes_later",
    opened_at: "2026-12-10T09:00:00.000Z",
    opened_by: DESKTOP_AGENT,
    summary: { fields: [] },
  },
  {
    id: MOCK_PENDING_9_ID,
    type: "conflict",
    status: "superseded",
    slot: "health",
    sv: 2,
    target: { table: "health.workouts", row: `r_${"0".repeat(13)}201`, unit: ["duration_min"] },
    reason: "stale_write",
    opened_at: "2026-12-09T11:00:00.000Z",
    opened_by: SYNC_AGENT,
    summary: { fields: ["duration_min"] },
  },
  {
    id: MOCK_PENDING_10_ID,
    type: "schema_change",
    status: "open",
    slot: "health",
    sv: 2,
    reason: "schema_change",
    opened_at: "2026-12-14T02:15:00.000Z",
    opened_by: SYNC_AGENT,
    summary: { changes: 1 },
  },
];

export const MOCK_SOURCE_RECEIPT_ID: SourceId = `s_${"1".repeat(16)}`;
export const MOCK_SOURCE_BULK_ID: SourceId = `s_${"2".repeat(16)}`;
export const MOCK_SOURCE_PENDING_DEL_ID: SourceId = `s_${"3".repeat(16)}`;
export const MOCK_SOURCE_REMOVED_ID: SourceId = `s_${"4".repeat(16)}`;
export const MOCK_SOURCE_FLAGGED_ID: SourceId = `s_${"6".repeat(16)}`;

const PENDING_1: ItemId = `pi_${"1".repeat(16)}`;
const PENDING_2: ItemId = `pi_${"2".repeat(16)}`;
const PENDING_3: ItemId = `pi_${"3".repeat(16)}`;
const PENDING_4: ItemId = `pi_${"4".repeat(16)}`;

const padId = (prefix: "r" | "e", n: number): RowId | EntityId =>
  `${prefix}_${String(n).padStart(16, "0")}` as RowId | EntityId;

const EXPENSE_BASE_ROWS: readonly Row[] = Array.from({ length: 26 }, (_, i) => {
  const num = i + 1;
  const day = String(Math.max(1, 28 - i)).padStart(2, "0");
  const categories = ["Groceries", "Dining", "Transport", "Utilities", "Housing", "Other"] as const;
  const merchants = [
    "Fresh Market",
    "Corner Roasters",
    "City Transit",
    "North Power",
    "Harbor Bakery",
    "Book Loft",
  ] as const;
  const category = categories[i % categories.length] ?? "Other";
  const merchant = merchants[i % merchants.length] ?? "Fresh Market";
  const amount = (18.5 + i * 7.25).toFixed(2);
  const rowId = padId("r", num) as RowId;

  const base: Row = {
    table: "ledger.expenses",
    row: rowId,
    ver: `v${100 - i}.0`,
    values: {
      spent_on: `2026-12-${day}`,
      merchant,
      category,
      amount,
      currency: "USD",
      receipt_id: `rcp-2026-${String(num).padStart(3, "0")}`,
      note: i === 0 ? "Weekly grocery basket" : null,
    },
    detail: {
      seq: 100 - i,
      recorded_at: `2026-12-${day}T09:15:00.000Z`,
      fields: {
        spent_on: { field_id: "f_spent_on", level: "user_stated", literal: "hit" },
        merchant: { field_id: "f_merchant", level: "user_stated", literal: "hit" },
        category: { field_id: "f_category", level: "agent_inferred", literal: "miss" },
        amount: { field_id: "f_amount", level: "user_stated", literal: "hit" },
        currency: { field_id: "f_currency", level: "user_stated", literal: "hit" },
        receipt_id: { field_id: "f_receipt_id", level: "user_stated", literal: "hit" },
        note: { field_id: "f_note", level: "user_stated", literal: "hit" },
      },
      ...(i === 1
        ? {
            premises: [
              {
                premise: { table: "ledger.monthly_budgets", entity: padId("e", 1) as EntityId },
                seen: "v12.0",
                state: "changed",
                reason: "update",
                since: 88,
                fields: ["amount"],
                declared: { seq: 86, actor: DESKTOP_AGENT },
              },
              {
                hidden: true,
                state: "changed",
                since: 91,
                fields: ["category"],
              },
            ],
          }
        : {}),
    },
  };

  if (i === 0) {
    return {
      ...base,
      changed_by: DESKTOP_AGENT,
      marks: {
        disputed: [{ item: PENDING_1, fields: ["amount", "currency"] }],
        awaiting: [
          {
            item: PENDING_2,
            fields: ["note"],
            proposed: { note: "Split with household" },
          },
        ],
        corrected: true,
      },
    };
  }
  if (i === 1) {
    return {
      ...base,
      marks: {
        flagged: [
          {
            item: PENDING_1,
            reason: "duplicate_keys",
            related: { table: "ledger.expenses", row: padId("r", 1) as RowId },
          },
        ],
        possibly_affected: { reason: "correct" },
        premise_changed: [
          {
            premise: { table: "ledger.monthly_budgets", entity: padId("e", 1) as EntityId },
            seen: "v12.0",
            reason: "update",
            since: 88,
            fields: ["amount"],
            declared: { seq: 86, actor: DESKTOP_AGENT },
          },
          {
            hidden: true,
            since: 91,
            fields: ["category"],
          },
        ],
        premise_changed_total: 12,
      },
    };
  }
  if (i === 2) {
    // Its note was from a source deleted since: not given, where an empty one is null.
    const { note: _, ...values } = base.values;
    return {
      ...base,
      values,
      marks: {
        pending_deletion: { item: PENDING_4 },
        partially_deleted: true,
        dangling_ref: [{ field: "budget_ref", state: "deleted" }],
      },
    };
  }
  if (i === 3) {
    return {
      ...base,
      marks: {
        awaiting: [{ item: PENDING_2, fields: ["*"], proposed_revert: { undo: 95 } }],
      },
    };
  }
  if (i === 25) {
    return {
      ...base,
      marks: { revoked: { seq: 77 } },
    };
  }
  return base;
});

const BUDGET_ROWS: readonly Row[] = [
  {
    table: "ledger.monthly_budgets",
    entity: padId("e", 1) as EntityId,
    entity_key: { category: "Groceries" },
    ver: "v14.0",
    valid_from: "2026-01-01",
    valid_to: "2026-07-01",
    valid_to_inclusive: "2026-06-30",
    values: { category: "Groceries", limit_amount: "800.00", owner_note: "Spring cap" },
  },
  {
    table: "ledger.monthly_budgets",
    entity: padId("e", 1) as EntityId,
    entity_key: { category: "Groceries" },
    ver: "v14.0",
    valid_from: "2026-07-01",
    valid_to: null,
    values: { category: "Groceries", limit_amount: "950.00", owner_note: "Adjusted mid-year" },
    marks: {
      awaiting: [
        { item: PENDING_2, fields: ["limit_amount"], proposed: { limit_amount: "1000.00" } },
      ],
    },
  },
  {
    table: "ledger.monthly_budgets",
    entity: padId("e", 2) as EntityId,
    entity_key: { category: "Dining" },
    ver: "v11.0",
    valid_from: "2026-01-01",
    valid_to: null,
    values: { category: "Dining", limit_amount: "400.00", owner_note: null },
  },
];

const MONTHLY_SUMMARY_ROWS: readonly Row[] = [
  {
    table: "ledger.monthly_summary",
    key: { month: "2026-12", category: "Groceries" },
    values: { month: "2026-12", category: "Groceries", total_amount: "612.40", entry_count: "8" },
    marks: { computed_at_read: true },
    input_marks: {
      disputed: 1,
      awaiting: 1,
      flagged: 1,
      premise_changed: 2,
      items: [PENDING_1, PENDING_2],
    },
  },
  {
    table: "ledger.monthly_summary",
    key: { month: "2026-12", category: "Dining" },
    values: { month: "2026-12", category: "Dining", total_amount: "245.00", entry_count: "4" },
    marks: { computed_at_read: true },
  },
];

const WORKOUT_ROWS: readonly Row[] = [
  {
    table: "health.workouts",
    row: padId("r", 201) as RowId,
    ver: "v34.0",
    values: {
      performed_at: "2026-12-14T07:30:00+08:00[Asia/Shanghai]",
      activity: "Run",
      duration_min: "42",
      distance_km: { value: "8.1", unit: "km" },
    },
  },
  {
    table: "health.workouts",
    row: padId("r", 202) as RowId,
    ver: "v32.0",
    values: {
      // Written in another zone than the slot's: 18:10 there.
      performed_at: "2026-12-12T11:10:00+01:00[Europe/Paris]",
      activity: "Strength",
      duration_min: "55",
      distance_km: null,
    },
  },
];

const BODY_METRICS_ROWS: readonly Row[] = [
  {
    table: "health.body_metrics",
    entity: padId("e", 101) as EntityId,
    entity_key: { metric: "weight" },
    ver: "v29.0",
    valid_from: "2026-11-01",
    valid_to: null,
    values: {
      metric: "weight",
      value: { value: "67.4", unit: "kg" },
      source_device: "Smart Scale",
    },
    marks: { disputed: [{ item: PENDING_3, fields: ["value"] }] },
  },
];

const WEARABLE_SLEEP_ROWS: readonly Row[] = [
  {
    table: "health.wearable_sleep",
    values: { sleep_date: "2026-12-14", duration_min: "448", readiness_score: "84" },
    marks: { linked: true },
  },
  {
    table: "health.wearable_sleep",
    values: { sleep_date: "2026-12-13", duration_min: "412", readiness_score: "76" },
    marks: { linked: true },
  },
];

const BOOK_ROWS: readonly Row[] = [
  {
    table: "reading.books",
    row: padId("r", 401) as RowId,
    ver: "v8.0",
    values: {
      title: "Designing Data-Intensive Applications",
      author: "Martin Kleppmann",
      status: "finished",
      rating: "5",
    },
  },
  {
    table: "reading.books",
    row: padId("r", 402) as RowId,
    ver: "v9.0",
    values: {
      title: "The Timeless Way of Building",
      author: "Christopher Alexander",
      status: "reading",
      rating: null,
    },
  },
];

export const MOCK_TABLE_ROWS: Readonly<Record<string, readonly Row[]>> = {
  "ledger.expenses": EXPENSE_BASE_ROWS,
  "ledger.monthly_budgets": BUDGET_ROWS,
  "ledger.monthly_summary": MONTHLY_SUMMARY_ROWS,
  "health.workouts": WORKOUT_ROWS,
  "health.body_metrics": BODY_METRICS_ROWS,
  "health.wearable_sleep": WEARABLE_SLEEP_ROWS,
  "reading.books": BOOK_ROWS,
};

export const MOCK_SOURCES: Readonly<Record<string, SourcesGetResult>> = {
  [MOCK_SOURCE_RECEIPT_ID]: {
    mode: "get",
    id: MOCK_SOURCE_RECEIPT_ID,
    kind: "user_message",
    level: "user_stated",
    slot: "ledger",
    recorded_at: "2026-12-14T09:15:00.000Z",
    stated_at: "2026-12-14T08:50:00.000Z",
    actor: DESKTOP_AGENT,
    text: "Paid 18.50 USD at Fresh Market for groceries this morning (receipt rcp-2026-001).",
    produced: [
      {
        target: { table: "ledger.expenses", row: padId("r", 1) as RowId },
        seq: 100,
        fields: ["spent_on", "merchant", "category", "amount", "currency"],
        role: "value",
      },
    ],
  },
  [MOCK_SOURCE_BULK_ID]: {
    mode: "get",
    id: MOCK_SOURCE_BULK_ID,
    kind: "file_ref",
    level: "user_stated",
    slot: "ledger",
    recorded_at: "2026-12-13T12:00:00.000Z",
    actor: DESKTOP_AGENT,
    correction: true,
    file: {
      name: "december-card-statement.csv",
      mime: "text/csv",
      size: 18432,
      sha256: "a".repeat(64),
      origin: "uploads/december-card-statement.csv",
      excerpt:
        "spent_on,merchant,category,amount,currency\n2026-12-14,Fresh Market,Groceries,18.50,USD",
    },
    produced: Array.from({ length: 50 }, (_, idx) => ({
      target: { table: "ledger.expenses", row: padId("r", idx + 1) as RowId },
      seq: 100 - idx,
      fields: ["amount", "merchant"],
      role: "value" as const,
    })),
    produced_total: 64,
  },
  [MOCK_SOURCE_PENDING_DEL_ID]: {
    mode: "get",
    id: MOCK_SOURCE_PENDING_DEL_ID,
    kind: "user_message",
    level: "user_stated",
    slot: "ledger",
    recorded_at: "2026-12-11T08:00:00.000Z",
    actor: USER,
    deletion: {
      state: "pending",
      item: PENDING_4,
      expires_at: "2026-12-21T08:00:00.000Z",
    },
  },
  [MOCK_SOURCE_REMOVED_ID]: {
    mode: "get",
    id: MOCK_SOURCE_REMOVED_ID,
    kind: "tool_result",
    level: "user_stated",
    slot: "ledger",
    recorded_at: "2026-12-01T08:00:00.000Z",
    actor: DESKTOP_AGENT,
    deletion: {
      state: "removed",
      at: "2026-12-05T10:00:00.000Z",
      reason: "expiry",
    },
  },
  [MOCK_SOURCE_FLAGGED_ID]: {
    mode: "get",
    id: MOCK_SOURCE_FLAGGED_ID,
    kind: "user_message",
    level: "user_stated",
    slot: "ledger",
    recorded_at: "2026-12-14T03:45:00.000Z",
    actor: DESKTOP_AGENT,
    text: "Corner Roasters coffee 25.75 USD (possible duplicate entry).",
    produced: [
      {
        target: { table: "ledger.expenses", row: padId("r", 2) as RowId },
        seq: 99,
        fields: ["spent_on", "merchant", "amount"],
        role: "value",
      },
    ],
  },
};

export function mockTimelineFor(table: string, row: Row): TimelineResult {
  const isFirstExpense = table === "ledger.expenses" && row.row === padId("r", 1);
  return {
    mode: "timeline",
    target: {
      table,
      ...(row.row !== undefined ? { row: row.row } : {}),
      ...(row.entity !== undefined ? { entity: row.entity } : {}),
    },
    sv: 4,
    timezone: "Asia/Shanghai",
    ver: row.ver ?? "v100.0",
    total: isFirstExpense ? 3 : 1,
    ...(isFirstExpense ? { partially_deleted: true as const } : {}),
    entries: isFirstExpense
      ? [
          {
            seq: 100,
            recorded_at: "2026-12-14T09:15:00.000Z",
            actor: DESKTOP_AGENT,
            intent: "correct",
            via: { resolve: PENDING_1, decision: "take_candidate" },
            dropped_fields: true,
            fields: {
              amount: {
                result: "applied",
                before: "19.00",
                after: "18.50",
                sources: {
                  value: [
                    {
                      id: MOCK_SOURCE_BULK_ID,
                      kind: "file_ref",
                      correction: true,
                      level: "user_stated",
                    },
                  ],
                  operation: [],
                },
              },
            },
            premises: [
              {
                target: { table: "ledger.monthly_budgets", entity: padId("e", 1) as EntityId },
                ver: "v12.0",
                state: "changed",
                reason: "update",
                since: 88,
              },
              {
                hidden: true,
                state: "ended",
                since: 80,
              },
            ],
          },
          {
            seq: 98,
            recorded_at: "2026-12-14T08:55:00.000Z",
            actor: USER,
            intent: "insert",
            fields: {
              merchant: {
                result: "applied",
                after: "Fresh Market",
                sources: {
                  value: [
                    { id: MOCK_SOURCE_RECEIPT_ID, kind: "user_message", level: "user_stated" },
                  ],
                  operation: [],
                },
              },
              note: {
                result: "removed",
                removed: true,
                sources: {
                  value: [{ id: MOCK_SOURCE_REMOVED_ID, kind: "tool_result", removed: true }],
                  operation: [],
                },
              },
            },
          },
          {
            seq: 95,
            recorded_at: "2026-12-14T08:50:00.000Z",
            actor: USER,
            intent: "insert",
            fields: {
              spent_on: {
                result: "applied",
                after: "2026-12-28",
                sources: {
                  value: [
                    { id: MOCK_SOURCE_PENDING_DEL_ID, kind: "user_message", level: "user_stated" },
                  ],
                  operation: [],
                },
              },
            },
          },
        ]
      : [
          ...(row.marks?.revoked !== undefined
            ? [
                {
                  seq: row.marks.revoked.seq,
                  recorded_at: "2026-12-14T08:10:00.000Z",
                  actor: USER,
                  intent: "revoke" as const,
                  fields: { "*": { result: "applied" as const, exists: false } },
                },
              ]
            : []),
          {
            seq: 50,
            recorded_at: "2026-12-14T07:30:00.000Z",
            actor: USER,
            intent: "insert",
            fields: {
              merchant: {
                result: "applied",
                sources: {
                  value: [
                    { id: MOCK_SOURCE_RECEIPT_ID, kind: "user_message", level: "user_stated" },
                  ],
                  operation: [],
                },
              },
            },
          },
        ],
    reads: [
      {
        read: "rd_mock_0001",
        seq: 100,
        at: "2026-12-14T09:20:00.000Z",
        actor: DESKTOP_AGENT,
        task: "weekly-budget-check",
      },
    ],
  };
}

export function mockAsOfFor(table: string, row: Row, asOf: number | string): AsOfResult {
  const seq = typeof asOf === "number" ? asOf : 98;
  // Before #98, part of the row was from a source deleted since: the last field that has a value
  // and, on a state table, the end are left out.
  const deleted = seq < 98;
  const gone = deleted
    ? Object.keys(row.values).findLast((field) => row.values[field] !== null)
    : undefined;
  const values =
    table === "ledger.expenses" && seq < 100 ? { ...row.values, amount: "19.00" } : row.values;
  const { valid_to, valid_to_inclusive, ...rest } = row;
  const historicalRow: Row = {
    ...(deleted ? rest : row),
    ver: `h${seq}.0`,
    historical: true,
    values: Object.fromEntries(Object.entries(values).filter(([field]) => field !== gone)),
    ...(deleted ? { marks: { partially_deleted: true as const } } : {}),
  };
  return {
    mode: "as_of",
    as_of: {
      seq,
      ...(typeof asOf === "string"
        ? { recorded_at: asOf }
        : seq > 0
          ? { recorded_at: "2026-12-14T08:55:00.000Z" }
          : {}),
    },
    sv: 4,
    timezone: "Asia/Shanghai",
    total: 1,
    rows: [historicalRow],
    ...(seq < 98 ? { partially_deleted: true as const } : {}),
  };
}

export const MOCK_ACTIVITY_HEAD_SEQ = 100;

export const MOCK_ACTIVITY_ENTRIES: readonly ActivityEntry[] = [
  {
    seq: 100,
    at: "2026-12-14T09:15:00.000Z",
    slot_id: MOCK_LEDGER_SLOT_ID,
    slot: "ledger",
    actor: {
      id: DESKTOP_AGENT.id as ActivityEntry["actor"]["id"],
      kind: "connection",
      name: DESKTOP_AGENT.name,
    },
    kind: "write",
    event_type: "record.corrected",
    tables: [{ table_id: MOCK_TABLE_EXPENSES_ID, name: "expenses" }],
  },
];

const MOCK_DELETION_ROWS_50: TargetRef[] = Array.from({ length: 50 }, (_, idx) => ({
  table: "ledger.expenses",
  row: padId("r", idx + 1) as RowId,
}));

export const MOCK_PENDING_DETAILS: Readonly<Record<string, PendingDetailResult>> = {
  [MOCK_PENDING_1_ID]: {
    id: MOCK_PENDING_1_ID,
    item_ver: "iv_conflict_1",
    sv: 4,
    type: "conflict",
    status: "open",
    slot: "ledger",
    reason: "stale_write",
    opened_at: "2026-12-14T07:45:00.000Z",
    opened_by: DESKTOP_AGENT,
    decisions: ["keep_effective", "take_candidate", "take_previous"],
    target: {
      table: "ledger.expenses",
      row: padId("r", 1) as RowId,
      unit: ["amount", "currency"],
    },
    effective: {
      seq: 99,
      actor: USER,
      exists: true,
      values: { amount: "18.50", currency: "USD" },
    },
    candidates: [
      {
        index: 0,
        seq: 100,
        actor: DESKTOP_AGENT,
        intent: "correct",
        ver: "v97.0",
        values: { amount: "19.25", currency: "USD" },
        cause: "stale_write",
        level: "user_stated",
        literal: "hit",
      },
      {
        index: 1,
        seq: 101,
        actor: SYNC_AGENT,
        intent: "correct",
        ver: "v97.0",
        values: { amount: "18.90", currency: "USD" },
        cause: "stale_write",
        level: "agent_inferred",
        literal: "miss",
      },
    ],
    previous: {
      seq: 97,
      exists: true,
      values: { amount: "19.00", currency: "USD" },
    },
    reverted_by_previous: [{ seq: 99, actor: USER, fields: ["amount"] }],
    candidate_impact: {
      "0": {
        overwritten: [{ field: "amount", value: "18.50", seq: 99, actor: USER }],
      },
    },
  },
  [MOCK_PENDING_2_ID]: {
    id: MOCK_PENDING_2_ID,
    item_ver: "iv_awaiting_2",
    sv: 4,
    type: "awaiting_confirmation",
    status: "open",
    slot: "ledger",
    reason: "other_writer",
    opened_at: "2026-12-14T07:10:00.000Z",
    opened_by: DESKTOP_AGENT,
    // Web sessions cannot submit `user_session_only` decisions (`confirm`); only `reject` is listed.
    decisions: ["reject"],
    user_session_only: ["confirm"],
    confirm_url: "https://service.saveslot.example/oauth/confirm/mock_tok_2222",
    target: {
      table: "ledger.monthly_budgets",
      entity: padId("e", 1) as EntityId,
      unit: ["limit_amount"],
      spans: [{ valid_from: "2026-07-01", valid_to: null }],
    },
    proposal: {
      seq: 98,
      actor: DESKTOP_AGENT,
      intent: "correct",
      revert: { undo: 94, include_later: true },
      valid: { valid_from: "2026-07-01", valid_to: null },
    },
    current: {
      spans: [
        {
          valid_from: "2026-07-01",
          valid_to: null,
          values: { category: "Groceries", limit_amount: "950.00" },
        },
      ],
    },
    impact: {
      overwritten: [
        {
          field: "limit_amount",
          valid: { valid_from: "2026-07-01", valid_to: null },
          value: "950.00",
          seq: 94,
          actor: USER,
        },
      ],
      reverted: [{ seq: 96, actor: USER, fields: ["limit_amount"] }],
      referrers: [{ table: "ledger.expenses", row: padId("r", 1) as RowId, field: "budget_ref" }],
    },
  },
  [MOCK_PENDING_3_ID]: {
    id: MOCK_PENDING_3_ID,
    item_ver: "iv_blocked_3",
    sv: 2,
    type: "conflict",
    status: "open",
    slot: "health",
    reason: "stale_write",
    opened_at: "2026-12-14T06:30:00.000Z",
    opened_by: SYNC_AGENT,
    decisions: [],
    blocked: {
      reason: "pending_deletion",
      deletions: [MOCK_PENDING_4_ID],
      expires_at: "2026-12-28T08:00:00.000Z",
    },
    target: {
      table: "health.body_metrics",
      entity: padId("e", 101) as EntityId,
      unit: ["value"],
    },
    effective: {
      seq: 29,
      actor: SYNC_AGENT,
      exists: true,
      values: { value: { value: "67.4", unit: "kg" } },
    },
    candidates: [
      {
        index: 0,
        seq: 30,
        actor: DESKTOP_AGENT,
        intent: "correct",
        ver: "v27.0",
        values: { value: { value: "67.1", unit: "kg" } },
        cause: "stale_write",
        level: "user_stated",
      },
    ],
    previous: {
      seq: 27,
      exists: true,
      values: { value: { value: "68.0", unit: "kg" } },
    },
    reverted_by_previous: [],
  },
  [MOCK_PENDING_4_ID]: {
    id: MOCK_PENDING_4_ID,
    item_ver: "iv_deletion_4",
    sv: 4,
    type: "deletion",
    status: "open",
    slot: "ledger",
    reason: "request",
    opened_at: "2026-12-21T08:00:00.000Z",
    opened_by: USER,
    decisions: ["cancel"],
    kind: "privacy",
    expires_at: "2026-12-28T08:00:00.000Z",
    totals: { sources: 1, rows: 54, derived: 2 },
    sources: [MOCK_SOURCE_PENDING_DEL_ID],
    rows: MOCK_DELETION_ROWS_50,
    states: [
      {
        place: "store",
        state: "logically_deleted",
        since: "2026-12-21T08:00:00.000Z",
        due: "2026-12-28T08:00:00.000Z",
      },
      {
        place: "backups",
        state: "retained",
        since: "2026-12-21T08:00:00.000Z",
        managed: false,
      },
    ],
  },
  [MOCK_PENDING_5_ID]: {
    id: MOCK_PENDING_5_ID,
    item_ver: "iv_schema_5",
    sv: 4,
    type: "schema_change",
    status: "open",
    slot: "ledger",
    reason: "schema_change",
    opened_at: "2026-12-14T04:20:00.000Z",
    opened_by: DESKTOP_AGENT,
    decisions: ["confirm", "reject"],
    draft: `d_${"5".repeat(16)}`,
    target_sv: 5,
    changes: [
      {
        target: { table: "ledger.expenses", field: "note" },
        from: "memo",
        change: "rename_field",
        class: "metadata",
        compatible_with_old_writes: true,
        destructive: false,
        auto: false,
      },
      {
        target: { table: "ledger.expenses", field: "payment_method" },
        change: "add_optional_field",
        class: "metadata",
        compatible_with_old_writes: true,
        destructive: false,
        auto: true,
      },
      {
        target: { table: "ledger.expenses", field: "legacy_tag" },
        change: "drop_field",
        class: "metadata",
        compatible_with_old_writes: false,
        destructive: true,
        auto: false,
      },
    ],
    impact: {
      rows_affected: 248,
      derived_changed: [{ table: "ledger.monthly_summary", rows: 42 }],
      estimated_seconds: 2,
      trial: {
        rows: 248,
        failed: 0,
        samples: [],
      },
    },
  },
  [MOCK_PENDING_6_ID]: {
    id: MOCK_PENDING_6_ID,
    item_ver: "iv_flagged_6",
    sv: 4,
    type: "flagged",
    status: "open",
    slot: "ledger",
    reason: "duplicate_keys",
    opened_at: "2026-12-14T03:50:00.000Z",
    opened_by: DESKTOP_AGENT,
    decisions: ["keep", "revoke"],
    target: { table: "ledger.expenses", row: padId("r", 2) as RowId },
    related: [{ table: "ledger.expenses", row: padId("r", 1) as RowId }],
    keys: ["spent_on", "merchant", "amount"],
    matched_values: { spent_on: "2026-12-27", merchant: "Corner Roasters", amount: "25.75" },
  },
  [MOCK_PENDING_7_ID]: {
    id: MOCK_PENDING_7_ID,
    item_ver: "iv_overdue_7",
    sv: 4,
    type: "deletion",
    status: "open",
    slot: "ledger",
    reason: "request",
    opened_at: "2026-12-03T08:00:00.000Z",
    opened_by: USER,
    decisions: [],
    kind: "privacy",
    expires_at: "2026-12-10T08:00:00.000Z",
    overdue: true,
    totals: { sources: 1, rows: 2, derived: 1 },
    sources: [MOCK_SOURCE_REMOVED_ID],
    rows: [
      { table: "ledger.expenses", row: padId("r", 20) as RowId },
      { table: "ledger.expenses", row: padId("r", 21) as RowId },
    ],
    states: [
      {
        place: "store",
        state: "logically_deleted",
        since: "2026-12-03T08:00:00.000Z",
        due: "2026-12-10T08:00:00.000Z",
        overdue: true,
      },
    ],
  },
  [MOCK_PENDING_8_ID]: {
    id: MOCK_PENDING_8_ID,
    item_ver: "iv_resolved_8",
    sv: 4,
    type: "awaiting_confirmation",
    status: "resolved",
    slot: "ledger",
    reason: "undo_includes_later",
    opened_at: "2026-12-10T09:00:00.000Z",
    opened_by: DESKTOP_AGENT,
    decisions: [],
    target: { table: "ledger.expenses", row: padId("r", 4) as RowId, unit: ["*"] },
    proposal: {
      seq: 91,
      actor: DESKTOP_AGENT,
      intent: "correct",
      revert: { undo: 88, include_later: true },
    },
    current: {
      values: { merchant: "North Power", amount: "40.25", currency: "USD" },
    },
    impact: {
      reverted: [{ seq: 89, actor: DESKTOP_AGENT, fields: ["amount"] }],
    },
    resolution: {
      decision: "confirm",
      seq: 92,
      at: "2026-12-10T09:15:00.000Z",
      actor: USER,
      note: "Verified statement",
    },
  },
  [MOCK_PENDING_9_ID]: {
    id: MOCK_PENDING_9_ID,
    item_ver: "iv_superseded_9",
    sv: 2,
    type: "conflict",
    status: "superseded",
    slot: "health",
    reason: "stale_write",
    opened_at: "2026-12-09T11:00:00.000Z",
    opened_by: SYNC_AGENT,
    decisions: [],
    target: { table: "health.workouts", row: padId("r", 201) as RowId, unit: ["duration_min"] },
    effective: { seq: 34, actor: USER, exists: true, values: { duration_min: "42" } },
    candidates: [
      {
        index: 0,
        seq: 33,
        actor: SYNC_AGENT,
        intent: "correct",
        ver: "v31.0",
        values: { duration_min: "40" },
        cause: "stale_write",
      },
    ],
    previous: { seq: 31, exists: true, values: { duration_min: "41" } },
    reverted_by_previous: [],
    superseded: {
      reason: "overwritten",
      by: 34,
      at: "2026-12-09T12:00:00.000Z",
    },
  },
  [MOCK_PENDING_10_ID]: {
    id: MOCK_PENDING_10_ID,
    item_ver: "iv_schema_10",
    sv: 2,
    type: "schema_change",
    status: "open",
    slot: "health",
    reason: "schema_change",
    opened_at: "2026-12-14T02:15:00.000Z",
    opened_by: SYNC_AGENT,
    decisions: ["confirm", "reject"],
    draft: `d_${"A".repeat(16)}`,
    target_sv: 3,
    changes: [
      {
        target: { table: "health.workouts", field: "distance_km" },
        change: "change_unit",
        class: "deterministic",
        compatible_with_old_writes: false,
        destructive: false,
        auto: false,
      },
    ],
    impact: {
      rows_affected: 120,
      derived_changed: [],
      estimated_seconds: 5,
      trial: {
        rows: 120,
        failed: 1,
        samples: [],
      },
    },
  },
};

export function buildMockPrivacyDeletionPreview(
  sources: readonly SourceId[],
  opts: {
    readonly confirm: DeleteConfirm;
    readonly mode: "local" | "server";
  },
): DeletionPreviewResult {
  const isBulk = sources.includes(MOCK_SOURCE_BULK_ID);
  const totalRows = isBulk ? 64 : 2;
  const allRows: DeletionPreviewResult["rows"] = isBulk
    ? Array.from({ length: totalRows }, (_, idx) => ({
        target: { table: "ledger.expenses", row: padId("r", idx + 1) as RowId },
        result: idx % 3 === 0 ? "deleted" : idx % 3 === 1 ? "fields_reverted" : "resegmented",
        ...(idx % 3 === 1
          ? {
              reverted_to: {
                amount: [
                  {
                    value: "18.00",
                    from_seq: 90 - (idx % 10),
                    reason: "later_write_removed" as const,
                  },
                ],
              },
            }
          : {}),
      }))
    : [
        {
          target: { table: "ledger.expenses", row: padId("r", 1) as RowId },
          result: "fields_reverted",
          after: {
            values: {
              spent_on: "2026-12-28",
              merchant: "Fresh Market",
              amount: "19.00",
              currency: "USD",
            },
          },
          reverted_to: {
            amount: [{ value: "19.00", from_seq: 97, reason: "later_write_removed" }],
          },
        },
        {
          target: { table: "ledger.expenses", row: padId("r", 2) as RowId },
          result: "kept_fields_cleared",
          cleared: ["note"],
        },
      ];
  return {
    confirm: opts.confirm,
    confirm_expires_at: "2026-12-22T12:00:00.000Z",
    grace_until: "2026-12-29T08:00:00.000Z",
    slot: "ledger",
    kind: "privacy",
    totals: { sources: sources.length, rows: totalRows, derived: isBulk ? 4 : 1 },
    total: totalRows,
    rows: allRows,
    now_effective: isBulk
      ? [
          {
            seq: 95,
            target: { table: "ledger.expenses", row: padId("r", 5) as RowId },
            fields: { amount: "22.00" },
            item: MOCK_PENDING_1_ID,
            item_becomes: "superseded",
          },
        ]
      : [],
    now_effective_total: isBulk ? 1 : 0,
    now_awaiting: isBulk
      ? [
          {
            seq: 96,
            target: { table: "ledger.monthly_budgets", entity: padId("e", 1) as EntityId },
            fields: { limit_amount: "900.00" },
            from_item: MOCK_PENDING_2_ID,
            impact: {},
          },
        ]
      : [],
    now_awaiting_total: isBulk ? 1 : 0,
    ...(isBulk
      ? {
          now_removes_others: [
            {
              seq: 92,
              target: { table: "ledger.expenses", row: padId("r", 3) as RowId },
              item: MOCK_PENDING_2_ID,
              decision: "confirm",
              writers: [SYNC_AGENT],
            },
          ],
          now_removes_others_total: 1,
          now_shorter: [
            {
              from_seq: 93,
              target: { table: "ledger.budgets", entity: padId("e", 3) as EntityId },
              fields: { note: "team lunch", owner: "Alex" },
              before: [{ valid_from: "2026-03-05", valid_to: null }],
              after: [],
              lost: [
                {
                  valid: {
                    valid_from: "2026-03-05",
                    valid_to: "2026-03-10",
                    valid_to_inclusive: "2026-03-09",
                  },
                  reason: "no_required_value",
                },
                { valid: { valid_from: "2026-03-10", valid_to: null }, reason: "end_recomputed" },
              ],
            },
          ],
          now_shorter_total: 1,
          now_overridden: [
            {
              by: 95,
              decision: "take_candidate",
              seq: 94,
              target: { table: "ledger.budgets", entity: padId("e", 3) as EntityId },
              field: "amount",
              valid: { valid_from: "2026-04-01", valid_to: "2026-06-01" },
              before: "2500",
              after: "1000",
            },
          ],
          group_keys_cleared: [{ table: "ledger.monthly_summary", count: 3 }],
        }
      : {}),
    superseded: [],
    superseded_total: 0,
    dangling_refs: [],
    dangling_refs_total: 0,
    not_deleted: [
      { kind: "schema_text" },
      { kind: "retained_metadata" },
      { kind: "connection_names" },
      { kind: "operation_labels" },
    ],
    orphaned_sources: [],
    orphaned_sources_total: 0,
    affected_artifacts: [{ id: "ar_0000000000000001", title: "Monthly Spending" }],
    ...(opts.mode === "local" ? { local_deferred: true as const } : {}),
  };
}
