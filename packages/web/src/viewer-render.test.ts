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
  type Decision,
  type DeletionPreviewResult,
  INPUT_MARK_KEYS,
  type InputMarks,
  MARK_KEYS,
  type Marks,
  type PendingDetailResult,
  type PendingListItem,
  type SourceId,
  type TimelineEntry,
} from "@fluxvita/saveslot-contract";
import {
  type ArtifactStyle,
  buildEChartsTheme,
  type ThemeMode,
} from "@fluxvita/saveslot-ui/chart-theme";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { viewerPath } from "./boot.ts";
import type { BrowsingCatalogTable } from "./browsing-contract.ts";
import type { ViewerLocale } from "./i18n.ts";
import { getStrings } from "./i18n.ts";
import {
  buildMockPrivacyDeletionPreview,
  MOCK_PENDING_1_ID,
  MOCK_PENDING_2_ID,
  MOCK_PENDING_3_ID,
  MOCK_PENDING_4_ID,
  MOCK_PENDING_5_ID,
  MOCK_PENDING_7_ID,
  MOCK_PENDING_DETAILS,
  MOCK_PENDING_ITEMS,
  MOCK_SLOTS,
  MOCK_SOURCE_BULK_ID,
} from "./mock/browsing-fixtures.ts";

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
  for (const m of match[1].matchAll(/(--ssui-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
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
  let ArtifactStyleMenu: ComponentType<{
    readonly style: ArtifactStyle;
    readonly open: boolean;
    readonly locale: ViewerLocale;
    readonly onOpenChange: (open: boolean) => void;
    readonly onSelect: (style: ArtifactStyle) => void;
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
  let PendingListRow: ComponentType<{
    readonly item: PendingListItem;
    readonly locale: ViewerLocale;
    readonly onOpenItem: (itemId: string) => void;
  }>;
  let PendingDetailContent: ComponentType<{
    readonly detail: PendingDetailResult;
    readonly sessionMode: "local" | "server";
    readonly locale: ViewerLocale;
    readonly nowMs: number;
    readonly selectedCandidate: number | undefined;
    readonly note: string;
    readonly submitting: boolean;
    readonly copiedCommand: string | null;
    readonly mismatchNotice?: boolean;
    readonly reviewAcknowledged?: boolean;
    readonly rejectedDecisions?: ReadonlySet<string> | undefined;
    readonly onToggleReviewAck?: ((checked: boolean) => void) | undefined;
    readonly onSelectCandidate: (index: number) => void;
    readonly onNoteChange: (value: string) => void;
    readonly onSubmitDecision: (decision: Decision) => void;
    readonly onCopyCommand: (cmd: string) => void;
    readonly onOpenPendingItem: (itemId: string) => void;
  }>;
  let PrivacyDeletionPreviewBody: ComponentType<{
    readonly sources: readonly SourceId[];
    readonly preview: DeletionPreviewResult;
    readonly locale: ViewerLocale;
    readonly nowMs: number;
    readonly visibleRowLimit?: number;
    readonly onShowMoreRows?: (() => void) | undefined;
    readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
  }>;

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
      ArtifactStyleMenu: typeof ArtifactStyleMenu;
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
    const pendingListMod = (await server.ssrLoadModule("/src/components/PendingListPage.tsx")) as {
      PendingListRow: typeof PendingListRow;
    };
    const pendingDetailMod = (await server.ssrLoadModule(
      "/src/components/PendingDetailPage.tsx",
    )) as {
      PendingDetailContent: typeof PendingDetailContent;
    };
    const privacyDelMod = (await server.ssrLoadModule(
      "/src/components/PrivacyDeletionModal.tsx",
    )) as {
      PrivacyDeletionPreviewBody: typeof PrivacyDeletionPreviewBody;
    };
    AsciiAmbientCanvas = asciiMod.AsciiAmbientCanvas;
    ArtifactDetailTitleBlock = detailMod.ArtifactDetailTitleBlock;
    ArtifactStyleMenu = detailMod.ArtifactStyleMenu;
    ArtifactBlocks = blocksMod.ArtifactBlocks;
    NotFoundView = notFoundMod.NotFoundView;
    TopBar = topBarMod.TopBar;
    MarksBadges = marksMod.MarksBadges;
    ActivityBanner = activityMod.ActivityBanner;
    TimelineEntryCard = rowDetailMod.TimelineEntryCard;
    filterableFieldsForTable = recordsTabMod.filterableFieldsForTable;
    PendingListRow = pendingListMod.PendingListRow;
    PendingDetailContent = pendingDetailMod.PendingDetailContent;
    PrivacyDeletionPreviewBody = privacyDelMod.PrivacyDeletionPreviewBody;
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

  it("renders ArtifactStyleMenu with all 4 styles, radio roles, localized copy, and zero inline styles", () => {
    const enHtml = renderToStaticMarkup(
      createElement(ArtifactStyleMenu, {
        style: "montra",
        open: true,
        locale: "en",
        onOpenChange: () => {},
        onSelect: () => {},
      }),
    );
    expect(enHtml).toContain('role="menu"');
    expect(enHtml.match(/role="menuitemradio"/g)).toHaveLength(4);
    expect(enHtml).toContain("Default");
    expect(enHtml).toContain("Montra");
    expect(enHtml).toContain("Keepsake Stub");
    expect(enHtml).toContain("Neo-Brutalist");
    expect(enHtml).toContain('aria-checked="true"');
    expect(enHtml).not.toContain("style=");

    const zhHtml = renderToStaticMarkup(
      createElement(ArtifactStyleMenu, {
        style: "stub",
        open: true,
        locale: "zh-CN",
        onOpenChange: () => {},
        onSelect: () => {},
      }),
    );
    expect(zhHtml).toContain("页面风格");
    expect(zhHtml).toContain("默认风格");
    expect(zhHtml).toContain("触感卡片");
    expect(zhHtml).toContain("典藏票根");
    expect(zhHtml).toContain("青绿粗野");
    expect(zhHtml).not.toContain("style=");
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

  it("shows no text about how the viewer is being built", () => {
    const texts = (["en", "zh-CN"] as const).flatMap((l) =>
      Object.values(getStrings(l)).filter((v): v is string => typeof v === "string"),
    );
    expect(texts.length).toBeGreaterThan(200);
    expect(
      texts.filter((t) => /#\d{2,}|\bPRs?\b|follow-up|TODO|即将接入|后续阶段/.test(t)),
    ).toEqual([]);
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

  it("says on a timeline entry whether the record was revoked or restored", () => {
    const card = (star: TimelineEntry["fields"]["*"], locale: ViewerLocale) =>
      renderToStaticMarkup(
        createElement(TimelineEntryCard, {
          entry: {
            seq: 14,
            recorded_at: "2026-12-14T08:00:00Z",
            actor: { kind: "user", id: "u_1", name: "alex" },
            intent: "revoke",
            via: { undo: 12 },
            fields: { "*": star },
          } as TimelineEntry,
          fieldMap: new Map(),
          timeZone: "UTC",
          locale,
          onInspectSeq: () => {},
          onOpenSource: () => {},
        }),
      );
    const name = (html: string) => /class="wv-field-display">([^<]*)</.exec(html)?.[1];
    expect(name(card({ result: "applied", exists: true }, "en"))).toBe("Restored");
    expect(name(card({ result: "applied", exists: false }, "en"))).toBe("Revoked");
    expect(name(card({ result: "applied", exists: true }, "zh-CN"))).toBe("恢复");
    expect(name(card({ result: "applied", exists: false }, "zh-CN"))).toBe("撤销");
    // A server that does not say which.
    expect(name(card({ result: "applied" }, "en"))).toBe("Whether it exists");
  });

  it("omits valid_from and valid_to from TableRecordsTab filter options on state tables", () => {
    const stateTable = MOCK_SLOTS.flatMap((slot) => slot.tables).find(
      (t) => t.table === "monthly_budgets",
    );
    expect(stateTable?.time?.type).toBe("state");
    if (stateTable === undefined) return;

    const filterFields = filterableFieldsForTable(stateTable, "en");
    const names = filterFields.map((f) => f.name);
    expect(names).toEqual(stateTable.fields.map((f) => f.name));
    expect(names).not.toContain("valid_from");
    expect(names).not.toContain("valid_to");
  });

  it("renders PendingListRow with value-free summary only, no resolve buttons, and zero inline styles", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      for (const item of MOCK_PENDING_ITEMS) {
        const html = renderToStaticMarkup(
          createElement(PendingListRow, { item, locale, onOpenItem: () => {} }),
        );
        expect(html).toContain(`href="/pending/${item.id}"`);
        expect(html).not.toContain("<button");
        expect(html).not.toContain("style=");
      }
    }
    const delItem = MOCK_PENDING_ITEMS.find((i) => i.id === MOCK_PENDING_4_ID);
    if (delItem === undefined) throw new Error("missing mock deletion list item");
    const delSummaryHtml = renderToStaticMarkup(
      createElement(PendingListRow, {
        item: delItem,
        locale: "en",
        onOpenItem: () => {},
      }),
    );
    expect(delSummaryHtml).toContain("1 source(s)");
    expect(delSummaryHtml).toContain("54 row(s)");
    expect(delSummaryHtml).not.toContain("18.50");
  });

  it("renders PendingDetailContent for user_session_only (server vs local), SchemaChange.from, blocked, and deletion grace states with zero inline styles", () => {
    const baseProps = {
      nowMs: Date.parse("2026-12-22T08:00:00.000Z"),
      selectedCandidate: 0,
      note: "",
      submitting: false,
      copiedCommand: null,
      onSelectCandidate: () => {},
      onNoteChange: () => {},
      onSubmitDecision: () => {},
      onCopyCommand: () => {},
      onOpenPendingItem: () => {},
    };

    const mustDetail = (id: string): PendingDetailResult => {
      const found = MOCK_PENDING_DETAILS[id];
      if (found === undefined) throw new Error(`missing mock pending detail ${id}`);
      return found;
    };

    // user_session_only in server mode: links to confirm_url, never renders a Confirm button.
    const userOnlyDetail = mustDetail(MOCK_PENDING_2_ID);
    const serverHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: userOnlyDetail,
        sessionMode: "server",
        locale: "en",
      }),
    );
    expect(serverHtml).toContain("https://service.saveslot.example/oauth/confirm/mock_tok_2222");
    expect(serverHtml).toContain("Open confirmation page");
    expect(serverHtml).toContain(">Reject<");
    expect(serverHtml).not.toContain(">Confirm<");
    expect(serverHtml).not.toContain("style=");

    // user_session_only in local mode: renders exact CLI command, no confirm_url, no Confirm button.
    const { confirm_url: _omittedConfirmUrl, ...localUserOnlyDetail } = userOnlyDetail;
    const localHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: localUserOnlyDetail,
        sessionMode: "local",
        locale: "zh-CN",
      }),
    );
    expect(localHtml).toContain(`saveslot pending resolve ${MOCK_PENDING_2_ID} confirm`);
    expect(localHtml).not.toContain("Open confirmation page");
    expect(localHtml).not.toContain(">确认生效<");
    expect(localHtml).not.toContain("style=");

    // SchemaChange.from rename rendering (EN + zh-CN).
    const schemaDetail = mustDetail(MOCK_PENDING_5_ID);
    const schemaEn = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: schemaDetail,
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(schemaEn).toContain("Renamed from: memo");
    expect(schemaEn).toContain("Destructive");
    expect(schemaEn).not.toContain("style=");

    const schemaZh = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: schemaDetail,
        sessionMode: "local",
        locale: "zh-CN",
      }),
    );
    expect(schemaZh).toContain("原名称：memo");
    expect(schemaZh).not.toContain("style=");

    // Conflict with candidates & revert list.
    const conflictHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: mustDetail(MOCK_PENDING_1_ID),
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(conflictHtml).toContain("Take selected candidate");
    expect(conflictHtml).toContain("Revert to previous");
    expect(conflictHtml).not.toContain("style=");

    // Blocked item links to blocking deletion and shows no resolve buttons.
    const blockedHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: mustDetail(MOCK_PENDING_3_ID),
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(blockedHtml).toContain(`href="/pending/${MOCK_PENDING_4_ID}"`);
    expect(blockedHtml).toContain("No decisions can be submitted");
    expect(blockedHtml).not.toContain("style=");

    // A draft a pending deletion holds up: why, the deletion, and Reject alone.
    const draftHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: {
          ...mustDetail(MOCK_PENDING_5_ID),
          decisions: ["reject"],
          blocked: {
            reason: "pending_deletion",
            deletions: [MOCK_PENDING_4_ID],
            expires_at: "2026-12-28T08:00:00.000Z",
          },
        } as never,
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(draftHtml).toContain(
      "rebuilds, drops or first refers to a table a pending deletion affects",
    );
    expect(draftHtml).toContain(`href="/pending/${MOCK_PENDING_4_ID}"`);
    expect(draftHtml).not.toContain("No decisions can be submitted");

    // A draft that ends deleting by source of what a table holds: said before the confirmation.
    const plain = mustDetail(MOCK_PENDING_5_ID) as Extract<
      PendingDetailResult,
      { type: "schema_change" }
    >;
    const lostHtml = (impact: typeof plain.impact) =>
      renderToStaticMarkup(
        createElement(PendingDetailContent, {
          ...baseProps,
          detail: { ...plain, impact },
          sessionMode: "local",
          locale: "en",
        }),
      );
    expect(lostHtml({ ...plain.impact, source_deletion_lost: ["ledger.expenses"] })).toContain(
      "Once confirmed, a source that recorded something in ledger.expenses until then can no longer be deleted, with anything it recorded in other tables",
    );
    expect(lostHtml(plain.impact)).not.toContain("can no longer be deleted");

    // Deletion in grace period shows live countdown + 50/54 truncation + Cancel button.
    const delOpenHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: mustDetail(MOCK_PENDING_4_ID),
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(delOpenHtml).toContain("6d 0h 00m 00s");
    expect(delOpenHtml).toContain("Showing first 50 of 54");
    expect(delOpenHtml).toContain(">Cancel deletion<");
    expect(delOpenHtml).not.toContain("style=");

    // The deletions to cancel before it: linked, in the order given; none said without them.
    const first = [`pi_${"C".repeat(16)}`, `pi_${"B".repeat(16)}`] as const;
    const orderHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: {
          ...mustDetail(MOCK_PENDING_4_ID),
          cancel_first: first.map((deletion) => ({
            deletion,
            expires_at: "2026-12-28T09:00:00.000Z",
          })),
        } as PendingDetailResult,
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(orderHtml).toContain("may leave them impossible to cancel");
    expect(orderHtml).toContain(`href="/pending/${first[0]}"`);
    expect(orderHtml.indexOf(first[0])).toBeLessThan(orderHtml.indexOf(first[1]));
    expect(orderHtml).toContain("· due ");
    expect(orderHtml).not.toContain("style=");
    expect(delOpenHtml).not.toContain("may leave them impossible to cancel");

    // Deletion stays cancellable even when the local computer clock is past expires_at (server decides).
    const delClockAheadHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        nowMs: Date.parse("2026-12-28T08:00:01.000Z"),
        detail: mustDetail(MOCK_PENDING_4_ID),
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(delClockAheadHtml).toContain("Grace period ended");
    expect(delClockAheadHtml).toContain(">Cancel deletion<");
    expect(delClockAheadHtml).not.toContain("style=");

    // Server-reported overdue deletion shows overdue banner (without internal jargon) and hides Cancel button.
    const delOverdueHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: mustDetail(MOCK_PENDING_7_ID),
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(delOverdueHtml).toContain("awaiting permanent removal");
    expect(delOverdueHtml).not.toContain("physical erasure");
    expect(delOverdueHtml).not.toContain(">Cancel deletion<");
    expect(delOverdueHtml).not.toContain("style=");

    // After a 409 mismatch, inline notice + acknowledgment checkbox appear beside disabled submit buttons.
    const mismatchHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: mustDetail(MOCK_PENDING_1_ID),
        sessionMode: "local",
        locale: "en",
        mismatchNotice: true,
        reviewAcknowledged: false,
      }),
    );
    expect(mismatchHtml).toContain("I have reviewed the updated details");
    expect(mismatchHtml).toContain('type="checkbox"');
    expect(mismatchHtml).toMatch(/<button[^>]*disabled=""[^>]*>Keep effective<\/button>/);

    // Unknown decision from a newer service is rendered as plain text with NO clickable button.
    const unknownDecisionItem: PendingDetailResult = {
      ...mustDetail(MOCK_PENDING_1_ID),
      decisions: ["keep_effective", "future_custom_action"] as Decision[],
    };
    const unknownHtml = renderToStaticMarkup(
      createElement(PendingDetailContent, {
        ...baseProps,
        detail: unknownDecisionItem,
        sessionMode: "local",
        locale: "en",
      }),
    );
    expect(unknownHtml).toContain("future_custom_action");
    expect(unknownHtml).not.toMatch(/<button[^>]*>future_custom_action<\/button>/);
    expect(unknownHtml).toContain(">Keep effective<");
  });

  it("renders PrivacyDeletionPreviewBody with plain-language effects, client-side row cap, Artifacts, and zero inline styles", () => {
    const preview = buildMockPrivacyDeletionPreview([MOCK_SOURCE_BULK_ID], {
      confirm: "dc_mock_bulk",
      mode: "local",
    });
    const enHtml = renderToStaticMarkup(
      createElement(PrivacyDeletionPreviewBody, {
        sources: [MOCK_SOURCE_BULK_ID],
        preview,
        locale: "en",
        nowMs: Date.parse("2026-12-22T08:00:00.000Z"),
        visibleRowLimit: 50,
        onShowMoreRows: () => {},
      }),
    );
    expect(enHtml).toContain("7d 0h 00m 00s");
    expect(enHtml).toContain("Showing first 50 of 64");
    expect(enHtml).toContain("Show more rows (14 remaining)");
    expect(enHtml).toContain("Monthly Spending");
    expect(enHtml).toContain("Whole-slot deletion is not available");
    // Plain-language impact sections (`now_removes_others`, `now_effective`, `now_awaiting`, `group_keys_cleared`).
    expect(enHtml).toContain("Removes data written by other writers");
    expect(enHtml).toContain("Health sync connector");
    expect(enHtml).toContain("Periods an earlier conflict decision will cover");
    expect(enHtml).toContain("amount: 2500 → 1000");
    expect(enHtml).toContain("Pending writes that will now take effect");
    expect(enHtml).toContain("Writes needing confirmation after deletion");
    expect(enHtml).toContain("Derived summary groups cleared");
    expect(enHtml).toContain("ledger.monthly_summary: 3 group(s) cleared");
    // Reader-friendly row result labels & zero internal jargon.
    expect(enHtml).toContain("Time ranges adjusted");
    expect(enHtml).toContain("Row deleted");
    expect(enHtml).not.toContain(">resegmented<");
    expect(enHtml).not.toContain("physical erasure");
    expect(enHtml).not.toContain("confirmation handle");
    expect(enHtml).not.toContain("now_effective:");
    expect(enHtml).not.toContain("now_awaiting:");
    expect(enHtml).not.toContain("style=");

    const zhHtml = renderToStaticMarkup(
      createElement(PrivacyDeletionPreviewBody, {
        sources: [MOCK_SOURCE_BULK_ID],
        preview,
        locale: "zh-CN",
        nowMs: Date.parse("2026-12-22T08:00:00.000Z"),
        visibleRowLimit: 50,
        onShowMoreRows: () => {},
      }),
    );
    expect(zhHtml).toContain("7天 0小时 00分 00秒");
    expect(zhHtml).toContain("仅显示前 50 条（共 64 条）");
    expect(zhHtml).toContain("将移除其他写者写入的数据");
    expect(zhHtml).toContain("将清空的派生汇总分组");
    expect(zhHtml).not.toContain("style=");
  });
});

describe("WCAG AA small-text contrast tokens (>= 4.5:1)", () => {
  const tokensCss = readFileSync(join(HERE, "../../ui/src/styles/tokens.css"), "utf8");
  const lightVars = parseThemeVars(tokensCss, /:root,\s*\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  const darkVars = parseThemeVars(tokensCss, /\[data-theme="dark"\]\s*\{([\s\S]*?)\}/);

  const textTokenKeys = [
    "--ssui-ink",
    "--ssui-ink-2",
    "--ssui-ink-3",
    "--ssui-ink-4",
    "--ssui-flat",
    "--ssui-good",
    "--ssui-bad",
    "--ssui-warn",
    "--ssui-amber-ink",
  ] as const;

  it("keeps all light-theme small text tokens >= 4.5:1 across paper, row, mist, well, and badge surfaces", () => {
    const surfaces: Record<string, [number, number, number]> = {
      card: parseHex(lightVars["--ssui-card"] ?? "#ffffff"),
      bg: parseHex(lightVars["--ssui-bg"] ?? "#fafaf8"),
      inner: parseHex(lightVars["--ssui-inner"] ?? "#f8f7f5"),
      row: parseHex(lightVars["--ssui-row"] ?? "#f6f5f2"),
      rowHover: parseHex(lightVars["--ssui-row-hover"] ?? "#f3f2ee"),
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
      bg: parseHex(darkVars["--ssui-bg"] ?? "#060708"),
      card: parseHex(darkVars["--ssui-card"] ?? "#0b0c0e"),
      inner: parseHex(darkVars["--ssui-inner"] ?? "#101215"),
      rowHover: parseHex(darkVars["--ssui-row-hover"] ?? "#101215"),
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

  it("keeps Montra, Keepsake Stub, and Neo-Brutalist small text tokens >= 4.5:1 in both light and dark modes", () => {
    const montraLight = parseThemeVars(
      tokensCss,
      /\[data-artifact-style="montra"\]\s*\{([\s\S]*?)\}/,
    );
    const montraDark = parseThemeVars(
      tokensCss,
      /\[data-theme="dark"\]\[data-artifact-style="montra"\],\s*\[data-theme="dark"\] \[data-artifact-style="montra"\]\s*\{([\s\S]*?)\}/,
    );
    const stubLight = parseThemeVars(tokensCss, /\[data-artifact-style="stub"\]\s*\{([\s\S]*?)\}/);
    const stubDark = parseThemeVars(
      tokensCss,
      /\[data-theme="dark"\]\[data-artifact-style="stub"\],\s*\[data-theme="dark"\] \[data-artifact-style="stub"\]\s*\{([\s\S]*?)\}/,
    );
    const brutalLight = parseThemeVars(
      tokensCss,
      /\[data-artifact-style="brutalist"\]\s*\{([\s\S]*?)\}/,
    );
    const brutalDark = parseThemeVars(
      tokensCss,
      /\[data-theme="dark"\]\[data-artifact-style="brutalist"\],\s*\[data-theme="dark"\] \[data-artifact-style="brutalist"\]\s*\{([\s\S]*?)\}/,
    );

    const cases: Array<{
      readonly name: string;
      readonly style: ArtifactStyle;
      readonly mode: ThemeMode;
      readonly vars: Record<string, string>;
      readonly surfaces: Record<string, [number, number, number]>;
    }> = [
      {
        name: "montra-light",
        style: "montra",
        mode: "light",
        vars: montraLight,
        surfaces: {
          card: parseHex(montraLight["--ssui-card"] ?? "#ffffff"),
          bg: parseHex(montraLight["--ssui-bg"] ?? "#f6f6f7"),
          row: parseHex(montraLight["--ssui-row"] ?? "#f8f8fa"),
          well: parseHex(montraLight["--ssui-well"] ?? "#f1f2f5"),
        },
      },
      {
        name: "montra-dark",
        style: "montra",
        mode: "dark",
        vars: montraDark,
        surfaces: {
          bg: parseHex(montraDark["--ssui-bg"] ?? "#0b0c0e"),
          card: parseHex(montraDark["--ssui-card"] ?? "#131418"),
          row: parseHex(montraDark["--ssui-row"] ?? "#17191e"),
          well: parseHex(montraDark["--ssui-well"] ?? "#1c1e24"),
        },
      },
      {
        name: "stub-light",
        style: "stub",
        mode: "light",
        vars: stubLight,
        surfaces: {
          bg: parseHex(stubLight["--ssui-bg"] ?? "#f1ebe0"),
          card: parseHex(stubLight["--ssui-card"] ?? "#faf6ee"),
          row: parseHex(stubLight["--ssui-row"] ?? "#f3ede1"),
          well: parseHex(stubLight["--ssui-well"] ?? "#e7dfd0"),
        },
      },
      {
        name: "stub-dark",
        style: "stub",
        mode: "dark",
        vars: stubDark,
        surfaces: {
          bg: parseHex(stubDark["--ssui-bg"] ?? "#171512"),
          card: parseHex(stubDark["--ssui-card"] ?? "#211e1a"),
          row: parseHex(stubDark["--ssui-row"] ?? "#28241f"),
          well: parseHex(stubDark["--ssui-well"] ?? "#322d27"),
        },
      },
      {
        name: "brutalist-light",
        style: "brutalist",
        mode: "light",
        vars: brutalLight,
        surfaces: {
          bg: parseHex(brutalLight["--ssui-bg"] ?? "#5eead4"),
          card: parseHex(brutalLight["--ssui-card"] ?? "#f8faf5"),
          row: parseHex(brutalLight["--ssui-row"] ?? "#ecfdf5"),
          well: parseHex(brutalLight["--ssui-well"] ?? "#d1fae5"),
        },
      },
      {
        name: "brutalist-dark",
        style: "brutalist",
        mode: "dark",
        vars: brutalDark,
        surfaces: {
          bg: parseHex(brutalDark["--ssui-bg"] ?? "#071a17"),
          card: parseHex(brutalDark["--ssui-card"] ?? "#0f2421"),
          row: parseHex(brutalDark["--ssui-row"] ?? "#132c28"),
          well: parseHex(brutalDark["--ssui-well"] ?? "#1a3a34"),
        },
      },
    ];

    for (const c of cases) {
      for (const key of textTokenKeys) {
        const hex = c.vars[key];
        expect(hex, `missing ${c.name} token ${key}`).toBeDefined();
        const fg = parseHex(hex ?? "#000000");
        for (const [surfaceName, bg] of Object.entries(c.surfaces)) {
          expect(
            contrastRatio(fg, bg),
            `${c.name} ${key} (${hex}) on ${surfaceName}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      const chartText = (buildEChartsTheme(c.mode, c.style)["textStyle"] as { color: string })
        .color;
      expect(
        contrastRatio(parseHex(chartText), c.surfaces["card"] ?? [255, 255, 255]),
        `${c.name} chart text (${chartText}) on card`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
