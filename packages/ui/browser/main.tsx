// The page the browser tests load: the Artifact components rendered from the hostile cases, in
// both themes and both locales, with the layout editor. When everything has rendered (charts
// included), it sets `window.__rendered`.

import { createRoot } from "react-dom/client";
import { ArtifactView, LayoutEditor } from "../src/index.ts";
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
      />
      <ArtifactView
        spec={spec}
        evaluation={evaluation as never}
        locale="zh-CN"
        theme="dark"
        onParamsChange={noop}
        onRefresh={noop}
      />
      <LayoutEditor
        spec={spec}
        baseRev="rv_1"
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

const root = document.getElementById("root");
if (root === null) throw new Error("no #root");
createRoot(root).render(<Page />);
// Rendered once every chart has drawn its canvas (their chunk loads after the first frames); after
// 20 s, rendered anyway, with how many had drawn, for the test to fail on.
const started = Date.now();
const done = (timedOut?: number) => {
  const w = window as unknown as { __rendered: boolean; __timedOut?: number };
  if (timedOut !== undefined) w.__timedOut = timedOut;
  setTimeout(() => {
    w.__rendered = true;
  }, 200);
};
const check = () => {
  const drawn = [...document.querySelectorAll(".ss-chart-box, .ss-donut-canvas-inner")].filter(
    (host) => host.querySelector("canvas") !== null,
  ).length;
  if (drawn >= __CHARTS__) done();
  else if (Date.now() - started > 20_000) done(drawn);
  else setTimeout(check, 50);
};
check();
