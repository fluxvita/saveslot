// The page ../../src/time-charts.browser.test.ts loads: one chart as wide as the window, of the kind
// and the dates in the address (`?kind=bar&dates=2026-12-01,,2026-12-03`; an empty one is null).

import { createRoot } from "react-dom/client";
import ChartBlockView from "../../src/blocks/ChartBlocks.tsx";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);
const rows = (asked.get("dates") ?? "")
  .split(",")
  .map((d, i) => ({ d: d === "" ? null : d, v: i + 1 }));
const root = document.getElementById("root");
if (root !== null)
  createRoot(root).render(
    <ChartBlockView
      block={
        { type: "chart", id: "c", query: "q", kind: asked.get("kind"), x: "d", y: ["v"] } as never
      }
      rows={rows}
      colMap={
        new Map([
          ["d", { name: "d", type: asked.get("type") ?? "date", timeZone: "UTC" }],
          ["v", { name: "v", type: "decimal" }],
        ]) as never
      }
      truncated={false}
      mode="light"
      locale="en"
    />,
  );
