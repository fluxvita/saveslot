// The page ../../src/block-details.browser.test.ts loads: an Artifact of made-up data with the blocks the
// address asks for (`?show=year,stats&theme=dark&locale=zh-CN`), as wide as the window.

import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArtifactView } from "../../src/index.ts";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);
type Row = readonly (string | number | null)[];
const DAY = 86_400_000;
const day = (from: string, n: number) =>
  new Date(Date.parse(from) + n * DAY).toISOString().slice(0, 10);

const columns = (...cs: [string, string, string?][]) =>
  cs.map(([name, type, unit]) => ({ name, type, ...(unit !== undefined ? { unit } : {}) }));
const LONG_NOTE =
  "Train tickets for four, there and back, with the seats by the window that were asked for";
const QUERIES: Record<string, { columns: object[]; rows: readonly Row[] }> = {
  year: {
    columns: columns(["d", "date"], ["n", "integer"]),
    rows: Array.from({ length: 365 }, (_, i) => [day("2025-12-28", i), (i * 7) % 11]),
  },
  one: {
    columns: columns(
      ["a", "decimal"],
      ["b", "decimal"],
      ["c", "integer"],
      ["e", "integer"],
      ["goal", "integer"],
    ),
    rows: [["72.4", "1280.5", 12, 4, 15]],
  },
  spent: {
    columns: columns(
      ["d", "date"],
      ["what", "text"],
      ["amount", "quantity", "CNY"],
      ["kind", "enum"],
      ["place", "text"],
    ),
    rows: [
      ["2026-12-29", "Market", "186.50", "groceries", "The market by the river"],
      ["2026-12-28", LONG_NOTE, "1200.00", "travel", null],
      ["2026-12-27", "Fruit and flowers for the table", "74.00", "groceries", "Corner shop"],
    ],
  },
  owed: {
    columns: columns(
      ["a", "quantity", "CNY"],
      ["b", "quantity", "CNY"],
      ["c", "quantity", "CNY"],
      ["n", "integer"],
    ),
    rows: [["12.50", "13.50", "14.50", 7]],
  },
  wide: {
    columns: columns(
      ["a", "quantity", "CNY"],
      ["b", "quantity", "CNY"],
      ["c", "quantity", "CNY"],
      ["what", "text"],
    ),
    rows: [["123456789012.50", "223456789012.50", "323456789012.50", "Three long numbers"]],
  },
  days: {
    columns: columns(["d", "date"], ["n", "integer"]),
    rows: Array.from({ length: 14 }, (_, i) => [day("2026-12-01", i), 40 + ((i * 13) % 37)]),
  },
  point: {
    columns: columns(["d", "date"], ["v", "decimal", "kg"], ["w", "decimal", "kg"]),
    rows: [
      ["2026-12-20", "71.8", null],
      ["2026-12-21", null, "70.2"],
      [null, "71.1", "70.0"],
    ],
  },
};
const LONG =
  "Weight has come down slowly since the start of the month, and most of the change falls in the two weeks with four or more runs. The weeks with fewer runs are level. Sleep was shorter on the days after late meals, which are also the days without a run. Nothing here says which of the two comes first. The plan for the next weeks keeps the same number of runs and moves dinner earlier, so that a change in one of them can be told from a change in the other. The next look at this is after two more weeks of records. Until then the numbers above are worth reading as they are, without a rule drawn from them, since two weeks are few and both had a holiday in them. The week after them is a full one, and the first to compare with.";

const chart = (id: string, query: string, more: object) => ({
  id,
  type: "chart",
  title: id,
  width: "half",
  query,
  kind: "line",
  x: "d",
  y: [{ column: "v", label: "Weight" }],
  ...more,
});
const item = (label: string, column: string, more: object = {}) => ({ label, column, ...more });
const MIXED = [
  item("Weight", "a"),
  item("Spent this month on groceries and household supplies", "b", { target_column: "goal" }),
  item("Runs", "c", { context_column: "goal" }),
  item("Rest days", "e"),
];
const BLOCKS: Record<string, object[]> = {
  year: [
    {
      id: "year",
      type: "calendar",
      title: "A year",
      width: "full",
      query: "year",
      date_column: "d",
      value_column: "n",
    },
  ],
  table: [
    {
      id: "table",
      type: "table",
      title: "Spent",
      width: "full",
      query: "spent",
      columns: [
        { label: "Date", column: "d" },
        { label: "What for", column: "what" },
        { label: "Amount paid in yuan", column: "amount" },
        { label: "Kind", column: "kind" },
        { label: "Place", column: "place" },
      ],
    },
  ],
  table_labels: [
    {
      id: "table_labels",
      type: "table",
      title: "Long labels over short numbers",
      width: "full",
      query: "owed",
      columns: [
        { label: "Amount paid in yuan", column: "a" },
        { label: "Amount given back", column: "b" },
        { label: "Amount still owed", column: "c" },
        { label: "Days", column: "n" },
      ],
    },
  ],
  table_wide: [
    {
      id: "table_wide",
      type: "table",
      title: "Long numbers",
      width: "full",
      query: "wide",
      columns: ["a", "b", "c", "what"].map((column) => ({ label: column, column })),
    },
  ],
  insight: ["third", "two_thirds", "full"].flatMap((width) => [
    {
      id: `insight_${width}`,
      type: "insight",
      title: `Reading, ${width}`,
      width,
      based_on: ["days"],
      body: LONG,
    },
    ...(width === "third"
      ? [
          chart("beside", "days", {
            width: "two_thirds",
            kind: "bar",
            y: [{ column: "n", label: "Minutes" }],
          }),
        ]
      : []),
  ]),
  stats: [
    {
      id: "stats_third",
      type: "stats",
      title: "Stats, third",
      width: "third",
      query: "one",
      items: MIXED,
    },
    {
      id: "stats_full",
      type: "stats",
      title: "Stats, full",
      width: "full",
      query: "one",
      items: MIXED,
    },
  ],
  few: [
    chart("few_one", "point", {}),
    chart("few_two", "point", {
      kind: "area",
      y: [
        { column: "v", label: "Weight" },
        { column: "w", label: "Target" },
      ],
      band: { from_value: "68", to_value: "71", label: "Healthy range" },
    }),
  ],
  area: [
    chart("area", "days", {
      kind: "area",
      y: [{ column: "n", label: "Minutes" }],
      band: { from_value: "50", to_value: "65", label: "Goal" },
    }),
    chart("area_two", "days", {
      kind: "area",
      y: [{ column: "n", label: "Minutes" }],
    }),
  ],
};
const show = (asked.get("show") ?? Object.keys(BLOCKS).join(",")).split(",");
const spec = {
  spec_version: 1,
  title: "Blocks",
  queries: Object.fromEntries(Object.keys(QUERIES).map((q) => [q, { sql: "SELECT 1" }])),
  blocks: show.flatMap((name) => BLOCKS[name] ?? []),
};
const evaluation = {
  artifact: "ar_0000000000000001",
  rev: 1,
  at: "2026-12-27T06:00:00Z",
  params: {},
  sv: 1,
  timezone: "UTC",
  etag: '"1"',
  queries: Object.fromEntries(
    Object.entries(QUERIES).map(([name, q]) => [name, { status: "ok", ...q, truncated: false }]),
  ),
};
const theme = asked.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset["theme"] = theme;
document.body.style.margin = "0";
document.body.style.background = theme === "dark" ? "#060708" : "#fafaf8";
const root = document.getElementById("root");
/** The blocks; `#turned` in the address gives the last row of every query first. */
function Blocks() {
  const [turned, setTurned] = useState(false);
  useEffect(() => {
    const read = () => setTurned(location.hash === "#turned");
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const given = useMemo(
    () =>
      turned
        ? {
            ...evaluation,
            etag: '"2"',
            queries: Object.fromEntries(
              Object.entries(evaluation.queries).map(([name, q]) => [
                name,
                { ...q, rows: [...q.rows.slice(-1), ...q.rows.slice(0, -1)] },
              ]),
            ),
          }
        : evaluation,
    [turned],
  );
  return (
    <main style={{ padding: 16 }}>
      <ArtifactView
        spec={spec}
        evaluation={given as never}
        locale={asked.get("locale") === "zh-CN" ? "zh-CN" : "en"}
        theme={theme}
        onParamsChange={() => {}}
        onRefresh={() => {}}
      />
    </main>
  );
}
if (root !== null) createRoot(root).render(<Blocks />);
