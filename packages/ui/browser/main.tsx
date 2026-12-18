// The page the browser tests load: the Artifact components rendered from the hostile cases, in
// both themes and both locales, with the layout editor. When everything has rendered (charts
// included), it sets `window.__rendered`.

import { createRoot } from "react-dom/client";
import { ArtifactView, LayoutEditor } from "../src/index.ts";
import "../src/styles.css";

// Made in Node by the test (./cases.ts), so the page bundles nothing but the components.
declare const __CASES__: string;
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
// Charts load their chunk and draw after the first frames.
setTimeout(() => {
  (window as unknown as { __rendered: boolean }).__rendered = true;
}, 1_500);
