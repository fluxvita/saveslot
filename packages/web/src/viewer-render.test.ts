// Renderer contract and WCAG AA contrast regression tests:
// - AsciiAmbientCanvas renders <canvas aria-hidden="true">
// - spec.description is shown under the page title (12-artifacts/02-blocks)
// - leading hero blocks are rendered unconditionally unless marked `hidden: true`
// - no leftover `data-insight-len` debugging attribute in insight markup
// - all small/muted text tokens meet WCAG 2.1 AA (>= 4.5:1) in both light and dark themes

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ArtifactEvaluation,
  type ArtifactHealth,
  INPUT_MARK_KEYS,
  type InputMarks,
  MARK_KEYS,
  type Marks,
  type TimelineEntry,
} from "@fluxvita/saveslot-contract";
import { buildEChartsTheme, type ThemeMode } from "@fluxvita/saveslot-ui/chart-theme";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { viewerPath } from "./boot.ts";
import type { BrowsingCatalogTable } from "./browsing-contract.ts";
import type { ViewerLocale } from "./i18n.ts";
import { MOCK_SLOTS } from "./mock/browsing-fixtures.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(HERE, "..");

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function blend(
  fg: readonly [number, number, number],
  alpha: number,
  bg: readonly [number, number, number],
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function relLuminance([r, g, b]: readonly [number, number, number]): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastRatio(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function parseThemeVars(css: string, blockRe: RegExp): Record<string, string> {
  const match = blockRe.exec(css);
  if (match?.[1] === undefined) return {};
  const out: Record<string, string> = {};
  for (const m of match[1].matchAll(/(--ss-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const k = m[1];
    const v = m[2];
    if (k !== undefined && v !== undefined) out[k] = v.trim();
  }
  return out;
}

describe("Viewer React rendering contracts", () => {
  let server: Awaited<ReturnType<typeof createServer>>;
  let AsciiAmbientCanvas: ComponentType<{ readonly theme: ThemeMode }>;
  let ArtifactDetailTitleBlock: ComponentType<{
    readonly title: string;
    readonly description: string;
    readonly health: ArtifactHealth;
    readonly locale: ViewerLocale;
    readonly onOpenHealth: () => void;
  }>;
  let ArtifactBlocks: ComponentType<{
    readonly rawBlocks: readonly unknown[];
    readonly evaluation: ArtifactEvaluation;
    readonly mode: ThemeMode;
    readonly locale: ViewerLocale;
  }>;
  let NotFoundView: ComponentType<{
    readonly locale: ViewerLocale;
    readonly onGoHome: () => void;
  }>;
  let TopBar: ComponentType<{
    readonly session:
      | {
          readonly user: { readonly id: string; readonly name: string };
          readonly mode: "local" | "server";
          readonly expires_at: string;
          readonly features: string[];
        }
      | undefined;
    readonly theme: ThemeMode;
    readonly locale: ViewerLocale;
    readonly activeSection: "slots" | "pending" | "artifacts" | "reads" | "connections" | undefined;
    readonly pendingCount: number;
    readonly signingOut: boolean;
    readonly onNavigate: (path: string) => void;
    readonly onThemeChange: (mode: ThemeMode) => void;
    readonly onLocaleChange: (locale: ViewerLocale) => void;
    readonly onSignOut: () => void;
  }>;
  let SectionPlaceholder: ComponentType<{
    readonly kind: "pending" | "reads" | "connections" | "row";
    readonly locale: ViewerLocale;
    readonly onGoSlots: () => void;
  }>;
  let MarksBadges: ComponentType<{
    readonly marks?: Marks | undefined;
    readonly inputMarks?: InputMarks | undefined;
    readonly locale: ViewerLocale;
  }>;
  let ActivityBanner: ComponentType<{
    readonly hasUpdates: boolean;
    readonly restored: boolean;
    readonly locale: ViewerLocale;
    readonly refreshing: boolean;
    readonly onRefresh: () => void;
  }>;
  let TimelineEntryCard: ComponentType<{
    readonly entry: TimelineEntry;
    readonly fieldMap: ReadonlyMap<string, BrowsingCatalogTable["fields"][number]>;
    readonly timeZone: string;
    readonly locale: ViewerLocale;
    readonly onInspectSeq: (seq: number) => void;
    readonly onOpenSource: (sourceId: string) => void;
  }>;
  let filterableFieldsForTable: (
    table: BrowsingCatalogTable,
    locale: ViewerLocale,
  ) => ReadonlyArray<{ readonly name: string; readonly label: string; readonly type: string }>;

  beforeAll(async () => {
    server = await createServer({
      root: WEB_ROOT,
      configFile: join(WEB_ROOT, "vite.config.ts"),
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
    });
    const asciiMod = (await server.ssrLoadModule("/src/components/AsciiAmbientCanvas.tsx")) as {
      AsciiAmbientCanvas: typeof AsciiAmbientCanvas;
    };
    const detailMod = (await server.ssrLoadModule("/src/components/ArtifactDetailPage.tsx")) as {
      ArtifactDetailTitleBlock: typeof ArtifactDetailTitleBlock;
    };
    const blocksMod = (await server.ssrLoadModule("@fluxvita/saveslot-ui")) as {
      ArtifactBlocks: typeof ArtifactBlocks;
    };
    const notFoundMod = (await server.ssrLoadModule("/src/components/NotFoundView.tsx")) as {
      NotFoundView: typeof NotFoundView;
    };
    const topBarMod = (await server.ssrLoadModule("/src/components/TopBar.tsx")) as {
      TopBar: typeof TopBar;
    };
    const sectionMod = (await server.ssrLoadModule("/src/components/SectionPlaceholder.tsx")) as {
      SectionPlaceholder: typeof SectionPlaceholder;
    };
    const marksMod = (await server.ssrLoadModule("/src/components/MarksBadges.tsx")) as {
      MarksBadges: typeof MarksBadges;
    };
    const activityMod = (await server.ssrLoadModule("/src/components/ActivityBanner.tsx")) as {
      ActivityBanner: typeof ActivityBanner;
    };
    const rowDetailMod = (await server.ssrLoadModule("/src/components/RowDetailPage.tsx")) as {
      TimelineEntryCard: typeof TimelineEntryCard;
    };
    const recordsTabMod = (await server.ssrLoadModule("/src/components/TableRecordsTab.tsx")) as {
      filterableFieldsForTable: typeof filterableFieldsForTable;
    };
    AsciiAmbientCanvas = asciiMod.AsciiAmbientCanvas;
    ArtifactDetailTitleBlock = detailMod.ArtifactDetailTitleBlock;
    ArtifactBlocks = blocksMod.ArtifactBlocks;
    NotFoundView = notFoundMod.NotFoundView;
    TopBar = topBarMod.TopBar;
    SectionPlaceholder = sectionMod.SectionPlaceholder;
    MarksBadges = marksMod.MarksBadges;
    ActivityBanner = activityMod.ActivityBanner;
    TimelineEntryCard = rowDetailMod.TimelineEntryCard;
    filterableFieldsForTable = recordsTabMod.filterableFieldsForTable;
  }, 30_000);

  afterAll(async () => {
    await server?.close();
  });

  it("keeps only display options through sign-in and accepts declared values", async () => {
    const { linkedParams } = (await server.ssrLoadModule(
      "/src/components/ArtifactDetailPage.tsx",
    )) as { linkedParams: (spec: Record<string, unknown>, hash: string) => unknown };
    const hash = "#p.period=last_7_days&p.kind=run&code=ignored&other=ignored";
    expect(viewerPath({ pathname: "/artifacts/a", search: "", hash })).toBe(
      "/artifacts/a#p.period=last_7_days&p.kind=run",
    );
    const spec = {
      params: {
        period: {
          kind: "date_range",
          label: "Period",
          default: "last_30_days",
          presets: ["last_7_days"],
        },
        kind: {
          kind: "choice",
          label: "Kind",
          options: [{ value: "run", label: "Run" }],
          default: "run",
        },
      },
    };
    expect(linkedParams(spec, hash)).toEqual({ period: { preset: "last_7_days" }, kind: "run" });
    expect(linkedParams(spec, "#p.period=bad&p.kind=bad&p.other=run")).toBeUndefined();
  });

  it("links the brand to a configured home and keeps the Slot list button otherwise", async () => {
    const { TopBar } = (await server.ssrLoadModule("/src/components/TopBar.tsx")) as {
      TopBar: ComponentType<Record<string, unknown>>;
    };
    const render = (home_url?: string) =>
      renderToStaticMarkup(
        createElement(TopBar, {
          session: { user: { name: "Reader" }, mode: "server", home_url },
          locale: "en",
          theme: "light",
        }),
      );
    expect(render("https://app.example.org/home")).toContain('href="https://app.example.org/home"');
    expect(render()).toMatch(/<button[^>]*class="wv-brand-btn"/);
  });

  it("offers only a different web origin, keeping the configured route", async () => {
    const { externalArtifactLink } = (await server.ssrLoadModule(
      "/src/components/ArtifactDetailPage.tsx",
    )) as {
      externalArtifactLink: (link: string | undefined, origin: string) => string | undefined;
    };
    const origin = "https://view.example.org";
    const target = "https://app.example.org/my/a?mode=read";
    expect(externalArtifactLink(target, origin)).toBe(target);
    for (const link of [
      undefined,
      `${origin}/a`,
      "javascript:void(0)",
      "/a",
      "https://user@app.example.org/",
    ])
      expect(externalArtifactLink(link, origin)).toBeUndefined();
  });

  it("renders AsciiAmbientCanvas with aria-hidden=true", () => {
    const html = renderToStaticMarkup(createElement(AsciiAmbientCanvas, { theme: "dark" }));
    expect(html).toContain("<canvas");
    expect(html).toContain('aria-hidden="true"');
  });

  it("renders spec.description under the page title and omits the paragraph when empty", () => {
    const withDesc = renderToStaticMarkup(
      createElement(ArtifactDetailTitleBlock, {
        title: "Monthly Spending",
        description: "Live ledger summary across all spending categories.",
        health: "ok",
        locale: "en",
        onOpenHealth: () => {},
      }),
    );
    expect(withDesc).toContain('<h1 class="wv-detail-title">Monthly Spending</h1>');
    expect(withDesc).toContain(
      '<p class="wv-detail-desc" title="Live ledger summary across all spending categories.">Live ledger summary across all spending categories.</p>',
    );

    const withoutDesc = renderToStaticMarkup(
      createElement(ArtifactDetailTitleBlock, {
        title: "Monthly Spending",
        description: "",
        health: "ok",
        locale: "en",
        onOpenHealth: () => {},
      }),
    );
    expect(withoutDesc).not.toContain("wv-detail-desc");
  });

  it("renders a leading hero block regardless of title or adjacent stats overlap, unless hidden", () => {
    const evaluation: ArtifactEvaluation = {
      artifact: "ar_0000000000000001",
      rev: 1,
      at: "2026-12-18T06:00:00Z",
      params: {},
      sv: 1,
      etag: '"1"',
      queries: {
        summary: {
          status: "ok",
          columns: [{ name: "reached", type: "integer" }],
          rows: [[305]],
        },
      },
    };
    const rawBlocks = [
      {
        id: "hero_top",
        type: "hero",
        title: "Growth Console",
        query: "summary",
        value: { column: "reached", label: "Reached" },
      },
      {
        id: "stats_top",
        type: "stats",
        query: "summary",
        items: [{ column: "reached", label: "Reached" }],
      },
      {
        id: "insight_1",
        type: "insight",
        title: "Summary",
        based_on: ["summary"],
        body: "All pipelines are healthy.",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(ArtifactBlocks, {
        rawBlocks,
        evaluation,
        mode: "dark",
        locale: "en",
      }),
    );
    expect(html).toContain('class="ss-card ss-hero c-12"');
    expect(html).toContain('<h2 class="ss-hero-title">Growth Console</h2>');
    expect(html).not.toContain("data-insight-len");

    const hiddenHeroHtml = renderToStaticMarkup(
      createElement(ArtifactBlocks, {
        rawBlocks: [{ ...rawBlocks[0], hidden: true }, rawBlocks[1]],
        evaluation,
        mode: "dark",
        locale: "en",
      }),
    );
    expect(hiddenHeroHtml).not.toContain("ss-hero");
  });

  it("renders a single neutral NotFoundView without leaking deleted/frozen/permission causes", () => {
    const enHtml = renderToStaticMarkup(
      createElement(NotFoundView, { locale: "en", onGoHome: () => {} }),
    );
    expect(enHtml).toContain("Not found");
    expect(enHtml.toLowerCase()).not.toContain("deleted");
    expect(enHtml.toLowerCase()).not.toContain("frozen");

    const zhHtml = renderToStaticMarkup(
      createElement(NotFoundView, { locale: "zh-CN", onGoHome: () => {} }),
    );
    expect(zhHtml).toContain("找不到内容");
    expect(zhHtml).not.toContain("删除");
    expect(zhHtml).not.toContain("冻结");
  });

  it("renders the 0.6.0 top navigation without 0.6.1 export/template/onboarding entries", () => {
    const html = renderToStaticMarkup(
      createElement(TopBar, {
        session: {
          user: { id: "u_1", name: "alex" },
          mode: "local",
          expires_at: "2026-12-14T20:00:00.000Z",
          features: [],
        },
        theme: "dark",
        locale: "en",
        activeSection: "slots",
        pendingCount: 3,
        signingOut: false,
        onNavigate: () => {},
        onThemeChange: () => {},
        onLocaleChange: () => {},
        onSignOut: () => {},
      }),
    );
    expect(html).toContain("Slots");
    expect(html).toContain("Pending");
    expect(html).toContain(">3<");
    expect(html).toContain("Artifacts");
    expect(html).toContain("Read audit");
    expect(html).toContain("Connections");
    expect(html.toLowerCase()).not.toContain("export");
    expect(html.toLowerCase()).not.toContain("template");
  });

  it("displays the required read-audit self-view disclosure in both languages", () => {
    const enHtml = renderToStaticMarkup(
      createElement(SectionPlaceholder, { kind: "reads", locale: "en", onGoSlots: () => {} }),
    );
    expect(enHtml).toContain("Does not include your own views in the web viewer.");

    const zhHtml = renderToStaticMarkup(
      createElement(SectionPlaceholder, { kind: "reads", locale: "zh-CN", onGoSlots: () => {} }),
    );
    expect(zhHtml).toContain("这里不含你自己在查看器里的查看。");
  });

  it("renders all 13 Marks keys and all 5 InputMarks keys without dropping or linking linked rows", () => {
    expect(MARK_KEYS).toHaveLength(13);
    expect(INPUT_MARK_KEYS).toHaveLength(5);

    const allMarks: Marks = {
      disputed: [{ item: "pi_disputed", fields: ["amount"] }],
      awaiting: [{ item: "pi_awaiting", fields: ["note"], proposed: { note: "hi" } }],
      flagged: [{ item: "pi_flagged", reason: "duplicate_keys" }],
      corrected: true,
      revoked: { seq: 12 },
      possibly_affected: { reason: "correct" },
      partially_deleted: true,
      pending_deletion: { item: "pi_deletion" },
      dangling_ref: [{ field: "budget_ref", state: "deleted" }],
      premise_changed: [
        {
          premise: { table: "ledger.monthly_budgets", entity: "e_1" },
          seen: "v1.0",
          reason: "update",
          since: 8,
          fields: ["amount"],
          declared: { seq: 7, actor: { kind: "user", id: "u_1", name: "alex" } },
        },
        { hidden: true, since: 9, fields: ["category"] },
      ],
      premise_changed_total: 12,
      computed_at_read: true,
      linked: true,
    };
    const inputMarks: InputMarks = {
      disputed: 2,
      awaiting: 1,
      flagged: 3,
      premise_changed: 4,
      items: ["pi_input_1"],
    };

    const html = renderToStaticMarkup(
      createElement(MarksBadges, { marks: allMarks, inputMarks, locale: "en" }),
    );
    expect(html).toContain('href="/pending/pi_disputed"');
    expect(html).toContain('href="/pending/pi_awaiting"');
    expect(html).toContain('href="/pending/pi_flagged"');
    expect(html).toContain('href="/pending/pi_deletion"');
    expect(html).toContain('href="/pending/pi_input_1"');
    expect(html).toContain("Corrected");
    expect(html).toContain("Revoked #12");
    expect(html).toContain("Possibly affected (correct)");
    expect(html).toContain("Partly deleted");
    expect(html).toContain("Dangling ref (budget_ref: deleted)");
    expect(html).toContain("Premise changed (ledger.monthly_budgets");
    expect(html).toContain("hidden target");
    expect(html).toContain("12 premise changes total (2 shown)");
    expect(html).toContain("Computed at read");
    expect(html).toContain("Linked");
    expect(html).toContain("2 disputed");
    expect(html).toContain("1 awaiting");
    expect(html).toContain("3 flagged");
    expect(html).toContain("4 premise changed");

    // Linked-only rows must not carry any /pending/ link.
    const linkedOnly = renderToStaticMarkup(
      createElement(MarksBadges, { marks: { linked: true }, locale: "en" }),
    );
    expect(linkedOnly).toContain("Linked");
    expect(linkedOnly).not.toContain("/pending/");
  });

  it("renders ActivityBanner only when updates exist and requires manual refresh", () => {
    const empty = renderToStaticMarkup(
      createElement(ActivityBanner, {
        hasUpdates: false,
        restored: false,
        locale: "en",
        refreshing: false,
        onRefresh: () => {},
      }),
    );
    expect(empty).toBe("");

    const active = renderToStaticMarkup(
      createElement(ActivityBanner, {
        hasUpdates: true,
        restored: false,
        locale: "en",
        refreshing: false,
        onRefresh: () => {},
      }),
    );
    expect(active).toContain("New data may be available.");
    expect(active).toContain("Refresh");
  });

  it("renders TimelineEntryCard with localized display names, dropped-field fallback, and typed formatting", () => {
    const fieldMap = new Map<string, BrowsingCatalogTable["fields"][number]>([
      [
        "amount",
        {
          name: "amount",
          type: "decimal",
          unit: "USD",
          description: "Amount",
          label: { en: "Amount", "zh-CN": "金额" },
        },
      ],
      [
        "note",
        {
          name: "note",
          type: "text",
          description: "Note",
          label: { en: "Note", "zh-CN": "备注" },
        },
      ],
      [
        "performed_at",
        {
          name: "performed_at",
          type: "zoned_datetime",
          description: "Time",
          label: { en: "Time", "zh-CN": "开始时间" },
        },
      ],
    ]);

    const entry: TimelineEntry = {
      seq: 14,
      recorded_at: "2026-12-14T08:00:00Z",
      actor: { kind: "user", id: "u_1", name: "alex" },
      intent: "correct",
      fields: {
        amount: { result: "applied", before: "18.50", after: "20.00" },
        note: {
          result: "applied",
          before: "2026-01-02T09:00:00Z raw log",
          after: "2026-01-03T10:00:00Z",
        },
        performed_at: {
          result: "applied",
          before: "2026-12-10T07:30:00Z",
          after: "2026-12-10T08:30:00Z",
        },
        legacy_tag: { result: "dropped", before: "2026-01-02T09:00:00Z", after: "archived" },
      },
    };

    const enHtml = renderToStaticMarkup(
      createElement(TimelineEntryCard, {
        entry,
        fieldMap,
        timeZone: "UTC",
        locale: "en",
        onInspectSeq: () => {},
        onOpenSource: () => {},
      }),
    );
    expect(enHtml).toContain("Amount");
    expect(enHtml).toContain("18.50 USD");
    expect(enHtml).toContain("20.00 USD");
    // Text field and dropped field with ISO-like string prefixes stay verbatim.
    expect(enHtml).toContain("2026-01-02T09:00:00Z raw log");
    expect(enHtml).toContain("2026-01-03T10:00:00Z");
    expect(enHtml).toContain("legacy_tag");
    expect(enHtml).toContain("2026-01-02T09:00:00Z");
    // zoned_datetime field IS formatted as a readable instant.
    expect(enHtml).not.toContain("2026-12-10T07:30:00Z");
    expect(enHtml).toContain("Dec 10, 2026");

    const zhHtml = renderToStaticMarkup(
      createElement(TimelineEntryCard, {
        entry,
        fieldMap,
        timeZone: "UTC",
        locale: "zh-CN",
        onInspectSeq: () => {},
        onOpenSource: () => {},
      }),
    );
    expect(zhHtml).toContain("金额");
    expect(zhHtml).toContain("备注");
    expect(zhHtml).toContain("legacy_tag");
  });

  it("omits valid_from and valid_to from TableRecordsTab filter options on state tables", () => {
    const stateTable = MOCK_SLOTS.flatMap((slot) => slot.tables).find(
      (t) => t.table === "ledger.monthly_budgets",
    );
    expect(stateTable?.time?.type).toBe("state");
    if (stateTable === undefined) return;

    const filterFields = filterableFieldsForTable(stateTable, "en");
    const names = filterFields.map((f) => f.name);
    expect(names).toEqual(stateTable.fields.map((f) => f.name));
    expect(names).not.toContain("valid_from");
    expect(names).not.toContain("valid_to");
  });
});

describe("WCAG AA small-text contrast tokens (>= 4.5:1)", () => {
  const tokensCss = readFileSync(join(HERE, "../../ui/src/styles/tokens.css"), "utf8");
  const lightVars = parseThemeVars(tokensCss, /:root,\s*\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  const darkVars = parseThemeVars(tokensCss, /\[data-theme="dark"\]\s*\{([\s\S]*?)\}/);

  const textTokenKeys = [
    "--ss-ink",
    "--ss-ink-2",
    "--ss-ink-3",
    "--ss-ink-4",
    "--ss-flat",
    "--ss-good",
    "--ss-bad",
    "--ss-warn",
    "--ss-amber-ink",
  ] as const;

  it("keeps all light-theme small text tokens >= 4.5:1 across paper, row, mist, well, and badge surfaces", () => {
    const surfaces: Record<string, [number, number, number]> = {
      card: parseHex(lightVars["--ss-card"] ?? "#ffffff"),
      bg: parseHex(lightVars["--ss-bg"] ?? "#fafaf8"),
      inner: parseHex(lightVars["--ss-inner"] ?? "#f8f7f5"),
      row: parseHex(lightVars["--ss-row"] ?? "#f6f5f2"),
      rowHover: parseHex(lightVars["--ss-row-hover"] ?? "#f3f2ee"),
      peachMist: blend([251, 206, 174], 0.54, parseHex("#fcfaf7")),
      skyMist: blend([188, 218, 246], 0.5, parseHex("#fcfaf7")),
      wellOnRow: blend([22, 26, 43], 0.065, parseHex("#f6f5f2")),
      goodBg: blend([31, 107, 73], 0.09, parseHex("#fafaf8")),
      badBg: blend([176, 51, 42], 0.09, parseHex("#fafaf8")),
      warnBg: blend([140, 75, 20], 0.1, parseHex("#fafaf8")),
      flatBg: blend([22, 26, 43], 0.06, parseHex("#fafaf8")),
    };

    for (const key of textTokenKeys) {
      const hex = lightVars[key];
      expect(hex, `missing light token ${key}`).toBeDefined();
      const fg = parseHex(hex ?? "#000000");
      for (const [surfaceName, bg] of Object.entries(surfaces)) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `light ${key} (${hex}) on ${surfaceName}`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const echartsLightText = (buildEChartsTheme("light")["textStyle"] as { color: string }).color;
    for (const [surfaceName, bg] of Object.entries(surfaces)) {
      expect(
        contrastRatio(parseHex(echartsLightText), bg),
        `light chart text (${echartsLightText}) on ${surfaceName}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps all dark-theme small text tokens >= 4.5:1 across ink-black, card, inner, mist, well, and badge surfaces", () => {
    const surfaces: Record<string, [number, number, number]> = {
      bg: parseHex(darkVars["--ss-bg"] ?? "#060708"),
      card: parseHex(darkVars["--ss-card"] ?? "#0b0c0e"),
      inner: parseHex(darkVars["--ss-inner"] ?? "#101215"),
      rowHover: parseHex(darkVars["--ss-row-hover"] ?? "#101215"),
      hoverRow: blend([255, 255, 255], 0.05, parseHex("#0b0c0e")),
      wellOnCard: blend([255, 255, 255], 0.075, parseHex("#0b0c0e")),
      steelMist: blend([92, 126, 174], 0.14, parseHex("#08090b")),
      goldMist: blend([224, 184, 114], 0.09, parseHex("#08090b")),
      goodBg: blend([82, 199, 148], 0.12, parseHex("#0b0c0e")),
      badBg: blend([235, 115, 105], 0.12, parseHex("#0b0c0e")),
      warnBg: blend([242, 179, 61], 0.13, parseHex("#0b0c0e")),
      flatBg: blend([255, 255, 255], 0.06, parseHex("#0b0c0e")),
    };

    for (const key of textTokenKeys) {
      const hex = darkVars[key];
      expect(hex, `missing dark token ${key}`).toBeDefined();
      const fg = parseHex(hex ?? "#ffffff");
      for (const [surfaceName, bg] of Object.entries(surfaces)) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `dark ${key} (${hex}) on ${surfaceName}`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const echartsDarkText = (buildEChartsTheme("dark")["textStyle"] as { color: string }).color;
    for (const [surfaceName, bg] of Object.entries(surfaces)) {
      expect(
        contrastRatio(parseHex(echartsDarkText), bg),
        `dark chart text (${echartsDarkText}) on ${surfaceName}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
