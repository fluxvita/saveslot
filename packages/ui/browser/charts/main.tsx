// The page ../../src/time-charts.browser.test.ts loads: one chart as wide as the window, of the kind
// and the dates in the address (`?kind=bar&dates=2026-12-01,,2026-12-03`; an empty one is null), with one or two
// values each, and a band of the name in `band`.

import { createRoot } from "react-dom/client";
import ChartBlockView from "../../src/blocks/ChartBlocks.tsx";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);
const rows = (asked.get("dates") ?? "")
  .split(",")
  .map((d, i) => ({ d: d === "" ? null : d, v: i + 1, w: 2 }));
const root = document.getElementById("root");
if (root !== null)
  createRoot(root).render(
    <ChartBlockView
      block={
        {
          type: "chart",
          id: "c",
          query: "q",
          kind: asked.get("kind"),
          x: "d",
          y: asked.has("two") ? ["v", "w"] : ["v"],
          ...(asked.has("band")
            ? { band: { from_value: 1, to_value: 2, label: asked.get("band") } }
            : {}),
        } as never
      }
      rows={rows}
      colMap={
        new Map([
          ["d", { name: "d", type: asked.get("type") ?? "date", timeZone: "UTC" }],
          ["v", { name: "v", type: "decimal" }],
          ["w", { name: "w", type: "decimal" }],
        ]) as never
      }
      truncated={false}
      mode="light"
      locale="en"
    />,
  );
