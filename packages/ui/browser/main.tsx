// The page the browser tests load: the Artifact components rendered from the hostile cases, in
// both themes and both locales, with the layout editor. When everything has rendered (charts
// included), it sets `window.__rendered`.

import { createRoot } from "react-dom/client";
import { echarts } from "../src/blocks/echarts-setup.ts";
import { ArtifactView, LayoutEditor, UI_VERSION } from "../src/index.ts";
import "../src/styles.css";

// Made in Node by the test (./cases.ts), so the page bundles nothing but the components; with the
// number of charts ECharts is to draw.
declare const __CASES__: string;
declare const __CHARTS__: number;
const { spec, evaluation } = JSON.parse(__CASES__) as {
  spec: Record<string, unknown>;
  evaluation: unknown;
};
const noop = () => {};

function Page() {
  return (
    <main>
      <ArtifactView
        spec={spec}
        evaluation={evaluation as never}
        locale="en"
        theme="light"
        onParamsChange={noop}
        onRefresh={noop}
        onOpenPendingItem={(id) => w.__openedItems.push(id)}
      />
      <ArtifactView
        spec={spec}
        evaluation={evaluation as never}
        locale="zh-CN"
        theme="dark"
        onParamsChange={noop}
        onRefresh={noop}
      />
      {/* A locale the components do not have: English's texts, no error. */}
      <ArtifactView
        spec={spec}
        evaluation={evaluation as never}
        locale={"fr" as never}
        theme="light"
        onParamsChange={noop}
        onRefresh={noop}
      />
      <LayoutEditor
        spec={spec}
        baseRev="rv_1"
        serviceVersion={UI_VERSION}
        locale="en"
        saving={false}
        error={String(spec["title"])}
        outdated={true}
        onSave={noop}
        onCancel={noop}
        onReload={noop}
      />
    </main>
  );
}

const w = window as unknown as {
  __rendered: boolean;
  __timedOut?: number;
  __crashed?: string;
  __showTips: () => number[];
  /** The pending items the first view asked its host to open; the other views take no such event. */
  __openedItems: string[];
};
w.__openedItems = [];
// A render that throws: told at once, for the test to fail on with the reason.
window.addEventListener("error", (e) => {
  w.__crashed = String(e.message);
});
/**
 * Shows each chart's tooltip on each of its points, its formatter wrapped to count its runs: how
 * many times each chart's formatter ran (a chart whose tooltip never showed counts 0).
 */
w.__showTips = () => {
  const runs: number[] = [];
  for (const host of document.querySelectorAll(".ss-chart-box, .ss-donut-canvas-inner")) {
    const chart = echarts.getInstanceByDom(host as HTMLElement);
    if (chart === undefined) {
      runs.push(0);
      continue;
    }
    const n = runs.push(0) - 1;
    const tooltip = (chart.getOption() as { tooltip?: { formatter?: unknown }[] }).tooltip?.[0];
    const format = tooltip?.formatter;
    if (typeof format === "function") {
      chart.setOption({
        tooltip: {
          formatter: (...a: unknown[]) => {
            runs[n] = (runs[n] ?? 0) + 1;
            return (format as (...x: unknown[]) => unknown)(...a);
          },
        },
      });
    }
    for (let dataIndex = 0; dataIndex < 3; dataIndex++)
      chart.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex });
    chart.dispatchAction({ type: "hideTip" });
  }
  return runs;
};

const root = document.getElementById("root");
if (root === null) throw new Error("no #root");
createRoot(root).render(<Page />);
// Rendered once every chart has drawn its canvas (their chunk loads after the first frames); after
// 20 s, rendered anyway, with how many had drawn, for the test to fail on.
const started = Date.now();
const done = (timedOut?: number) => {
  if (timedOut !== undefined) w.__timedOut = timedOut;
  setTimeout(() => {
    w.__rendered = true;
  }, 200);
};
const check = () => {
  const drawn = [...document.querySelectorAll(".ss-chart-box, .ss-donut-canvas-inner")].filter(
    (host) => host.querySelector("canvas") !== null,
  ).length;
  if (w.__crashed !== undefined) w.__rendered = true;
  else if (drawn >= __CHARTS__) done();
  else if (Date.now() - started > 20_000) done(drawn);
  else setTimeout(check, 50);
};
check();
