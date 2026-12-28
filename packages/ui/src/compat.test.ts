// What the components show when they meet something a newer version saved or returned
// (12-artifacts/01-spec-format §7; 13-web-viewer/04-host-components §6): a newer spec_version draws
// nothing but "Update required"; a known block with an enumeration value it does not know, where
// that value decides its drawing, shows "Update required", and elsewhere the value is read as not
// written; a kind of parameter it does not know is shown by its label, with no control and no
// value; a query state or a cell encoding it does not know shows "This value needs an update to
// be shown". The rest renders as usual. Loaded through Vite, as components.test.ts.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ArtifactSpec, CalloutBlock, ChartBlock } from "@fluxvita/saveslot-artifact";
import type { ArtifactEvaluation, SharedEvaluation } from "@fluxvita/saveslot-contract";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAWING_ENUMS, KNOWN_SPEC_VERSION } from "./blocks/spec-guards.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// biome-ignore lint/suspicious/noExplicitAny: the components' props, as each case gives them
type Component = ComponentType<any>;
let server: ViteDevServer;
let ui: {
  ArtifactView: Component;
  ArtifactBlocks: Component;
  ParamsBar: Component;
  paramsShown: (spec: Record<string, unknown>) => readonly (readonly [string, unknown])[];
  currentParams: (
    shown: readonly (readonly [string, unknown])[],
    chosen: undefined,
    evaluation: ArtifactEvaluation | null,
  ) => Record<string, unknown>;
};

beforeAll(async () => {
  server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    resolve: { conditions: ["source"] },
    ssr: { resolve: { conditions: ["source"], externalConditions: ["source"] } },
  });
  ui = (await server.ssrLoadModule("/src/index.ts")) as typeof ui;
}, 30_000);
afterAll(async () => {
  await server?.close();
});

const EVALUATION = {
  artifact: "ar_0000000000000001",
  rev: 1,
  at: "2026-12-18T06:00:00Z",
  params: {},
  sv: 1,
  etag: '"1"',
  queries: {
    daily: {
      status: "ok",
      columns: [
        { name: "day", type: "date" },
        { name: "total", type: "decimal" },
        { name: "what", type: "text" },
      ],
      rows: [
        ["2026-12-10", "10", "tea"],
        ["2026-12-11", "20", { encoded: "as a newer version does" }],
      ],
    },
    newer: { status: "pending_review" },
  },
} as unknown as ArtifactEvaluation;

const spec = (o: Record<string, unknown>) => ({
  spec_version: 1,
  title: "Spending",
  queries: { daily: { sql: "SELECT 1" }, newer: { sql: "SELECT 1" } },
  blocks: [],
  ...o,
});
const view = (s: Record<string, unknown>) =>
  renderToStaticMarkup(
    createElement(ui.ArtifactView, {
      spec: s,
      evaluation: EVALUATION,
      locale: "en",
      theme: "light",
      onParamsChange: () => {},
      onRefresh: () => {},
    }),
  );
const table = { id: "list", type: "table", query: "daily", columns: [{ column: "what" }] };

describe("what the components do not know", () => {
  it("a newer spec_version: only Update required, no block and no parameter drawn", () => {
    const html = view(
      spec({
        spec_version: KNOWN_SPEC_VERSION + 1,
        params: {
          who: {
            kind: "choice",
            label: "Who",
            default: "a",
            options: [{ value: "a", label: "A" }],
          },
        },
        blocks: [table],
      }),
    );
    expect(html).toContain("Update required");
    expect(html).not.toContain("ss-bento");
    expect(html).not.toContain("<select");
    expect(view(spec({ blocks: [table] }))).toContain("ss-bento");
  });

  it("a block type it does not know is named; an enumeration deciding a known block's drawing shows Update required; the rest renders", () => {
    const html = view(
      spec({
        blocks: [
          { id: "a", type: "radar_map", title: "Map" },
          {
            id: "b",
            type: "chart",
            query: "daily",
            kind: "radar",
            x: "day",
            y: ["total"],
            title: "Radar",
          },
          { id: "c", type: "callout", tone: "danger", body: "Careful" },
          table,
        ],
      }),
    );
    expect(html).toContain("Update required (unknown block: radar_map)");
    expect(html.match(/>Update required</g)).toHaveLength(2);
    expect(html).toContain("Radar");
    expect(html).not.toContain("Careful");
    expect(html).toContain("tea");
  });

  it("an enumeration that does not decide the drawing is read as not written: an unknown width is full", () => {
    const html = view(spec({ blocks: [{ ...table, width: "quarter" }] }));
    expect(html).toContain("c-12");
    expect(html).toContain("tea");
  });

  it("a kind of parameter it does not know: its label, no control, and no value emitted", () => {
    const s = spec({
      params: {
        when: { kind: "date_time_range", label: "When exactly" },
        who: { kind: "choice", label: "Who", default: "a", options: [{ value: "a", label: "A" }] },
      },
    });
    const bar = renderToStaticMarkup(
      createElement(ui.ParamsBar, {
        spec: s,
        evaluation: EVALUATION,
        locale: "en",
        onChange: () => {},
      }),
    );
    expect(bar).toContain("When exactly");
    expect(bar.match(/<select/g)).toHaveLength(1);
    expect(Object.keys(ui.currentParams(ui.paramsShown(s), undefined, EVALUATION))).toEqual([
      "who",
    ]);
  });

  it("a date range preset it does not know: not offered; the dates it gave, when it is the one shown", () => {
    const period = (preset: string, from = "2026-01-01", chosen?: string) =>
      renderToStaticMarkup(
        createElement(ui.ParamsBar, {
          spec: spec({
            params: {
              period: {
                kind: "date_range",
                label: "Period",
                default: "today",
                presets: ["today", "last_12_months", "last_7_days"],
              },
            },
          }),
          evaluation: {
            ...EVALUATION,
            params: {
              period: { kind: "date_range", preset, from, to: "2026-12-18" },
            },
          },
          ...(chosen === undefined ? {} : { chosen: { period: { preset: chosen } } }),
          locale: "en",
          onChange: () => {},
        }),
      );
    const options = (html: string) => html.match(/<option[^>]*>.*?<\/option>/g) ?? [];
    const known = options(period("today"));
    expect(known.map((o) => o.replace(/<[^>]*>/g, ""))).toEqual(["Today", "Last 7 days"]);
    // Shown because it was chosen elsewhere: the list says its dates and not another range's name,
    // and it cannot be picked; every known one can.
    const shown = options(period("last_12_months"));
    expect(shown).toHaveLength(3);
    expect(shown.filter((o) => o.includes("selected"))).toEqual([shown[0]]);
    expect(shown[0]).toContain("disabled");
    expect(shown[0]).toContain(">Jan 1 – Dec 18<");
    expect(shown.slice(1).join()).not.toContain("disabled");
    // Said once, not beside the list too; with the years when the range is over two of them.
    expect(period("last_12_months").match(/Jan 1/g)).toHaveLength(1);
    expect(options(period("last_12_months", "2025-12-19"))[0]).toContain(
      ">2025-12-19 – 2026-12-18<",
    );
    // Chosen, its evaluation not back: not the dates of the range before.
    const waiting = period("today", "2026-12-18", "last_12_months");
    expect(options(waiting)[0]).toContain(">—<");
    expect(waiting).not.toContain("Dec 18");
  });

  it("a query state, or a cell encoding, it does not know: This value needs an update to be shown", () => {
    const newer = view(spec({ blocks: [{ ...table, id: "n", query: "newer" }] }));
    expect(newer).toContain("This value needs an update to be shown");
    const cell = view(spec({ blocks: [table] }));
    expect(cell).toContain("tea");
    expect(cell).toContain("This value needs an update to be shown");
    expect(cell).not.toContain("as a newer version does");
    // A text block reading the query, through its interpolation, says the same.
    const text = view(
      spec({ blocks: [{ id: "t", type: "text", body: "Spent {{newer.total}}." }] }),
    );
    expect(text).toContain("Spent [This value needs an update to be shown].");
    expect(text).not.toContain("Block unavailable");
  });
});

describe("what the components know, against the Spec's schema", () => {
  it("the spec_version, and the values of the enumerations that decide a block's drawing", () => {
    expect(ArtifactSpec.shape.spec_version.value).toBe(KNOWN_SPEC_VERSION);
    expect([...(DRAWING_ENUMS["chart"]?.["kind"] ?? [])].sort()).toEqual(
      [...ChartBlock.shape.kind.options].sort(),
    );
    expect([...(DRAWING_ENUMS["callout"]?.["tone"] ?? [])].sort()).toEqual(
      [...CalloutBlock.shape.tone.options].sort(),
    );
  });
});

describe("the evaluation of an Artifact another account shares", () => {
  it("that there are marked data without a number, a failed query without a code, nothing outdated", () => {
    const shared: SharedEvaluation = {
      share: "sh_1111111111111111",
      from: "The sharer",
      at: "2026-12-18T10:00:00.000Z",
      view: { spec_version: 1, title: "Spending", blocks: [] },
      params: {},
      timezone: "UTC",
      etag: "e",
      queries: {
        daily: {
          status: "ok",
          columns: [{ name: "what", type: "text" }],
          rows: [["tea"]],
          marked: true,
        },
        broken: { status: "failed" },
      },
      blocks_meta: { note: { written_at: "2026-12-17T10:00:00.000Z" } },
    };
    const html = renderToStaticMarkup(
      createElement(ui.ArtifactBlocks, {
        rawBlocks: [
          table,
          { ...table, id: "other", query: "broken" },
          { id: "note", type: "insight", body: "Of {{broken.v}}", based_on: [] },
        ],
        evaluation: shared,
        mode: "light",
        locale: "en",
      }),
    );
    expect(html).toContain("tea");
    expect(html.match(/Includes disputed or unconfirmed data/g)).toHaveLength(1);
    expect(html).not.toContain("marked record");
    expect(html).toContain("Of [Block unavailable]");
    expect(html).toMatch(/ss-insight-meta[^>]*><span[^>]*>Written /);
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("ss-insight-stale");
  });
});
