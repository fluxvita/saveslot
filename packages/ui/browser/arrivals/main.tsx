// The page ../../src/arrival.browser.test.ts loads: an Artifact of made-up data that takes in new data when
// the test, or a button, says so (`?theme=dark&locale=zh-CN`).

import { useState } from "react";
import { createRoot } from "react-dom/client";
import { echarts } from "../../src/blocks/echarts-setup.ts";
import { ArtifactView } from "../../src/index.ts";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);
const zh = asked.get("locale") === "zh-CN";
const t = (en: string, cn: string) => (zh ? cn : en);

/** Day, what for, place, amount. */
type Row = readonly [string, string, string, string];
const ROWS: readonly Row[] = [
  ["2026-12-27", t("Market", "菜市场"), t("By the river", "河边"), "86.50"],
  ["2026-12-26", t("Fruit", "水果"), t("Corner shop", "街角小店"), "74.00"],
  ["2026-12-25", t("Dinner", "晚饭"), t("Old town", "老城"), "320.00"],
  ["2026-12-24", t("Train", "火车票"), t("Station", "车站"), "553.00"],
];
const DAYS = [40, 60, 30, 80, 55, 90].map((v, i) => [`2026-12-${i + 21}`, v] as const);
const SPANS: readonly Row[] = [
  [t("Kitchen", "厨房"), t("Plan", "计划"), "2026-11-01", "2026-11-20"],
  [t("Kitchen", "厨房"), t("Build", "施工"), "2026-11-21", "2026-12-20"],
  [t("Garden", "花园"), t("Plan", "计划"), "2026-12-01", "2026-12-15"],
];
interface Data {
  readonly spent: string;
  readonly runs: number;
  readonly saved: number;
  readonly read: number;
  readonly rows: readonly Row[];
  /** The day, `v`, and `w`, which is 50 where it is not given. */
  readonly days: readonly (readonly [string, number | null, (number | null)?])[];
  readonly spans: readonly Row[];
  /** A parameter's value: another one is another view. */
  readonly month?: string;
  /** Another Artifact, given to the same view. */
  readonly artifact?: string;
}
const FIRST: Data = {
  spent: "1234.50",
  runs: 12,
  saved: 3200,
  read: 7,
  rows: ROWS,
  days: DAYS,
  spans: SPANS,
};

const columns = (...cs: [string, string, string?][]) =>
  cs.map(([name, type, unit]) => ({ name, type, ...(unit !== undefined ? { unit } : {}) }));
const BLOCKS = [
  {
    id: "hero",
    type: "hero",
    title: asked.get("title") ?? t("This month", "这个月"),
    query: "month",
    value: { label: t("Spent", "花了"), column: "spent" },
  },
  {
    id: "stats",
    type: "stats",
    width: "half",
    query: "month",
    items: [
      { label: t("Spent", "花了"), column: "spent" },
      { label: t("Runs", "跑步"), column: "runs" },
    ],
  },
  {
    id: "goals",
    type: "goals",
    title: t("Goals", "目标"),
    width: "half",
    query: "goals",
    label_column: "name",
    current_column: "now",
    target_column: "goal",
  },
  {
    id: "text",
    type: "insight",
    title: t("Reading", "解读"),
    based_on: ["month"],
    body: t("{{month.runs}} runs so far this month.", "这个月到现在跑了 {{month.runs}} 次。"),
  },
  {
    id: "table",
    type: "table",
    title: t("Latest", "最近的记录"),
    query: "spent",
    columns: [
      { label: t("Date", "日期"), column: "d" },
      { label: t("What for", "用途"), column: "what" },
      { label: t("Place", "地点"), column: "place" },
      { label: t("Amount", "金额"), column: "amount" },
    ],
  },
  {
    id: "list",
    type: "list",
    title: t("List", "列表"),
    width: "half",
    query: "spent",
    column: "what",
    secondary_column: "amount",
  },
  {
    id: "cards",
    type: "cards",
    width: "half",
    query: "spent",
    title_column: "what",
    fields: [{ label: t("Amount", "金额"), column: "amount" }],
  },
  {
    id: "timeline",
    type: "timeline",
    title: t("Days", "按天"),
    width: "half",
    query: "spent",
    time_column: "d",
    title_column: "what",
  },
  {
    id: "board",
    type: "board",
    title: t("Places", "按地点"),
    width: "half",
    query: "spent",
    group_column: "place",
    title_column: "what",
    value_column: "amount",
  },
  ...(["line", "area", "bar", "stacked_bar", "scatter", "donut", "hbar"] as const).map((kind) => ({
    id: kind,
    type: "chart",
    title: kind,
    width: "half",
    query: "days",
    kind,
    x: "d",
    y: [{ column: "v", label: t("Minutes", "分钟") }],
  })),
  {
    id: "two",
    type: "chart",
    title: "two",
    width: "half",
    query: "days",
    kind: "line",
    x: "d",
    y: ["v", "w"],
  },
  {
    id: "funnel",
    type: "funnel",
    title: "funnel",
    width: "half",
    query: "days",
    stage_column: "d",
    value_column: "v",
  },
  {
    id: "calendar",
    type: "calendar",
    title: "calendar",
    width: "half",
    query: "days",
    date_column: "d",
    value_column: "v",
  },
  {
    id: "spans",
    type: "spans",
    title: "spans",
    query: "spans",
    label_column: "who",
    stage_column: "stage",
    start_column: "from",
    end_column: "to",
  },
];
/** `?show=table,list`: only these blocks. */
const shown = (asked.get("show") ?? "hero,stats,goals,text").split(",");
const spec = {
  spec_version: 1,
  title: "Arrivals",
  queries: {
    month: { sql: "SELECT 1" },
    goals: { sql: "SELECT 1" },
    spent: { sql: "SELECT 1" },
    days: { sql: "SELECT 1" },
    spans: { sql: "SELECT 1" },
  },
  blocks: BLOCKS.filter((b) => shown.includes(b.id)),
};
let etag = 0;
const evaluate = (d: Data) => ({
  artifact: d.artifact ?? "ar_0000000000000001",
  rev: 1,
  at: "2026-12-27T06:00:00Z",
  params: { month: d.month ?? "2026-12" },
  sv: 1,
  timezone: "UTC",
  etag: `"${++etag}"`,
  queries: {
    month: {
      status: "ok",
      columns: columns(["spent", "quantity", "CNY"], ["runs", "integer"]),
      rows: [[d.spent, d.runs]],
      truncated: false,
    },
    goals: {
      status: "ok",
      columns: columns(["name", "text"], ["now", "integer"], ["goal", "integer"]),
      rows: [
        [t("Saved", "存款"), d.saved, 5000],
        [t("Books read", "读完的书"), d.read, 12],
      ],
      truncated: false,
    },
    spans: {
      status: "ok",
      columns: columns(["who", "text"], ["stage", "text"], ["from", "date"], ["to", "date"]),
      rows: d.spans,
      truncated: false,
    },
    days: {
      status: "ok",
      columns: columns(["d", "date"], ["v", "integer"], ["w", "integer"]),
      rows: d.days.map(([day, v, w = 50]) => [day, v, w]),
      truncated: false,
    },
    spent: {
      status: "ok",
      columns: columns(
        ["d", "date"],
        ["what", "text"],
        ["place", "text"],
        ["amount", "quantity", "CNY"],
      ),
      rows: d.rows,
      truncated: false,
    },
  },
});

const theme = asked.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset["theme"] = theme;
document.body.style.margin = "0";
document.body.style.fontFamily = "var(--ssui-sans)";
document.body.style.background = theme === "dark" ? "#060708" : "#fafaf8";

const w = window as unknown as { __arrive: (d: Partial<Data>) => void; __echarts: unknown };
w.__echarts = echarts;
let data = FIRST;
function Page() {
  const [evaluation, setEvaluation] = useState(() => evaluate(data));
  w.__arrive = (d) => {
    data = { ...data, ...d };
    setEvaluation(evaluate(data));
  };
  return (
    <main style={{ padding: 16 }}>
      <ArtifactView
        spec={spec}
        evaluation={evaluation as never}
        locale={zh ? "zh-CN" : "en"}
        theme={theme}
        onParamsChange={() => {}}
        onRefresh={() =>
          w.__arrive({
            spent: String(Number(data.spent) + 128),
            runs: data.runs + 1,
            saved: data.saved + 400,
          })
        }
      />
    </main>
  );
}
const root = document.getElementById("root");
if (root !== null) createRoot(root).render(<Page />);
