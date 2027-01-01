// The page ../../src/arrival.browser.test.ts loads: an Artifact of made-up data that takes in new data when
// the test, or a button, says so (`?theme=dark&locale=zh-CN`).

import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ArtifactView } from "../../src/index.ts";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);
const zh = asked.get("locale") === "zh-CN";
const t = (en: string, cn: string) => (zh ? cn : en);

interface Data {
  readonly spent: string;
  readonly runs: number;
  readonly saved: number;
  readonly read: number;
  /** A parameter's value: another one is another view. */
  readonly month?: string;
  /** Another Artifact, given to the same view. */
  readonly artifact?: string;
}
const FIRST: Data = { spent: "1234.50", runs: 12, saved: 3200, read: 7 };

const columns = (...cs: [string, string, string?][]) =>
  cs.map(([name, type, unit]) => ({ name, type, ...(unit !== undefined ? { unit } : {}) }));
const spec = {
  spec_version: 1,
  title: "Arrivals",
  queries: { month: { sql: "SELECT 1" }, goals: { sql: "SELECT 1" } },
  blocks: [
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
  ],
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
  },
});

const theme = asked.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset["theme"] = theme;
document.body.style.margin = "0";
document.body.style.fontFamily = "var(--ssui-sans)";
document.body.style.background = theme === "dark" ? "#060708" : "#fafaf8";

const w = window as unknown as { __arrive: (d: Partial<Data>) => void };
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
