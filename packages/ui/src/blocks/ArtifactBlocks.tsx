// Artifact block renderer entry component (docs/spec/12-artifacts/02-blocks.md).
// Renders all 16 block types + graceful fallback for unknown future block types.
// ECharts 6 (`ChartBlocks.tsx`) is loaded lazily via dynamic `import()` so the Artifact list
// and chart-free Artifacts keep a small initial bundle.

import type { Block as KnownBlock } from "@fluxvita/saveslot-artifact";
import {
  Component,
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  deviceTimeZone,
  formatInstantFull,
  formatInstantShort,
  formatValue,
  formatValueParts,
  getStrings,
  hoverText,
  knownTimeZone,
  labelText,
  normalizeLocale,
  otherTimeZone,
  type ShownColumn,
  type ViewerLocale,
} from "../i18n.ts";
import {
  Arrivals,
  ArrivedBy,
  ArrivedText,
  type Shown,
  useShown,
  useTextArrival,
  ValueTint,
} from "./ArrivalMarks.tsx";
import { shownColumns } from "./arrival.ts";
import type { ThemeMode } from "./chart-theme.ts";
import {
  BoardBlockView,
  CalendarBlockView,
  CardsBlockView,
  GoalsBlockView,
  ListBlockView,
  SpansBlockView,
  TableBlockView,
  TimelineBlockView,
} from "./DataBlocks.tsx";
import { minus } from "./goal-progress.ts";
import { KpiValue } from "./KpiValue.tsx";
import { FunnelBlockView, HbarBlockView } from "./NativeChartBlocks.tsx";
import { Opened, type OpenedBlocks, useOpened } from "./opened.ts";
import type { ShownEvaluation } from "./outcome.ts";
import {
  extractReferencedQueries,
  hasResponseSizeTruncation,
  interpolateText,
  MarksBanner,
  mergeQueryMarks,
  outcomeToObjects,
  ResponseSizeNotice,
  StateBox,
} from "./StateParts.tsx";
import { isKnownBlock, KNOWN_BLOCK_TYPES, specTooNew, unknownDrawing } from "./spec-guards.ts";

const LazyEChartsBlockView = lazy(() => import("./ChartBlocks.tsx"));

/**
 * Keeps a chart that fails to its own card: its chunk may not load (a connection cut, or a page
 * still open after an upgrade took the file away), and without this React would take down the whole
 * page, the host's included. React keeps a chunk's failure, so only loading the page again helps.
 */
class ChartBoundary extends Component<
  { readonly locale: ViewerLocale; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <StateBox status="chart_not_loaded" locale={this.props.locale} />
    ) : (
      this.props.children
    );
  }
}

type Cell = string | number | boolean | null | undefined;

interface UnknownBlockShape {
  readonly id: string;
  readonly type: string;
  readonly width?: string | undefined;
  readonly title?: string | undefined;
  readonly note?: string | undefined;
  readonly hidden?: boolean | undefined;
  /** Its type is known, an enumeration deciding its drawing is not. */
  readonly newer: boolean;
}

type RenderableBlock =
  | { readonly known: true; readonly block: KnownBlock }
  | { readonly known: false; readonly block: UnknownBlockShape };

/** The provider can apply a shorter range than the dates shown on the page. */
function LinkedCoverage({
  queries,
  evaluation,
  locale,
}: {
  readonly queries: readonly string[];
  readonly evaluation: ShownEvaluation;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const zone = knownTimeZone(evaluation.timezone);
  const labels = new Set<string>();
  for (const name of queries) {
    const outcome = evaluation.queries[name];
    if (outcome?.status !== "ok") continue;
    for (const read of "linked" in outcome ? (outcome.linked ?? []) : []) {
      const parts: string[] = [read.table];
      if (read.range) {
        const { from, to } = read.range;
        const hours = read.default_window_hours;
        parts.push(
          hours === undefined
            ? s.linkedRange
            : hours % 24 === 0
              ? `${s.linkedDefault} ${s.daysDuration(hours / 24)}`
              : s.linkedDefault,
        );
        const compact = (value: string) =>
          zone !== undefined
            ? formatInstantShort(value, locale, { includeYear: true, timeZone: zone })
            : value.replace("T", " ").replace(/(:00)?\.000Z$/, "Z");
        parts.push(to === undefined ? compact(from) : `${compact(from)} → ${compact(to)}`);
      }
      if (read.filtered?.length) parts.push(`${s.linkedFiltered} ${read.filtered.length}`);
      if (parts.length > 1) labels.add(parts.join(" · "));
    }
  }
  return [...labels].map((label) => (
    <div className="ss-marks-row" key={label}>
      {label}
    </div>
  ));
}

function widthClass(w?: string): string {
  if (w === "two_thirds") return "c-8";
  if (w === "half") return "c-6";
  if (w === "third") return "c-4";
  return "c-12";
}

function parseRenderableBlocks(rawBlocks: readonly unknown[]): RenderableBlock[] {
  const out: RenderableBlock[] = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const raw = rawBlocks[i];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    if (isKnownBlock(raw) && unknownDrawing(raw) === undefined) {
      out.push({ known: true, block: raw });
      continue;
    }
    const obj = raw as Record<string, unknown>;
    const id = typeof obj["id"] === "string" ? obj["id"] : `block_${i}`;
    const type = typeof obj["type"] === "string" ? obj["type"] : "unknown";
    const width = typeof obj["width"] === "string" ? obj["width"] : undefined;
    const title = typeof obj["title"] === "string" ? obj["title"] : undefined;
    const note = typeof obj["note"] === "string" ? obj["note"] : undefined;
    const hidden = obj["hidden"] === true;
    // A type it knows with a value it does not: "Update required"; a type it does not know: named.
    const newer = KNOWN_BLOCK_TYPES.has(type);
    out.push({ known: false, block: { id, type, width, title, note, hidden, newer } });
  }
  return out;
}

function InsightBlockCard({
  id,
  title,
  body,
  basedOn,
  writtenAt,
  stale,
  refQueries,
  note,
  widthCls,
  evaluation,
  locale,
  onOpenPendingItem,
}: {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly basedOn: readonly string[];
  readonly writtenAt: string | undefined;
  readonly stale: boolean;
  readonly refQueries: readonly string[];
  readonly note: string | undefined;
  readonly widthCls: string;
  readonly evaluation: ShownEvaluation;
  readonly locale: ViewerLocale;
  readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
}) {
  const s = getStrings(locale);
  const bodyRef = useRef<HTMLDivElement>(null);
  useTextArrival(bodyRef, body);
  const [expanded, setExpanded] = useOpened(id);
  const [canExpand, setCanExpand] = useState(false);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el === null || expanded) return;
    if (body.length === 0) {
      setCanExpand(false);
      return;
    }
    const measure = () => {
      setCanExpand(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [body, expanded]);

  return (
    <section className={`ss-card ss-insight-card ${widthCls}`}>
      <i className="ss-eng-tk is-tl" aria-hidden="true" />
      <i className="ss-eng-tk is-br" aria-hidden="true" />
      <div className="ss-card-head ss-insight-head">
        <h3 className="ss-card-title ss-insight-heading">
          <span className="ss-insight-dot" aria-hidden="true" />
          <span>{title}</span>
        </h3>
        <div className="ss-insight-head-right">
          {stale && <span className="ss-insight-stale">{s.staleShort}</span>}
          <span className="ss-insight-meta num">
            <span
              title={writtenAt !== undefined ? formatInstantFull(writtenAt, locale) : undefined}
            >
              {writtenAt !== undefined
                ? s.writtenAt(formatInstantShort(writtenAt, locale))
                : s.agentInsight}
            </span>
            {basedOn.length > 0 && <span>· {s.basedOn([...basedOn])}</span>}
          </span>
          {(canExpand || expanded) && (
            <button
              type="button"
              className="ss-fold-btn ss-insight-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? s.collapseInsight : s.expandInsight}
            </button>
          )}
        </div>
      </div>
      <div
        ref={bodyRef}
        className={`ss-text-body ss-insight-body ${expanded ? "is-expanded" : ""}`}
      >
        {body}
        <ValueTint of={body} />
      </div>
      <MarksBanner
        marks={mergeQueryMarks(refQueries, evaluation)}
        locale={locale}
        onOpenPendingItem={onOpenPendingItem}
      />
      <LinkedCoverage queries={refQueries} evaluation={evaluation} locale={locale} />
      <ResponseSizeNotice
        show={hasResponseSizeTruncation(refQueries, evaluation)}
        locale={locale}
      />
      {note !== undefined && note !== "" && <div className="ss-note-foot">{note}</div>}
    </section>
  );
}

/** Text with values of the result in it. */
function BodyText({ text }: { readonly text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useTextArrival(ref, text);
  return (
    <div ref={ref} className="ss-text-body">
      {text}
      <ValueTint of={text} />
    </div>
  );
}

/** By how much a number changed, with its sign; `undefined` for a column that holds no numbers. */
function difference(col: ShownColumn | undefined, locale: ViewerLocale) {
  return (before: Cell, after: Cell): string | undefined => {
    if (col?.type !== "integer" && col?.type !== "decimal" && col?.type !== "quantity") return;
    if (before === null || before === undefined || after === null || after === undefined) return;
    const by = minus(String(after), String(before));
    if (!Number.isFinite(Number(by)) || Number(by) === 0) return;
    const sign = by.startsWith("-") ? "−" : "+";
    return `${sign}${formatValue(by.replace("-", ""), col, { compact: false, locale })}`;
  };
}

/** How many of the blocks shown have a column that changed. */
const blocksChanged = (blocks: readonly RenderableBlock[], changed: ReadonlySet<string>): number =>
  blocks.filter(({ known, block }) => known && shownColumns(block).some((c) => changed.has(c)))
    .length;

interface BlocksProps {
  readonly rawBlocks: readonly unknown[];
  readonly evaluation: ShownEvaluation;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
  /** The Spec's `spec_version`: newer than these components draw, and only "Update required" shows. */
  readonly specVersion?: unknown;
  /** A pending item to open, from a block's data marks; without it, the marks' item IDs are text. */
  readonly onOpenPendingItem?: ((itemId: string) => void) | undefined;
}

export function ArtifactBlocks({
  openedAtFirst,
  onOpenedChange,
  ...blocks
}: BlocksProps & {
  /** The IDs of the blocks shown opened when first drawn (all rows, the whole text), as told before. */
  readonly openedAtFirst?: readonly string[] | undefined;
  /** The IDs of the blocks the person has opened, when they change. */
  readonly onOpenedChange?: ((ids: readonly string[]) => void) | undefined;
}) {
  const told = useRef(onOpenedChange);
  useLayoutEffect(() => {
    told.current = onOpenedChange;
  });
  const [opened] = useState((): OpenedBlocks => {
    const before = new Set(openedAtFirst);
    const now = new Set<string>();
    return {
      at: (id) => before.has(id),
      tell: (id, isOpen) => {
        if (isOpen) now.add(id);
        else {
          now.delete(id);
          before.delete(id);
        }
        told.current?.([...now]);
      },
    };
  });
  return (
    <Opened value={opened}>
      <ArrivingBlocks {...blocks} />
    </Opened>
  );
}

function ArrivingBlocks(props: BlocksProps) {
  const locale = normalizeLocale(props.locale);
  const shown = useShown(props.evaluation, props.rawBlocks);
  if (specTooNew({ spec_version: props.specVersion }))
    return <div className="ss-empty-compact">{getStrings(locale).updateRequired}</div>;
  return <Blocks {...props} locale={locale} shown={shown} />;
}

function Blocks({
  rawBlocks,
  shown,
  mode,
  locale,
  onOpenPendingItem,
}: Omit<BlocksProps, "evaluation"> & { readonly shown: Shown }) {
  const { evaluation } = shown;
  const s = getStrings(locale);
  const blocks = parseRenderableBlocks(rawBlocks).filter((entry) => entry.block.hidden !== true);

  const changed = blocksChanged(blocks, shown.changed);
  const zone = otherTimeZone(evaluation.timezone);

  return (
    <Arrivals shown={shown} told={changed > 0 ? s.blocksChanged(changed) : ""}>
      <div className="ss-bento">
        {zone !== undefined && blocks.length > 0 && (
          <p className="ss-zone-note c-12">{s.timesInZones(zone, deviceTimeZone())}</p>
        )}
        {blocks.map((entry) => {
          if (!entry.known) {
            const ub = entry.block;
            const wCls = widthClass(ub.width);
            return (
              <section key={ub.id} className={`ss-card ${wCls}`}>
                {ub.title !== undefined && ub.title !== "" && (
                  <div className="ss-card-head">
                    <h3 className="ss-card-title">{ub.title}</h3>
                  </div>
                )}
                <div className="ss-card-body">
                  <div className="ss-empty-compact">
                    {ub.newer ? s.updateRequired : s.unknownBlock(ub.type)}
                  </div>
                </div>
                {ub.note !== undefined && ub.note !== "" && (
                  <div className="ss-note-foot">{ub.note}</div>
                )}
              </section>
            );
          }

          const b = entry.block;
          const wCls = widthClass(b.width);

          if (b.type === "section") {
            const hasTitle = b.title !== undefined && b.title !== "";
            const hasNote = b.note !== undefined && b.note !== "";
            return (
              <div key={b.id} className={`ss-section-head ${wCls}`}>
                {hasTitle && <h2>{b.title}</h2>}
                {hasNote && <span className="ss-note-foot ss-note-foot-flush">{b.note}</span>}
              </div>
            );
          }

          if (b.type === "hero") {
            const res =
              b.query !== undefined
                ? outcomeToObjects(
                    evaluation.queries[b.query],
                    s.valueNeedsUpdate,
                    evaluation.timezone,
                  )
                : undefined;
            const row0 = res?.rows[0];
            const valCol = b.value?.column;

            const renderHeroValue = () => {
              if (b.value === undefined) return null;
              if (res === undefined || res.status !== "ok") {
                return (
                  <StateBox status={res?.status ?? "missing"} error={res?.error} locale={locale} />
                );
              }
              if (res.rows.length > 1) {
                return (
                  <StateBox
                    status="failed"
                    error={{ code: "binding_shape", reason: s.scalarMultiRowReason }}
                    locale={locale}
                  />
                );
              }
              if (res.rows.length === 0 || row0 === undefined) {
                return <StateBox status="empty" locale={locale} />;
              }
              const heroRaw = valCol !== undefined ? row0[valCol] : null;
              const isNull = heroRaw === null || heroRaw === undefined;
              const heroCol = valCol !== undefined ? res.colMap.get(valCol) : undefined;
              const partsOf = (raw: Cell) =>
                valCol !== undefined
                  ? formatValueParts(raw, heroCol, locale)
                  : { main: s.noRecords, unit: undefined };
              const { unit } = partsOf(heroRaw);
              return (
                <div className={`ss-kpi-val num ${isNull ? "is-null" : ""}`}>
                  <span className="ss-kpi-num">
                    <ArrivedText raw={heroRaw} format={(raw) => partsOf(raw).main} />
                    {unit !== undefined && <span className="ss-kpi-unit">{unit}</span>}
                    <ValueTint of={heroRaw} />
                  </span>
                </div>
              );
            };

            return (
              <div key={b.id} className={`ss-card ss-hero ${wCls}`}>
                <div className="ss-hero-top">
                  <div>
                    {b.title !== undefined && b.title !== "" && (
                      <h2 className="ss-hero-title">{b.title}</h2>
                    )}
                    {b.note !== undefined && b.note !== "" && (
                      <p className="ss-hero-note">{b.note}</p>
                    )}
                  </div>
                  {b.value !== undefined && (
                    <div className="ss-hero-val">
                      <div className="ss-kpi-top">
                        <div className="ss-kpi-lbl">{b.value.label}</div>
                        {valCol !== undefined && res?.status === "ok" && (
                          <ArrivedBy
                            raw={row0?.[valCol]}
                            by={difference(res.colMap.get(valCol), locale)}
                          />
                        )}
                      </div>
                      {renderHeroValue()}
                    </div>
                  )}
                </div>
                <MarksBanner
                  marks={res?.marks}
                  locale={locale}
                  onOpenPendingItem={onOpenPendingItem}
                />
                <LinkedCoverage
                  queries={b.query === undefined ? [] : [b.query]}
                  evaluation={evaluation}
                  locale={locale}
                />
                <ResponseSizeNotice show={res?.truncatedBy === "response_size"} locale={locale} />
              </div>
            );
          }

          if (b.type === "callout") {
            const refQueries = extractReferencedQueries(b.body);
            return (
              <div key={b.id} className={`ss-callout tone-${b.tone} ${wCls}`}>
                {b.title !== undefined && b.title !== "" && (
                  <div className="ss-callout-title">{b.title}</div>
                )}
                <BodyText text={interpolateText(b.body, evaluation, locale)} />
                <MarksBanner
                  marks={mergeQueryMarks(refQueries, evaluation)}
                  locale={locale}
                  onOpenPendingItem={onOpenPendingItem}
                />
                <LinkedCoverage queries={refQueries} evaluation={evaluation} locale={locale} />
                <ResponseSizeNotice
                  show={hasResponseSizeTruncation(refQueries, evaluation)}
                  locale={locale}
                />
                {b.note !== undefined && b.note !== "" && (
                  <div className="ss-note-foot">{b.note}</div>
                )}
              </div>
            );
          }

          if (b.type === "insight") {
            const meta = evaluation.blocks_meta?.[b.id];
            const bodyQueries = extractReferencedQueries(b.body);
            const refQueries = [...new Set([...b.based_on, ...bodyQueries])];
            return (
              <InsightBlockCard
                key={b.id}
                id={b.id}
                title={b.title !== undefined && b.title !== "" ? b.title : s.insightDefault}
                body={interpolateText(b.body, evaluation, locale)}
                basedOn={b.based_on}
                writtenAt={meta?.written_at}
                stale={meta !== undefined && "stale" in meta && meta.stale === true}
                refQueries={refQueries}
                note={b.note}
                widthCls={wCls}
                evaluation={evaluation}
                locale={locale}
                onOpenPendingItem={onOpenPendingItem}
              />
            );
          }

          if (b.type === "text") {
            const refQueries = extractReferencedQueries(b.body);
            return (
              <section key={b.id} className={`ss-card ss-text-card ${wCls}`}>
                {b.title !== undefined && b.title !== "" && (
                  <div className="ss-card-head">
                    <h3 className="ss-card-title">{b.title}</h3>
                  </div>
                )}
                <BodyText text={interpolateText(b.body, evaluation, locale)} />
                <MarksBanner
                  marks={mergeQueryMarks(refQueries, evaluation)}
                  locale={locale}
                  onOpenPendingItem={onOpenPendingItem}
                />
                <LinkedCoverage queries={refQueries} evaluation={evaluation} locale={locale} />
                <ResponseSizeNotice
                  show={hasResponseSizeTruncation(refQueries, evaluation)}
                  locale={locale}
                />
                {b.note !== undefined && b.note !== "" && (
                  <div className="ss-note-foot">{b.note}</div>
                )}
              </section>
            );
          }

          const res = outcomeToObjects(
            b.query !== undefined ? evaluation.queries[b.query] : undefined,
            s.valueNeedsUpdate,
            evaluation.timezone,
          );

          if (b.type === "stats") {
            const row0 = res.rows[0];
            const hasTitle = b.title !== undefined && b.title !== "";
            const hasNote = b.note !== undefined && b.note !== "";
            return (
              <div key={b.id} className={wCls}>
                {res.status !== "ok" ? (
                  <div className="ss-card">
                    {hasTitle && <h3 className="ss-card-title ss-card-title-gap">{b.title}</h3>}
                    <StateBox status={res.status} error={res.error} locale={locale} />
                    {hasNote && <div className="ss-note-foot">{b.note}</div>}
                  </div>
                ) : res.rows.length > 1 ? (
                  <div className="ss-card">
                    {hasTitle && <h3 className="ss-card-title ss-card-title-gap">{b.title}</h3>}
                    <StateBox
                      status="failed"
                      error={{ code: "binding_shape", reason: s.scalarMultiRowReason }}
                      locale={locale}
                    />
                    {hasNote && <div className="ss-note-foot">{b.note}</div>}
                  </div>
                ) : res.rows.length === 0 || row0 === undefined ? (
                  <div className="ss-card">
                    {hasTitle && <h3 className="ss-card-title ss-card-title-gap">{b.title}</h3>}
                    <StateBox status="empty" locale={locale} />
                    {hasNote && <div className="ss-note-foot">{b.note}</div>}
                  </div>
                ) : (
                  <>
                    {hasTitle && (
                      <div className="ss-stats-head">
                        <h3 className="ss-card-title">{b.title}</h3>
                      </div>
                    )}
                    <div
                      className="ss-stats-grid"
                      style={
                        {
                          "--ssui-stat-cols": Math.min(Math.max(b.items.length, 1), 4),
                        } as CSSProperties
                      }
                    >
                      {b.items.map((it) => {
                        const raw = row0[it.column];
                        const col = res.colMap.get(it.column);
                        const isNull = raw === null || raw === undefined;

                        const deltaRaw =
                          it.delta_column !== undefined ? row0[it.delta_column] : null;
                        const deltaNum =
                          deltaRaw !== null && deltaRaw !== undefined
                            ? Number(deltaRaw)
                            : Number.NaN;
                        const hasDelta = !Number.isNaN(deltaNum);
                        // A polarity it does not know is read as not written (neutral).
                        const polarity =
                          it.polarity === "up_good" || it.polarity === "down_good"
                            ? it.polarity
                            : "neutral";
                        const deltaTone =
                          !hasDelta || deltaNum === 0 || polarity === "neutral"
                            ? "flat"
                            : (deltaNum > 0 && polarity === "up_good") ||
                                (deltaNum < 0 && polarity === "down_good")
                              ? "good"
                              : "bad";
                        const deltaArrow = hasDelta
                          ? deltaNum > 0
                            ? "▲"
                            : deltaNum < 0
                              ? "▼"
                              : "—"
                          : "";
                        const deltaText =
                          hasDelta && it.delta_column !== undefined
                            ? `${deltaArrow} ${formatValue(Math.abs(deltaNum), res.colMap.get(it.delta_column), { locale })}`
                            : null;

                        const targetRaw =
                          it.target_column !== undefined ? row0[it.target_column] : null;
                        const hasTarget = targetRaw !== null && targetRaw !== undefined;
                        const ctxRaw =
                          it.context_column !== undefined ? row0[it.context_column] : null;
                        const ctxCol =
                          it.context_column !== undefined
                            ? res.colMap.get(it.context_column)
                            : undefined;
                        const hasCtx =
                          ctxRaw !== null && ctxRaw !== undefined && String(ctxRaw).trim() !== "";

                        const showFooter = Boolean(deltaText !== null || hasTarget || hasCtx);
                        const parts = formatValueParts(raw, col, locale);
                        const lblStr = it.label;

                        const kpiMain = (
                          <>
                            <div className="ss-kpi-top">
                              <div className="ss-kpi-lbl" title={lblStr}>
                                {lblStr}
                              </div>
                              <ArrivedBy raw={raw} by={difference(col, locale)} />
                            </div>
                            <KpiValue
                              raw={raw}
                              main={parts.main}
                              format={(v) => formatValueParts(v, col, locale).main}
                              unit={parts.unit}
                              isNull={isNull}
                              title={hoverText(raw, col, formatValue(raw, col, { locale }), locale)}
                            />
                          </>
                        );

                        return (
                          <div key={`${it.column}:${it.label}`} className="ss-kpi-card">
                            {kpiMain}
                            {showFooter && (
                              <div className="ss-kpi-foot">
                                {deltaText !== null && (
                                  <span className={`ss-delta ${deltaTone} num`}>{deltaText}</span>
                                )}
                                <span className="ss-kpi-ctx num">
                                  {hasCtx
                                    ? labelText(ctxRaw, ctxCol, "", locale)
                                    : hasTarget && it.target_column !== undefined
                                      ? s.targetPrefix(
                                          formatValue(targetRaw, res.colMap.get(it.target_column), {
                                            locale,
                                          }),
                                        )
                                      : ""}
                                </span>
                                <ValueTint
                                  of={JSON.stringify([
                                    deltaRaw,
                                    hasCtx ? ctxRaw : hasTarget ? targetRaw : null,
                                  ])}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <MarksBanner
                      marks={res.marks}
                      locale={locale}
                      onOpenPendingItem={onOpenPendingItem}
                    />
                    <ResponseSizeNotice
                      show={res.truncatedBy === "response_size"}
                      locale={locale}
                    />
                    {hasNote && <div className="ss-note-foot">{b.note}</div>}
                  </>
                )}
                <LinkedCoverage
                  queries={b.query === undefined ? [] : [b.query]}
                  evaluation={evaluation}
                  locale={locale}
                />
              </div>
            );
          }

          const renderCardBody = () => {
            if (res.status !== "ok") {
              return <StateBox status={res.status} error={res.error} locale={locale} />;
            }
            if (res.rows.length === 0) {
              return <StateBox status="empty" locale={locale} />;
            }
            if (b.type === "chart") {
              if (b.kind === "hbar") {
                return (
                  <HbarBlockView
                    block={b}
                    rows={res.rows}
                    colMap={res.colMap}
                    mode={mode}
                    locale={locale}
                  />
                );
              }
              return (
                <ChartBoundary locale={locale}>
                  <Suspense fallback={<div className="ss-empty-compact">{s.loading}</div>}>
                    <LazyEChartsBlockView
                      block={b}
                      rows={res.rows}
                      colMap={res.colMap}
                      truncated={res.truncated}
                      mode={mode}
                      locale={locale}
                    />
                  </Suspense>
                </ChartBoundary>
              );
            }
            if (b.type === "funnel") {
              return (
                <FunnelBlockView
                  block={b}
                  rows={res.rows}
                  colMap={res.colMap}
                  mode={mode}
                  locale={locale}
                />
              );
            }
            if (b.type === "table") {
              return (
                <TableBlockView
                  block={b}
                  rows={res.rows}
                  colMap={res.colMap}
                  truncated={res.truncated}
                  locale={locale}
                />
              );
            }
            if (b.type === "cards") {
              return (
                <CardsBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />
              );
            }
            if (b.type === "list") {
              return (
                <ListBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />
              );
            }
            if (b.type === "timeline") {
              return (
                <TimelineBlockView
                  block={b}
                  rows={res.rows}
                  colMap={res.colMap}
                  truncated={res.truncated}
                  isFullWidth={wCls === "c-12"}
                  locale={locale}
                />
              );
            }
            if (b.type === "goals") {
              return (
                <GoalsBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />
              );
            }
            if (b.type === "calendar") {
              return (
                <CalendarBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />
              );
            }
            if (b.type === "board") {
              return (
                <BoardBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />
              );
            }
            return (
              <SpansBlockView
                block={b}
                rows={res.rows}
                colMap={res.colMap}
                evaluationAt={evaluation.at}
                {...(evaluation.timezone !== undefined ? { timeZone: evaluation.timezone } : {})}
                mode={mode}
                locale={locale}
              />
            );
          };

          const hasTitle = b.title !== undefined && b.title !== "";
          return (
            <section key={b.id} className={`ss-card ${wCls}`}>
              {(hasTitle || res.truncated) && (
                <div className={`ss-card-head ${!hasTitle ? "ss-card-head-end" : ""}`}>
                  {hasTitle && <h3 className="ss-card-title">{b.title}</h3>}
                  {res.truncated && <span className="ss-badge neutral">{s.truncatedBadge}</span>}
                </div>
              )}
              <div className="ss-card-body">{renderCardBody()}</div>
              <LinkedCoverage
                queries={b.query === undefined ? [] : [b.query]}
                evaluation={evaluation}
                locale={locale}
              />
              <MarksBanner
                marks={res.marks}
                locale={locale}
                onOpenPendingItem={onOpenPendingItem}
              />
              <ResponseSizeNotice show={res.truncatedBy === "response_size"} locale={locale} />
              {b.note !== undefined && b.note !== "" && (
                <div className="ss-note-foot">{b.note}</div>
              )}
            </section>
          );
        })}
      </div>
    </Arrivals>
  );
}
