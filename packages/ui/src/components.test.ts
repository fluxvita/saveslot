// The Artifact components' interfaces (12-artifacts/01-spec-format §3; 13-web-viewer): the
// parameters shown and their current values, and what the parameter bar, the data's time, the
// composite view and the layout editor render from the data they are given. The components are
// loaded through Vite, as the tests' type check takes no JSX; their events are exercised in a
// browser.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { text as streamText } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// biome-ignore lint/suspicious/noExplicitAny: the components' props, as each case gives them
type Component = ComponentType<any>;
let server: ViteDevServer;
let ui: {
  ParamsBar: Component;
  Freshness: Component;
  ArtifactView: Component;
  ArtifactBlocks: Component;
  LayoutEditor: Component;
  UI_VERSION: string;
  paramsShown: (spec: Record<string, unknown>) => readonly (readonly [string, unknown])[];
  currentParams: (
    shown: readonly (readonly [string, unknown])[],
    chosen: Record<string, unknown> | undefined,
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

const SPEC = {
  spec_version: 1,
  title: "Spending",
  params: {
    period: {
      kind: "date_range",
      label: "Period",
      default: "last_30_days",
      presets: ["last_7_days"],
      custom: true,
      max_days: 366,
    },
    who: {
      kind: "choice",
      label: "Who",
      default: "me",
      options: [
        { value: "me", label: "Me" },
        { value: "all", label: "Everyone" },
      ],
    },
    third: { kind: "choice", label: "Third", default: "a", options: [{ value: "a", label: "A" }] },
    fourth: {
      kind: "choice",
      label: "Fourth",
      default: "a",
      options: [{ value: "a", label: "A" }],
    },
    broken: { kind: "nonsense" },
  },
  queries: { summary: { sql: "SELECT 1 AS reached" } },
  blocks: [
    {
      id: "hero_top",
      type: "hero",
      query: "summary",
      value: { column: "reached", label: "Reached" },
    },
    { id: "note_1", type: "insight", title: "Summary", based_on: ["summary"], body: "Fine." },
  ],
};
const EVALUATION: ArtifactEvaluation = {
  artifact: "ar_0000000000000001",
  rev: 1,
  at: "2026-12-18T06:00:00Z",
  params: {
    period: { kind: "date_range", preset: "last_30_days", from: "2026-11-19", to: "2026-12-18" },
    who: { kind: "choice", value: "all" },
  },
  sv: 1,
  etag: '"1"',
  queries: {
    summary: { status: "ok", columns: [{ name: "reached", type: "integer" }], rows: [[305]] },
  },
} as never;

describe("the parameters shown and their values", () => {
  it("the first three a Spec declares, in their order; a declaration not of its form is left out", () => {
    expect(ui.paramsShown(SPEC).map(([k]) => k)).toEqual(["period", "who", "third"]);
    expect(ui.paramsShown({ ...SPEC, params: [] })).toEqual([]);
    expect(ui.paramsShown({})).toEqual([]);
  });

  it("the value chosen, else the one the evaluation resolved, else the default", () => {
    const shown = ui.paramsShown(SPEC);
    expect(ui.currentParams(shown, undefined, EVALUATION)).toEqual({
      period: { preset: "last_30_days" },
      who: "all",
      third: "a",
    });
    expect(ui.currentParams(shown, { who: "me" }, EVALUATION)).toMatchObject({ who: "me" });
    expect(ui.currentParams(shown, undefined, null)).toEqual({
      period: { preset: "last_30_days" },
      who: "me",
      third: "a",
    });
  });
});

describe("what the components render from their data", () => {
  const render = (c: Component, props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(c, props));
  const noop = () => {};

  it("the parameter bar: a control a parameter, its presets and the custom range; nothing with no parameter", () => {
    const html = render(ui.ParamsBar, {
      spec: SPEC,
      evaluation: EVALUATION,
      locale: "en",
      onChange: noop,
    });
    expect(html.match(/<select/g)).toHaveLength(3);
    for (const label of ["Period", "Who", "Third", "Everyone"]) expect(html).toContain(label);
    expect(html).not.toContain("Fourth");
    expect(html).toContain('value="last_7_days"');
    expect(html).toContain('value="__custom__"');
    expect(render(ui.ParamsBar, { spec: {}, evaluation: null, locale: "en", onChange: noop })).toBe(
      "",
    );
  });

  it("the data's time: the evaluation's instant, or the unchanged badge; the button disabled while refreshing", () => {
    const html = render(ui.Freshness, {
      evaluation: EVALUATION,
      refreshing: false,
      locale: "en",
      onRefresh: noop,
    });
    expect(html).toContain("wv-freshness-row");
    expect(html).not.toContain("wv-uptodate-pill");
    expect(html).not.toContain("disabled");
    const unchanged = render(ui.Freshness, {
      evaluation: EVALUATION,
      unchangedAt: new Date("2026-12-18T07:00:00Z"),
      refreshing: true,
      locale: "en",
      onRefresh: noop,
    });
    expect(unchanged).toContain("wv-uptodate-pill");
    expect(unchanged).toContain("disabled");
    expect(unchanged).toContain("wv-spin");
  });

  it("when the tables used last changed: beside either; the words on linked tables only with one read; nothing without the time", () => {
    const shown = (evaluation: object, more: object = {}) =>
      render(ui.Freshness, {
        evaluation: { ...EVALUATION, at: "2026-12-18T07:00:00Z", ...evaluation },
        refreshing: false,
        locale: "en",
        onRefresh: noop,
        ...more,
      });
    const words = "Tables used last changed";
    const at = { tables_changed_at: "2026-12-17T12:00:00Z" };
    expect(shown({})).not.toContain(words);
    expect(shown(at)).toMatch(/Tables used last changed Dec 1[78], \d\d:\d\d</);
    expect(shown(at, { unchangedAt: new Date("2026-12-18T07:00:00Z") })).toContain(words);
    expect(shown({ tables_changed_at: "2025-06-17T12:00:00Z" })).toMatch(/Jun 1[78], 2025/);
    const linked = { status: "ok", columns: [], rows: [], linked: [] };
    expect(shown({ ...at, queries: { q: linked } })).toContain("(linked tables not included)");
    expect(shown({ ...at, queries: { q: linked } }, { locale: "zh-CN" })).toMatch(
      /所用的表最近变动于 .*（不含外部只读表）/,
    );
  });

  it("shows the provider window and omissions even for an empty result, without its free text", () => {
    const evaluation = {
      ...EVALUATION,
      queries: {
        summary: {
          status: "ok",
          rows: [],
          columns: [{ name: "reached", type: "integer" }],
          linked: [
            {
              table: "watch.steps",
              default_window_hours: 720,
              range: { from: "2026-11-18T06:00:00.000Z", to: "2026-12-18T06:00:00.000Z" },
              filtered: [{ reason: "provider-only reason" }],
            },
          ],
        },
      },
    };
    for (const [locale, theme, label] of [
      ["en", "light", "Default window"],
      ["zh-CN", "dark", "默认范围"],
    ]) {
      const html = render(ui.ArtifactView, {
        spec: SPEC,
        evaluation,
        locale,
        theme,
        onParamsChange: noop,
        onRefresh: noop,
      });
      expect(html).toContain(label);
      expect(html).toContain("watch.steps");
      expect(html).toContain("2026-11-18");
      expect(html).toContain("2026-12-18");
      expect(html).toContain(locale === "en" ? "Filtered" : "已过滤");
      expect(html).not.toContain("provider-only reason");
    }
  });

  it("the composite view: the bar and the time, then the blocks; loading until there is an evaluation", () => {
    const html = render(ui.ArtifactView, {
      spec: SPEC,
      evaluation: EVALUATION,
      locale: "en",
      theme: "light",
      onParamsChange: noop,
      onRefresh: noop,
    });
    expect(html).toContain("wv-controls-strip");
    expect(html).toContain("ss-hero");
    const loading = render(ui.ArtifactView, {
      spec: { blocks: [] },
      evaluation: null,
      locale: "zh-CN",
      theme: "dark",
      onParamsChange: noop,
      onRefresh: noop,
    });
    expect(loading).not.toContain("wv-controls-strip");
    expect(loading).toContain("ss-empty-compact");
  });

  it("the data marks of each kind of block: its items to open where the host takes the event, text otherwise", () => {
    const marks = { disputed: 1, awaiting: 0, flagged: 0, premise_changed: 0, items: ["pi_1"] };
    const summary = { ...(EVALUATION.queries["summary"] as object), marks_summary: marks };
    const evaluation = { ...EVALUATION, queries: { summary } };
    const blocks: Record<string, unknown>[] = [
      SPEC.blocks[0] as never,
      SPEC.blocks[1] as never,
      { id: "t", type: "table", query: "summary", columns: [{ column: "reached", label: "R" }] },
      {
        id: "m",
        type: "stats",
        query: "summary",
        items: [{ column: "reached", label: "Reached" }],
      },
      { id: "x", type: "text", body: "{{summary.reached}}" },
      { id: "c", type: "callout", tone: "info", body: "{{summary.reached}}" },
    ];
    for (const block of blocks) {
      const props = {
        rawBlocks: [block],
        evaluation,
        theme: "light",
        locale: "en",
      };
      const open = render(ui.ArtifactBlocks, { ...props, onOpenPendingItem: noop });
      expect([block["type"], open]).toEqual([
        block["type"],
        expect.stringMatching(
          /<button type="button"[^>]*aria-label="Open pending item pi_1"[^>]*>pi_1<\/button>/,
        ),
      ]);
      const text = render(ui.ArtifactBlocks, props);
      expect(text).toMatch(/<span class="ss-mark-item-tag num">pi_1<\/span>/);
      expect(text).not.toContain('aria-label="Open pending item');
    }
  });

  it("an instant of an unknown column is shown as a time in every block that shows it as text", () => {
    const at = "2026-12-18T06:59:04.000Z";
    const evaluation = {
      ...EVALUATION,
      queries: {
        visits: {
          status: "ok",
          columns: [
            { name: "event_time", type: "unknown" },
            { name: "day", type: "date" },
            { name: "stage", type: "text" },
          ],
          rows: [[at, "2026-12-18", "done"]],
        },
      },
    };
    const time = "event_time";
    for (const block of [
      { type: "table", columns: [{ column: time, label: "When" }] },
      {
        type: "cards",
        title_column: time,
        subtitle_column: time,
        fields: [{ column: time, label: "When" }],
      },
      { type: "list", column: time, secondary_column: time },
      { type: "timeline", time_column: "day", title_column: time, detail_column: time },
      {
        type: "board",
        group_column: "stage",
        title_column: time,
        value_column: time,
        meta_column: time,
      },
      { type: "text", body: "Last: {{visits.event_time}}" },
    ]) {
      const html = render(ui.ArtifactBlocks, {
        rawBlocks: [{ id: "b", query: "visits", ...block }],
        evaluation,
        theme: "light",
        locale: "en",
      });
      expect([block.type, html.includes(at)]).toEqual([block.type, false]);
      expect([block.type, html]).toEqual([
        block.type,
        expect.stringMatching(/Dec 1[789], 2026, \d\d:\d\d/),
      ]);
      if (block.type === "table" || block.type === "board")
        expect([block.type, html]).toEqual([
          block.type,
          expect.stringMatching(/title="Dec 1[789], 2026, \d\d:\d\d:04 (GMT|UTC)/),
        ]);
    }
  });

  it("goals: what each kind of row says; no track where there is no bar", () => {
    const goals = (locale: string, start: boolean) =>
      render(ui.ArtifactView, {
        locale,
        theme: "light",
        params: {},
        onParamsChange: noop,
        onRefresh: noop,
        spec: {
          spec_version: 1,
          title: "T",
          queries: { q: { sql: "SELECT 1" } },
          blocks: [
            {
              id: "g",
              type: "goals",
              query: "q",
              label_column: "name",
              current_column: "now",
              target_column: "goal",
              polarity_column: "kind",
              ...(start ? { start_column: "began" } : {}),
            },
          ],
        },
        evaluation: {
          artifact: `ar_${"A".repeat(16)}`,
          rev: 1,
          etag: "e",
          at: "2026-12-14T08:00:00.000Z",
          params: {},
          queries: {
            q: {
              status: "ok",
              columns: [
                { name: "name", type: "text" },
                { name: "now", type: "quantity", unit: "kg" },
                { name: "goal", type: "quantity", unit: "kg" },
                { name: "began", type: "quantity", unit: "kg" },
                { name: "kind", type: "text" },
              ],
              rows: [
                ["Weight", "68.2", "67.5", "70", "down_to"],
                ["Bag", "9", "10", "12", "down_to"],
                ["Parcel", "25", "20", null, "down_good"],
                ["Nothing yet", null, "20", null, "up_good"],
              ],
            },
          },
        },
      });
    const count = (html: string, what: string) => html.split(what).length - 1;
    const en = goals("en", true);
    for (const text of ["0.7 kg to go", "Reached", "Over by 5 kg"]) expect(en).toContain(text);
    expect(en).not.toContain("%<");
    expect(count(en, "ss-goal-track")).toBe(3);
    const bare = goals("en", false);
    expect(bare).toContain("0.7 kg to go");
    expect(count(bare, "ss-goal-track")).toBe(1);
    const zh = goals("zh-CN", true);
    for (const text of ["还差 0.7 kg", "已达成", "超出 5 kg"]) expect(zh).toContain(text);
  });

  it("the layout editor: each block's fields; save disabled with nothing changed; the refusal the host words, with reload when outdated", () => {
    const html = render(ui.LayoutEditor, {
      spec: SPEC,
      baseRev: "rv_1",
      serviceVersion: ui.UI_VERSION,
      locale: "en",
      saving: false,
      onSave: noop,
      onCancel: noop,
      onReload: noop,
    });
    expect(html.match(/wv-layout-block-item/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*class="wv-btn wv-btn-primary"[^>]*disabled/);
    const refused = render(ui.LayoutEditor, {
      spec: SPEC,
      baseRev: "rv_1",
      serviceVersion: ui.UI_VERSION,
      locale: "en",
      saving: false,
      error: "Someone changed it",
      outdated: true,
      onSave: noop,
      onCancel: noop,
      onReload: noop,
    });
    expect(refused).toContain("Someone changed it");
    expect(refused.match(/wv-btn wv-btn-sm/g)?.length).toBeGreaterThan(0);
    expect(refused).toContain('role="alert"');
  });

  it("the layout editor against a service of another minor version: read-only, every control disabled, and why", () => {
    const props = {
      spec: SPEC,
      baseRev: "rv_1",
      locale: "en",
      saving: false,
      onSave: noop,
      onCancel: noop,
      onReload: noop,
    };
    const editable = render(ui.LayoutEditor, { ...props, serviceVersion: ui.UI_VERSION });
    expect(editable).not.toContain('role="status"');
    const controls = (html: string) => html.match(/<(input|textarea|select|button)\b[^>]*>/g) ?? [];
    // Editable: only the buttons that cannot act (first block up, last block down, save with
    // nothing changed) are disabled.
    expect(controls(editable).filter((c) => / disabled=""/.test(c))).toHaveLength(3);

    const [major, minor] = (ui.UI_VERSION.split(".") as [string, string]).map(Number);
    const other = `${major}.${(minor ?? 0) + 1}.0`;
    const readOnly = render(ui.LayoutEditor, { ...props, serviceVersion: other });
    expect(readOnly).toContain('role="status"');
    expect(readOnly).toContain(`(${ui.UI_VERSION})`);
    expect(readOnly).toContain(`(${other})`);
    // Every field and the save are disabled; only cancel is left.
    const enabled = controls(readOnly).filter((c) => !/ disabled=""/.test(c));
    expect(enabled).toHaveLength(1);
    expect(enabled[0]).toMatch(/^<button/);
    expect(readOnly).not.toContain("No changes to save");
  });

  it("table styles freeze the first column only when horizontally scrollable and use an opaque background", () => {
    const blocksCss = readFileSync(join(ROOT, "src/styles/blocks.css"), "utf8");
    expect(blocksCss).toContain("border-collapse: separate;");
    expect(blocksCss).toContain(".ss-tbl-outer.is-scrollable-x .ss-tbl .sticky-col");
    expect(blocksCss).toContain("background: var(--ssui-bg);");
    expect(blocksCss).toContain("background: var(--ssui-row-hover);");
    expect(blocksCss).not.toContain("--ssui-sticky-");
    expect(blocksCss).not.toMatch(/\.sticky-col\s*\{[^}]*background:\s*transparent/);

    const tokensCss = readFileSync(join(ROOT, "src/styles/tokens.css"), "utf8");
    expect(tokensCss).toContain("--ssui-stage-max: min(1360px, 92vw);");
    expect(tokensCss).toContain("--ssui-row-hover:");
  });
});

describe("a label that is an instant (12-artifacts/02-blocks «Shared data semantics»)", () => {
  const at = "2026-12-12T17:10:00.000Z";
  const end = "2026-12-14T01:30:00.000Z";
  const query = {
    status: "ok",
    columns: [
      { name: "at", type: "unknown" },
      { name: "until", type: "unknown" },
      { name: "what", type: "text" },
      { name: "n", type: "integer" },
    ],
    rows: [[at, end, "x", 3]],
  };
  /** The page once the parts that load on their own are there. */
  const render = async (block: Record<string, unknown>, rows: unknown[][] = query.rows) => {
    const { prelude } = await prerenderToNodeStream(
      createElement(ui.ArtifactView, {
        locale: "en",
        theme: "light",
        params: {},
        onParamsChange: () => {},
        onRefresh: () => {},
        spec: {
          spec_version: 1,
          title: "T",
          queries: { q: { sql: "SELECT 1" } },
          blocks: [{ id: "b", ...block }],
        },
        evaluation: {
          artifact: `ar_${"A".repeat(16)}`,
          rev: 1,
          etag: "e",
          at: "2026-12-14T08:00:00.000Z",
          params: {},
          timezone: "Asia/Tokyo",
          queries: { q: { ...query, rows } },
        },
      }),
    );
    return streamText(prelude);
  };
  const bar = { type: "chart", query: "q", x: "at", y: [{ column: "n", label: "N" }] };

  it.each([
    [
      "stats",
      {
        type: "stats",
        query: "q",
        items: [{ column: "n", label: "N", context_column: "at" }],
      },
    ],
    [
      "goals",
      { type: "goals", query: "q", label_column: "at", current_column: "n", target_column: "n" },
    ],
    ["board: the group", { type: "board", query: "q", group_column: "at", title_column: "what" }],
    [
      "spans: the label",
      {
        type: "spans",
        query: "q",
        label_column: "at",
        stage_column: "what",
        start_column: "at",
        end_column: "until",
      },
    ],
    [
      "spans: the stage",
      {
        type: "spans",
        query: "q",
        label_column: "what",
        stage_column: "at",
        start_column: "at",
        end_column: "until",
      },
    ],
    ["funnel", { type: "funnel", query: "q", stage_column: "at", value_column: "n" }],
    ["horizontal bars", { ...bar, kind: "hbar" }],
    ["donut", { ...bar, kind: "donut" }],
  ])("%s: is a time in the slot's zone, not the text of the result", async (_name, block) => {
    const html = await render(block);
    expect(html).toContain("Dec 13, 2026, 02:10");
    expect(html).not.toContain("2026-12-12T17:10");
  });

  it("horizontal bars: of more than 6, the largest are drawn and counted, and nothing is added up", async () => {
    const values = [70, 68, 66, 64, 62, 60, 58, 57, -5, null];
    const rows = values.map((n, i) => [at, end, `name ${i}`, n]);
    const hbar = { ...bar, x: "what", kind: "hbar" };
    const shown = (html: string) =>
      [...html.matchAll(/class="ss-hbar-row" title="([^"]+)"/g)].map((m) => m[1]);
    // The smallest first: what is drawn goes by the values.
    const html = await render(hbar, [...rows].reverse());
    expect(shown(html)).toEqual(values.slice(0, 6).map((n, i) => `name ${i}: ${n}`));
    expect(html).toContain("Only the largest 6 of 10 are drawn");
    expect(html).not.toContain("Other (");
    const six = await render(hbar, rows.slice(0, 6));
    expect(shown(six)).toHaveLength(6);
    expect(six).not.toContain("Only the largest");
  });

  it("a span's hover text has the whole instant of its ends", async () => {
    expect(
      await render({
        type: "spans",
        query: "q",
        label_column: "what",
        stage_column: "what",
        start_column: "at",
        end_column: "until",
      }),
    ).toContain("(Dec 13, 2026, 02:10:00 GMT+9 ~ Dec 14, 2026, 10:30:00 GMT+9)");
  });
});
