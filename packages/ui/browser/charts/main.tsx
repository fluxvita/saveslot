// The page ../../src/time-charts.browser.test.ts loads: one chart as wide as the window, of the kind
// and the dates in the address (`?kind=bar&dates=2026-12-01,,2026-12-03`; an empty one is null), with one or two
// values each, and a band of the name in `band`. With `names` (`["Ann","Bo"]`) instead of dates, bars of
// names; `window.__axis()` gives the names as they are written under them, with where each begins and ends.

import { createRoot } from "react-dom/client";
import ChartBlockView from "../../src/blocks/ChartBlocks.tsx";
import { echarts } from "../../src/blocks/echarts-setup.ts";
import "../../src/styles.css";

const asked = new URLSearchParams(location.search);
const names = asked.get("names");
const rows = (
  names !== null ? (JSON.parse(names) as string[]) : (asked.get("dates") ?? "").split(",")
).map((d, i) => ({ d: d === "" ? null : d, v: i + 1, w: 2 }));

interface Drawn {
  readonly style?: { readonly text?: string };
  readonly parent?: { readonly anid?: string; readonly type?: string };
  getBoundingRect(): { x: number; y: number; width: number; height: number };
  readonly transform?: readonly number[] | null;
}
Object.assign(window, {
  __axis: () => {
    const box = document.querySelector<HTMLElement>(".ss-chart-box");
    const chart = box === null ? undefined : echarts.getInstanceByDom(box);
    if (chart === undefined) return undefined;
    const size = (chart.getOption()["xAxis"] as { data?: unknown[] }[])[0]?.data?.length ?? 0;
    const bottom = Number(chart.convertToPixel({ yAxisIndex: 0 }, 0));
    const texts = (chart.getZr().storage.getDisplayList(true) as unknown as Drawn[])
      .filter((x) => typeof x.style?.text === "string" && x.style.text !== "")
      .map((x) => {
        const r = x.getBoundingRect();
        const [a, , , , dx, dy] = x.transform ?? [1, 0, 0, 1, 0, 0];
        const left = r.x * (a ?? 1) + (dx ?? 0);
        const top = r.y + (dy ?? 0);
        return { text: x.style?.text ?? "", left, right: left + r.width, top };
      })
      .filter((x) => x.top > bottom)
      // A name on two lines is two texts, one under the other.
      .reduce<{ text: string; left: number; right: number; middle: number }[]>((names, x) => {
        const middle = (x.left + x.right) / 2;
        const same = names.find((y) => Math.abs(y.middle - middle) < 1);
        if (same === undefined) names.push({ text: x.text, left: x.left, right: x.right, middle });
        else {
          same.text += `\n${x.text}`;
          same.left = Math.min(same.left, x.left);
          same.right = Math.max(same.right, x.right);
        }
        return names;
      }, []);
    return { bars: size, texts, width: box?.clientWidth ?? 0 };
  },
});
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
      locale={asked.get("locale") === "zh-CN" ? "zh-CN" : "en"}
    />,
  );
