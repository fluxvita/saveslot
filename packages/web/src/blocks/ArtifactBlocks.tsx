// Artifact block renderer entry component (docs/spec/12-artifacts/02-blocks.md).
// Renders all 16 block types + graceful fallback for unknown future block types, using
// `@fluxvita/saveslot-artifact` schemas and `@fluxvita/saveslot-contract` evaluation types.

import type { Block as KnownBlock } from "@fluxvita/saveslot-artifact";
import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import type { CSSProperties } from "react";
import { SparkleIcon } from "../components/Icons.tsx";
import {
  formatInstantShort,
  formatValue,
  formatValueParts,
  getStrings,
  type ViewerLocale,
} from "../i18n.ts";
import { ChartBlockView, FunnelBlockView } from "./ChartBlocks.tsx";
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
import type { ThemeMode } from "./echarts-setup.ts";
import { KpiValue } from "./KpiValue.tsx";
import { interpolateText, MarksBanner, outcomeToObjects, StateBox } from "./StateParts.tsx";
import { isKnownBlock } from "./spec-guards.ts";

interface UnknownBlockShape {
  readonly id: string;
  readonly type: string;
  readonly width?: string | undefined;
  readonly title?: string | undefined;
  readonly note?: string | undefined;
  readonly hidden?: boolean | undefined;
}

type RenderableBlock =
  | { readonly known: true; readonly block: KnownBlock }
  | { readonly known: false; readonly block: UnknownBlockShape };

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
    if (isKnownBlock(raw)) {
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
    out.push({ known: false, block: { id, type, width, title, note, hidden } });
  }
  return out;
}

export function ArtifactBlocks({
  rawBlocks,
  evaluation,
  mode,
  locale,
}: {
  readonly rawBlocks: readonly unknown[];
  readonly evaluation: ArtifactEvaluation;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const blocks = parseRenderableBlocks(rawBlocks).filter((entry) => entry.block.hidden !== true);

  return (
    <div className="ss-bento">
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
                <div className="ss-empty-compact">{s.unknownBlock(ub.type)}</div>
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
          return (
            <div key={b.id} className={`ss-section-head ${wCls}`}>
              <h2>{b.title || s.sectionDefault}</h2>
              {b.note !== undefined && b.note !== "" && (
                <span className="ss-note-foot ss-note-foot-flush">{b.note}</span>
              )}
            </div>
          );
        }

        if (b.type === "hero") {
          const res =
            b.query !== undefined ? outcomeToObjects(evaluation.queries[b.query]) : undefined;
          const row0 = res?.rows[0];
          const valCol = b.value?.column;
          const hasHeroVal =
            b.value !== undefined &&
            res !== undefined &&
            res.status === "ok" &&
            res.rows.length === 1;
          const heroRaw =
            hasHeroVal && row0 !== undefined && valCol !== undefined ? row0[valCol] : null;
          const heroParts =
            hasHeroVal && valCol !== undefined
              ? formatValueParts(heroRaw, res.colMap.get(valCol), locale)
              : null;
          return (
            <div key={b.id} className={`ss-card ss-hero ${wCls}`}>
              <div>
                <h2 className="ss-hero-title">{b.title ?? ""}</h2>
                {b.note !== undefined && b.note !== "" && <p className="ss-hero-note">{b.note}</p>}
              </div>
              {b.value !== undefined && (
                <div className="ss-hero-val">
                  <div className="ss-kpi-lbl">{b.value.label}</div>
                  {heroParts !== null ? (
                    <div className="ss-kpi-val num">
                      {heroParts.main}
                      {heroParts.unit !== undefined && (
                        <span className="ss-kpi-unit">{heroParts.unit}</span>
                      )}
                    </div>
                  ) : (
                    <div className="ss-kpi-val is-null">{s.noRecords}</div>
                  )}
                </div>
              )}
            </div>
          );
        }

        if (b.type === "callout") {
          return (
            <div key={b.id} className={`ss-callout tone-${b.tone} ${wCls}`}>
              {b.title !== undefined && b.title !== "" && (
                <div className="ss-callout-title">{b.title}</div>
              )}
              <div className="ss-text-body">{interpolateText(b.body, evaluation, locale)}</div>
              {b.note !== undefined && b.note !== "" && (
                <div className="ss-note-foot">{b.note}</div>
              )}
            </div>
          );
        }

        if (b.type === "text" || b.type === "insight") {
          const meta = evaluation.blocks_meta?.[b.id];
          const isInsight = b.type === "insight";
          return (
            <section
              key={b.id}
              className={`ss-card ${isInsight ? "ss-insight-card" : "ss-text-card"} ${wCls}`}
            >
              {(b.title !== undefined && b.title !== "") || isInsight ? (
                <div className="ss-card-head">
                  <h3 className="ss-card-title ss-insight-heading">
                    {isInsight && <SparkleIcon className="ss-insight-icon" />}
                    <span>{b.title || s.insightDefault}</span>
                  </h3>
                  {isInsight && meta?.stale === true && (
                    <span className="ss-insight-stale">{s.staleShort}</span>
                  )}
                </div>
              ) : null}
              <div className="ss-text-body">{interpolateText(b.body, evaluation, locale)}</div>
              {isInsight && (
                <div className="ss-insight-meta">
                  <span>
                    {meta?.written_at !== undefined
                      ? s.writtenAt(formatInstantShort(meta.written_at, locale))
                      : s.agentInsight}
                  </span>
                  {b.based_on.length > 0 && <span>· {s.basedOn(b.based_on)}</span>}
                </div>
              )}
              {b.note !== undefined && b.note !== "" && (
                <div className="ss-note-foot">{b.note}</div>
              )}
            </section>
          );
        }

        const res = outcomeToObjects(
          b.query !== undefined ? evaluation.queries[b.query] : undefined,
        );

        if (b.type === "stats") {
          const row0 = res.rows[0];
          return (
            <div key={b.id} className={wCls}>
              {res.status !== "ok" ? (
                <div className="ss-card">
                  {b.title !== undefined && b.title !== "" && (
                    <h3 className="ss-card-title ss-card-title-gap">{b.title}</h3>
                  )}
                  <StateBox status={res.status} error={res.error} locale={locale} />
                </div>
              ) : res.rows.length > 1 ? (
                <div className="ss-card">
                  <StateBox
                    status="failed"
                    error={{ code: "binding_shape", reason: s.scalarMultiRowReason }}
                    locale={locale}
                  />
                </div>
              ) : res.rows.length === 0 || row0 === undefined ? (
                <div className="ss-card">
                  {b.title !== undefined && b.title !== "" && (
                    <h3 className="ss-card-title ss-card-title-gap">{b.title}</h3>
                  )}
                  <StateBox status="empty" locale={locale} />
                </div>
              ) : (
                <>
                  <div
                    className="ss-stats-grid"
                    style={
                      {
                        "--ss-stat-cols": Math.min(Math.max(b.items.length, 1), 4),
                      } as CSSProperties
                    }
                  >
                    {b.items.map((it) => {
                      const raw = row0[it.column];
                      const col = res.colMap.get(it.column);
                      const isNull = raw === null || raw === undefined;

                      const deltaRaw = it.delta_column !== undefined ? row0[it.delta_column] : null;
                      const deltaNum =
                        deltaRaw !== null && deltaRaw !== undefined ? Number(deltaRaw) : Number.NaN;
                      const hasDelta = !Number.isNaN(deltaNum);
                      const polarity = it.polarity ?? "neutral";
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
                          </div>
                          <KpiValue
                            main={parts.main}
                            unit={parts.unit}
                            isNull={isNull}
                            title={formatValue(raw, col, { locale })}
                          />
                        </>
                      );

                      return (
                        <div
                          key={`${it.column}:${it.label}`}
                          className={`ss-kpi-card ${showFooter ? "has-foot" : "is-plain"}`}
                        >
                          {showFooter ? <div className="ss-kpi-inner">{kpiMain}</div> : kpiMain}
                          {showFooter && (
                            <div className="ss-kpi-foot">
                              {deltaText !== null && (
                                <span className={`ss-delta ${deltaTone} num`}>{deltaText}</span>
                              )}
                              <span className="ss-kpi-ctx num">
                                {hasCtx
                                  ? String(ctxRaw)
                                  : hasTarget && it.target_column !== undefined
                                    ? s.targetPrefix(
                                        formatValue(targetRaw, res.colMap.get(it.target_column), {
                                          locale,
                                        }),
                                      )
                                    : ""}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <MarksBanner marks={res.marks} locale={locale} />
                </>
              )}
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
            return (
              <ChartBlockView
                block={b}
                rows={res.rows}
                colMap={res.colMap}
                truncated={res.truncated}
                mode={mode}
                locale={locale}
              />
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
            return <CardsBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />;
          }
          if (b.type === "list") {
            return <ListBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />;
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
            return <GoalsBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />;
          }
          if (b.type === "calendar") {
            return (
              <CalendarBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />
            );
          }
          if (b.type === "board") {
            return <BoardBlockView block={b} rows={res.rows} colMap={res.colMap} locale={locale} />;
          }
          return (
            <SpansBlockView
              block={b}
              rows={res.rows}
              evaluationAt={evaluation.at}
              mode={mode}
              locale={locale}
            />
          );
        };

        return (
          <section key={b.id} className={`ss-card ${wCls}`}>
            {((b.title !== undefined && b.title !== "") || res.truncated) && (
              <div className="ss-card-head">
                <h3 className="ss-card-title">{b.title || b.id}</h3>
                {res.truncated && <span className="ss-badge neutral">{s.truncatedBadge}</span>}
              </div>
            )}
            <div className="ss-card-body">{renderCardBody()}</div>
            <MarksBanner marks={res.marks} locale={locale} />
            {b.note !== undefined && b.note !== "" && <div className="ss-note-foot">{b.note}</div>}
          </section>
        );
      })}
    </div>
  );
}
