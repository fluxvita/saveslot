// Page templates (experiment): a page an agent makes by naming a template and the table and
// fields it reads, instead of writing the whole spec. The template is expanded into a Page Spec
// here, and that spec is checked and dry-run like any other. An agent can change it afterwards.

import type { Block, Json, PageSpec } from "./spec.ts";

export const TEMPLATE_IDS = ["trend", "month", "records", "calendar", "breakdown"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export interface Bindings {
  /** The table, by name (`slot.table` is also taken). */
  readonly table: string;
  /** A date field of the table. */
  readonly date?: string;
  /** A number field; absent: rows are counted. */
  readonly value?: string;
  /** How `value` is summed up per day or group. */
  readonly agg?: "sum" | "avg" | "max" | "count";
  /** A text field to group by. */
  readonly category?: string;
  /** Fields shown in the record table, at most 6. */
  readonly columns?: readonly string[];
  /** A text field that names one record (timeline heading). */
  readonly label?: string;
  /** How many days back (trend, calendar, breakdown). */
  readonly days?: number;
  readonly title?: string;
  /** The language of the page's words, or a tag of it ("zh-CN"); absent: by the title, else English. */
  readonly lang?: "zh" | "en";
}

export interface TemplateInfo {
  readonly id: TemplateId;
  readonly title: string;
  readonly for: string;
  readonly needs: readonly (keyof Bindings)[];
  readonly optional: readonly (keyof Bindings)[];
  readonly example: Bindings;
}

export const TEMPLATES: readonly TemplateInfo[] = [
  {
    id: "trend",
    title: "Trend",
    for: "How a number moves day by day over the last N days (weight, spending, minutes, kcal), with totals and the latest records.",
    needs: ["table", "date"],
    optional: ["value", "agg", "days", "columns", "title", "lang"],
    example: { table: "workouts", date: "date", value: "minutes", agg: "sum", days: 30 },
  },
  {
    id: "month",
    title: "This month",
    for: "A summary of the current calendar month: the total, each day, and (with category) where it went. Good for budgets and spending.",
    needs: ["table", "date"],
    optional: ["value", "category", "columns", "title", "lang"],
    example: { table: "expenses", date: "date", value: "amount", category: "category" },
  },
  {
    id: "records",
    title: "Records",
    for: "The latest records of a table as a list, newest first, with a count.",
    needs: ["table", "columns"],
    optional: ["date", "title", "lang"],
    example: {
      table: "books",
      columns: ["title", "author", "status", "finished_on"],
      date: "finished_on",
    },
  },
  {
    id: "calendar",
    title: "Calendar",
    for: "Which days have a record over the last N days (habits, check-ins, workouts), and the latest ones on a timeline.",
    needs: ["table", "date"],
    optional: ["value", "agg", "label", "days", "title", "lang"],
    example: { table: "workouts", date: "date", label: "kind", days: 90 },
  },
  {
    id: "breakdown",
    title: "Breakdown",
    for: "How a total splits by a category (spending by category, time by project), optionally over the last N days.",
    needs: ["table", "category"],
    optional: ["value", "agg", "date", "days", "title", "lang"],
    example: { table: "expenses", category: "category", value: "amount", date: "date", days: 30 },
  },
];

export class TemplateError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(message);
    this.path = path;
  }
}

const IDENT = /^[\p{L}_][\p{L}\p{N}_]{0,62}$/u;

function ident(name: unknown, path: string): string {
  if (typeof name !== "string" || !IDENT.test(name))
    throw new TemplateError(path, "must be a field or table name as the catalog gives it");
  return `"${name}"`;
}

function tableRef(table: unknown, slot: string): string {
  if (typeof table !== "string") throw new TemplateError("bind.table", "names a table of the slot");
  const parts = table.split(".");
  if (parts.length === 2)
    return `${ident(parts[0], "bind.table")}.${ident(parts[1], "bind.table")}`;
  return `${ident(slot, "bind.table")}.${ident(table, "bind.table")}`;
}

const WORDS = {
  en: {
    total: "Total",
    count: "Records",
    days: "Days with a record",
    perDay: "Per day",
    latest: "Latest records",
    month: "This month",
    monthSentence: "{n} records so far this month.",
    byCategory: "By category",
    byDay: "Each day",
    calendar: "Days with a record",
    timeline: "Latest",
    average: "Average",
    last: "Latest",
    entries: "Records",
    recordsNote: "Newest first",
  },
  zh: {
    total: "合计",
    count: "记录数",
    days: "有记录的天数",
    perDay: "每天",
    latest: "最近的记录",
    month: "本月",
    monthSentence: "本月到目前记了 {n} 条。",
    byCategory: "按类别",
    byDay: "每天",
    calendar: "有记录的日子",
    timeline: "最近",
    average: "平均",
    last: "最新",
    entries: "全部记录",
    recordsNote: "最新的在前",
  },
};

/** Expands a template with its bindings into a Page Spec, for `slot` (the slot's name). */
export function expandTemplate(id: unknown, bind: unknown, slot: string): PageSpec {
  if (!TEMPLATE_IDS.includes(id as TemplateId))
    throw new TemplateError("template", `must be one of ${TEMPLATE_IDS.join(", ")}`);
  if (bind === null || typeof bind !== "object" || Array.isArray(bind))
    throw new TemplateError("bind", "the table and fields the template reads, as an object");
  const b = bind as Bindings;
  const info = TEMPLATES.find((t) => t.id === id) as TemplateInfo;
  for (const k of Object.keys(b)) {
    if (!info.needs.includes(k as keyof Bindings) && !info.optional.includes(k as keyof Bindings))
      throw new TemplateError(
        `bind.${k}`,
        `not used by ${id}; it takes ${[...info.needs, ...info.optional].join(", ")}`,
      );
  }
  for (const k of info.needs)
    if (b[k] === undefined) throw new TemplateError(`bind.${k}`, "is required");
  // A language tag ("zh-CN", "en-US") counts as its language.
  const asked = typeof b.lang === "string" ? b.lang.toLowerCase().split(/[-_]/)[0] : undefined;
  if (b.lang !== undefined && asked !== "zh" && asked !== "en")
    throw new TemplateError("bind.lang", "zh or en");
  const lang: "zh" | "en" =
    asked === "zh" || asked === "en"
      ? asked
      : typeof b.title === "string" && /\p{Script=Han}/u.test(b.title)
        ? "zh"
        : "en";
  const w = WORDS[lang];
  const t = tableRef(b.table, slot);
  const d = b.date !== undefined ? ident(b.date, "bind.date") : undefined;
  const v = b.value !== undefined ? ident(b.value, "bind.value") : undefined;
  const c = b.category !== undefined ? ident(b.category, "bind.category") : undefined;
  const days = b.days ?? (id === "calendar" ? 90 : 30);
  if (!Number.isInteger(days) || days < 1 || days > 366)
    throw new TemplateError("bind.days", "a whole number of days from 1 to 366");
  const aggName = b.agg ?? (v === undefined ? "count" : "sum");
  if (!["sum", "avg", "max", "count"].includes(aggName))
    throw new TemplateError("bind.agg", "one of sum, avg, max, count");
  const agg =
    aggName === "count" || v === undefined
      ? "count(*)"
      : aggName === "avg"
        ? `round(avg(${v}), 2)`
        : `${aggName}(${v})`;
  const cols = (b.columns ?? []).slice(0, 6);
  if (b.columns !== undefined && (!Array.isArray(b.columns) || b.columns.length === 0))
    throw new TemplateError("bind.columns", "a list of 1 to 6 field names");
  const colList = cols.map((x, i) => ident(x, `bind.columns.${i}`));
  const recent = (n: number) =>
    colList.length > 0
      ? `SELECT ${colList.join(", ")} FROM ${t}${d !== undefined ? ` ORDER BY ${d} DESC` : ""} LIMIT ${n}`
      : undefined;
  const window = d !== undefined ? ` WHERE ${d} >= saveslot_today() - ${days - 1}` : "";
  const tableBlock = (query: string, title: string): Block => ({
    id: "records",
    type: "table",
    title,
    query,
    columns: cols.map((x) => ({ col: x, format: x === b.date ? "date" : "text" })) as Json,
  });
  const title = b.title ?? `${info.title}`;
  const fmt = v === undefined || aggName === "count" ? "int" : "decimal";

  switch (id as TemplateId) {
    case "trend": {
      const queries: Record<string, { sql: string }> = {
        kpi: {
          sql: `SELECT ${agg} AS total, count(*) AS n, count(DISTINCT ${d}) AS days FROM ${t}${window}`,
        },
        daily: {
          sql: `SELECT ${d} AS day, ${agg} AS value FROM ${t}${window} GROUP BY 1 ORDER BY 1`,
        },
      };
      const blocks: Block[] = [
        {
          id: "kpi",
          type: "stats",
          query: "kpi",
          items: [
            { value: "total", label: aggName === "avg" ? w.average : w.total, format: fmt },
            { value: "n", label: w.count, format: "int" },
            { value: "days", label: w.days, format: "int" },
          ],
        },
        {
          id: "trend",
          type: "chart",
          title: w.perDay,
          query: "daily",
          kind: aggName === "count" ? "bar" : "line",
          x: "day",
          y: "value",
          format: fmt,
          highlight: "last",
        },
      ];
      const r = recent(10);
      if (r !== undefined) {
        queries["recent"] = { sql: r };
        blocks.push(tableBlock("recent", w.latest));
      }
      return { spec_version: 1, title, queries, blocks };
    }
    case "month": {
      const inMonth = ` WHERE ${d} >= date_trunc('month', saveslot_today()::timestamp)::date`;
      const queries: Record<string, { sql: string }> = {
        month: { sql: `SELECT ${agg} AS total, count(*) AS n FROM ${t}${inMonth}` },
        daily: {
          sql: `SELECT ${d} AS day, ${agg} AS value FROM ${t}${inMonth} GROUP BY 1 ORDER BY 1`,
        },
      };
      const blocks: Block[] = [
        {
          id: "hero",
          type: "hero",
          title: w.month,
          query: "month",
          value: "total",
          format: fmt,
          sentence: w.monthSentence,
        },
        {
          id: "daily",
          type: "chart",
          title: w.byDay,
          query: "daily",
          kind: "bar",
          x: "day",
          y: "value",
          format: fmt,
          highlight: "max",
          ...(c !== undefined ? { width: "two_thirds" } : {}),
        },
      ];
      if (c !== undefined) {
        queries["by_category"] = {
          sql: `SELECT ${c} AS category, ${agg} AS value FROM ${t}${inMonth} GROUP BY 1 ORDER BY 2 DESC`,
        };
        blocks.push({
          id: "by_category",
          type: "chart",
          width: "third",
          title: w.byCategory,
          query: "by_category",
          kind: "donut",
          x: "category",
          y: "value",
          format: fmt,
        });
      }
      const r = recent(50);
      if (r !== undefined) {
        queries["recent"] = { sql: r.replace(` FROM ${t}`, ` FROM ${t}${inMonth}`) };
        blocks.push(tableBlock("recent", w.latest));
      }
      return { spec_version: 1, title, queries, blocks };
    }
    case "records": {
      const queries = {
        n: { sql: `SELECT count(*) AS n FROM ${t}` },
        rows: { sql: recent(200) as string },
      };
      const blocks: Block[] = [
        {
          id: "n",
          type: "stats",
          query: "n",
          items: [{ value: "n", label: w.entries, format: "int" }],
        },
        { ...tableBlock("rows", w.latest), caption: w.recordsNote, limit: 200 },
      ];
      return { spec_version: 1, title, queries, blocks };
    }
    case "calendar": {
      const queries: Record<string, { sql: string }> = {
        kpi: { sql: `SELECT count(DISTINCT ${d}) AS days, count(*) AS n FROM ${t}${window}` },
        daily: {
          sql: `SELECT ${d} AS day, ${agg} AS value FROM ${t}${window} GROUP BY 1 ORDER BY 1`,
        },
      };
      const blocks: Block[] = [
        {
          id: "kpi",
          type: "stats",
          query: "kpi",
          items: [
            { value: "days", label: w.days, format: "int" },
            { value: "n", label: w.count, format: "int" },
          ],
        },
        {
          id: "calendar",
          type: "calendar",
          title: w.calendar,
          query: "daily",
          date: "day",
          value: "value",
          format: fmt,
        },
      ];
      if (b.label !== undefined) {
        const l = ident(b.label, "bind.label");
        queries["latest"] = {
          sql: `SELECT ${d} AS day, ${l} AS heading FROM ${t} ORDER BY ${d} DESC LIMIT 12`,
        };
        blocks.push({
          id: "latest",
          type: "timeline",
          title: w.timeline,
          query: "latest",
          date: "day",
          heading: "heading",
        });
      }
      return { spec_version: 1, title, queries, blocks };
    }
    case "breakdown": {
      const where = d !== undefined && b.days !== undefined ? window : "";
      const queries = {
        groups: {
          sql: `SELECT ${c} AS category, ${agg} AS value, count(*) AS n FROM ${t}${where} GROUP BY 1 ORDER BY 2 DESC`,
        },
      };
      const blocks: Block[] = [
        {
          id: "donut",
          type: "chart",
          width: "half",
          title: w.byCategory,
          query: "groups",
          kind: "donut",
          x: "category",
          y: "value",
          format: fmt,
        },
        {
          id: "table",
          type: "table",
          width: "half",
          query: "groups",
          columns: [
            { col: "category" },
            { col: "value", format: fmt },
            { col: "n", label: w.count, format: "int" },
          ],
        },
      ];
      return { spec_version: 1, title, queries, blocks };
    }
  }
}
