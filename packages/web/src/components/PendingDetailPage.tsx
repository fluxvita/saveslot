// Pending item detail and human-step resolution page (`/pending/{item_id}`, #639).
// Follows docs/spec/13-web-viewer/05-browsing.md §5–§6 and 02-sessions.md §1, §3:
// - Loads `GET /web/pending/{item_id}` via `RequestGate` to obtain `item_ver` before any `resolve`.
// - Distinguishes 404 (`NotFoundView`) from 403 (`insufficient_scope` error banner + Retry).
// - Handles `confirmation_mismatch` by refreshing UI from `error.current` (never auto-resending).
// - Never renders submit buttons for `user_session_only` decisions (`confirm_url` in server mode,
//   exact `saveslot pending resolve <pi_...> <decision>` CLI command in local mode).
// - Runs a 1-second local countdown for open privacy deletion grace periods alongside the absolute
//   deadline timestamp, disabling cancellation cleanly once expired or `item_closed`.

import type {
  Actor,
  AwaitingDetail,
  AwaitingImpact,
  ConflictDetail,
  Decision,
  DeletionDetail,
  FieldType,
  FlaggedDetail,
  PendingDetailResult,
  SchemaChange,
  SchemaChangeDetail,
  Span,
  Value,
  Values,
} from "@fluxvita/saveslot-contract";
import {
  createContext,
  type MouseEvent,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { type WebClient, WebError } from "../client.ts";
import { errorText } from "../error-text.ts";
import { useActivityPoll } from "../hooks/useActivityPoll.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, shortTableName } from "../labels.ts";
import {
  buildLocalResolveCommand,
  computeGraceCountdown,
  extractConfirmationMismatchCurrent,
  extractItemClosedInfo,
  formatGraceCountdown,
  isSafeConfirmUrl,
  nextSelectedCandidate,
  runPendingDetailLoad,
  type Uncancelled,
  uncancelledOf,
  viewerSubmittableDecisions,
} from "../pending-helpers.ts";
import { formatRecordValue, formatTargetLabel, formatTargetTable } from "../record-format.ts";
import { RequestGate } from "../request-gate.ts";
import { pendingItemPath, pendingListPath } from "../routes.ts";
import type { WebSession } from "../session.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { ActivityBanner } from "./ActivityBanner.tsx";
import { Breadcrumb } from "./Breadcrumb.tsx";
import { CameBackNote, type CancelledRows } from "./CameBackNote.tsx";
import { DeletionOrderNote } from "./DeletionOrderNote.tsx";
import { GraceBox } from "./GraceBox.tsx";
import { RefreshIcon } from "./Icons.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { UncancelledNote } from "./UncancelledNote.tsx";
import { deadlineText, InstantText, segmentText, valueHover, ZoneNote } from "./Zones.tsx";

/** What the item's table says of its values: their types, and the slot's time zone. */
export interface DataShape {
  readonly timeZone?: string;
  readonly fields?: ReadonlyMap<string, FieldType>;
  /** The names a reader knows the table and its fields by. */
  readonly labels?: ReadonlyMap<string, string>;
  readonly table?: string;
}
/** Until the table is read, and when it cannot be, a value is shown as the service gives it. */
const Shape = createContext<DataShape>({});

const nameOf = (shape: DataShape, field: string) => shape.labels?.get(field) ?? field;
const namesOf = (shape: DataShape, fields: readonly string[], locale: ViewerLocale) =>
  fields.map((f) => nameOf(shape, f)).join(getStrings(locale).browse.comma);

const shown = (shape: DataShape, field: string, value: Value | undefined, locale: ViewerLocale) => {
  const fieldType = shape.fields?.get(field);
  return formatRecordValue(value, locale, {
    ...(fieldType !== undefined ? { fieldType } : {}),
    ...(shape.timeZone !== undefined ? { timeZone: shape.timeZone } : {}),
  });
};
const hover = (shape: DataShape, field: string, value: Value | undefined, locale: ViewerLocale) =>
  valueHover(value, shape.fields?.get(field), locale, shape.timeZone);

function ValuesKeyValueList({
  values,
  locale,
}: {
  readonly values: Values | null | undefined;
  readonly locale: ViewerLocale;
}) {
  const shape = useContext(Shape);
  if (values === null || values === undefined) {
    return <span className="wv-hint-text">—</span>;
  }
  const entries = Object.entries(values);
  if (entries.length === 0) return <span className="wv-hint-text">—</span>;
  return (
    <dl className="wv-kv-table">
      {entries.flatMap(([field, val]) => [
        <dt key={`${field}-k`} title={field}>
          {nameOf(shape, field)}
        </dt>,
        <dd key={`${field}-v`} className="num" title={hover(shape, field, val, locale)}>
          {shown(shape, field, val, locale)}
        </dd>,
      ])}
    </dl>
  );
}

function SpansList({
  spans,
  locale,
}: {
  readonly spans: readonly (Span & { seq?: number; actor?: Actor })[];
  readonly locale: ViewerLocale;
}) {
  const shape = useContext(Shape);
  const s = getStrings(locale);
  const who = useWho(locale);
  return (
    <div className="wv-produced-list">
      {spans.map((sp) => (
        <div
          key={`${sp.valid_from ?? "open"}-${sp.valid_to ?? "open"}-${sp.seq ?? "none"}`}
          className="wv-rev-item"
        >
          <div className="wv-rev-top">
            <span className="wv-mono-text num">{segmentText(sp, locale, shape.timeZone)}</span>
            {sp.seq !== undefined && (
              <span className="wv-by" title={`#${sp.seq}`}>
                {sp.actor !== undefined ? who(sp.actor) : `#${sp.seq}`}
              </span>
            )}
          </div>
          {sp.values === null ? (
            <span className="wv-hint-text">{s.rowHistoryNoValue}</span>
          ) : (
            <ValuesKeyValueList values={sp.values} locale={locale} />
          )}
        </div>
      ))}
    </div>
  );
}

function ImpactDetails({
  impact,
  locale,
}: {
  readonly impact: AwaitingImpact;
  readonly locale: ViewerLocale;
}) {
  const shape = useContext(Shape);
  const s = getStrings(locale);
  const who = useWho(locale);
  const hasAny =
    (impact.overwritten?.length ?? 0) > 0 ||
    (impact.filled_gaps?.length ?? 0) > 0 ||
    (impact.reverted?.length ?? 0) > 0 ||
    (impact.referrers?.length ?? 0) > 0;
  if (!hasAny) return null;

  return (
    <div className="wv-produced-list">
      {impact.overwritten !== undefined && impact.overwritten.length > 0 && (
        <div className="wv-rev-item">
          <div className="wv-field-display">{s.pendingImpactOverwritten}</div>
          <div className="wv-produced-list">
            {impact.overwritten.map((ov) => (
              <div
                key={`${ov.field}-${ov.seq}-${ov.valid?.valid_from ?? "open"}-${ov.valid?.valid_to ?? "open"}`}
                className="wv-rev-meta num"
              >
                <span title={`#${ov.seq}`}>{nameOf(shape, ov.field)}</span>{" "}
                <b>{shown(shape, ov.field, ov.value, locale)}</b> · {who(ov.actor)}
              </div>
            ))}
          </div>
        </div>
      )}
      {impact.filled_gaps !== undefined && impact.filled_gaps.length > 0 && (
        <div className="wv-rev-item">
          <div className="wv-field-display">{s.pendingImpactFilledGaps}</div>
          <div className="wv-produced-list">
            {impact.filled_gaps.map((g) => (
              <div
                key={`${g.field ?? "*"}-${g.valid?.valid_from ?? "open"}-${g.valid?.valid_to ?? "open"}-${g.revoked_by ?? "none"}`}
                className="wv-rev-meta num"
              >
                {g.field !== undefined ? <span>{nameOf(shape, g.field)} · </span> : null}
                {g.valid !== undefined
                  ? segmentText(g.valid, locale, shape.timeZone)
                  : s.pendingSummaryWholeRow}
                {g.revoked_by !== undefined ? ` · ${s.markRevoked}` : ""}
              </div>
            ))}
          </div>
        </div>
      )}
      {impact.reverted !== undefined && impact.reverted.length > 0 && (
        <div className="wv-rev-item">
          <div className="wv-field-display">{s.pendingImpactReverted}</div>
          <div className="wv-produced-list">
            {impact.reverted.map((rv) => (
              <div
                key={`${rv.seq}-${rv.fields.join(",")}`}
                className="wv-rev-meta"
                title={`#${rv.seq}`}
              >
                {who(rv.actor)} · {namesOf(shape, rv.fields, locale)}
              </div>
            ))}
          </div>
        </div>
      )}
      {impact.referrers !== undefined && impact.referrers.length > 0 && (
        <div className="wv-rev-item">
          <div className="wv-field-display">{s.pendingImpactReferrers}</div>
          <div className="wv-produced-list">
            {impact.referrers.map((rf) => (
              <div
                key={`${rf.table}-${formatTargetLabel(rf, locale)}-${rf.field}`}
                className="wv-rev-meta wv-mono-text num"
              >
                {rf.table} · {formatTargetLabel(rf, locale)} ({rf.field})
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A letter: the number in a command counts from zero, and would be read as another one. */
const candidateName = (index: number): string =>
  index < 26 ? String.fromCharCode(65 + index) : String(index);

function formatSchemaTarget(target: SchemaChange["target"]): string {
  if ("slot" in target) return `slot:${target.name}`;
  if (target.field !== undefined) return `${target.table}.${target.field}`;
  if (target.rule === true) return `${target.table} (rule)`;
  return target.table;
}

function decisionButtonClass(decision: Decision): string {
  if (decision === "confirm" || decision === "take_candidate" || decision === "keep") {
    return "wv-btn wv-btn-primary";
  }
  if (decision === "revoke" || decision === "take_previous" || decision === "cancel") {
    return "wv-btn wv-btn-danger";
  }
  return "wv-btn";
}

function isKnownDecision(
  labels: ReturnType<typeof getStrings>["pendingDecisionLabels"],
  decision: string,
): decision is Decision {
  return Object.hasOwn(labels, decision);
}

function decisionLabel(
  labels: ReturnType<typeof getStrings>["pendingDecisionLabels"],
  decision: string,
): string {
  return isKnownDecision(labels, decision) ? labels[decision] : decision;
}

function AwaitingSection({
  detail,
  locale,
}: {
  readonly detail: AwaitingDetail;
  readonly locale: ViewerLocale;
}) {
  const shape = useContext(Shape);
  const s = getStrings(locale);
  const who = useWho(locale);
  return (
    <>
      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingAwaitingProposalHeading}</h2>
          <span className="wv-by" title={`#${detail.proposal.seq}`}>
            {who(detail.proposal.actor)} · {s.browse.intent(detail.proposal.intent)}
          </span>
        </div>
        {detail.proposal.valid !== undefined && (
          <div className="wv-rev-meta num">
            {segmentText(detail.proposal.valid, locale, shape.timeZone)}
          </div>
        )}
        {detail.proposal.revert !== undefined ? (
          <div className="wv-banner wv-banner-warn" role="note">
            <span>
              {s.pendingProposalRevert(
                detail.proposal.revert.undo,
                detail.proposal.revert.include_later === true,
              )}
            </span>
          </div>
        ) : detail.proposal.set === null ? (
          <div className="wv-banner wv-banner-warn" role="note">
            <span>{s.pendingProposalRevoke}</span>
          </div>
        ) : (
          <ValuesKeyValueList values={detail.proposal.set} locale={locale} />
        )}
        {detail.proposal.revert?.dropped_fields !== undefined && (
          <p className="wv-hint-text">
            {s.pendingDroppedFields(namesOf(shape, detail.proposal.revert.dropped_fields, locale))}
          </p>
        )}
      </section>

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingAwaitingCurrentHeading}</h2>
        </div>
        {detail.current.partially_deleted === true && (
          <div className="wv-banner wv-banner-warn" role="note">
            <span>{s.pendingPartialDeletedNote}</span>
          </div>
        )}
        {detail.current.spans !== undefined ? (
          <SpansList spans={detail.current.spans} locale={locale} />
        ) : (
          <ValuesKeyValueList values={detail.current.values} locale={locale} />
        )}
      </section>

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingAwaitingImpactHeading}</h2>
        </div>
        <ImpactDetails impact={detail.impact} locale={locale} />
      </section>
    </>
  );
}

function ConflictSection({
  detail,
  locale,
  selectedCandidate,
  allowCandidateSelect,
  onSelectCandidate,
}: {
  readonly detail: ConflictDetail;
  readonly locale: ViewerLocale;
  readonly selectedCandidate: number | undefined;
  readonly allowCandidateSelect: boolean;
  readonly onSelectCandidate: (index: number) => void;
}) {
  const shape = useContext(Shape);
  const s = getStrings(locale);
  const who = useWho(locale);
  return (
    <>
      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingConflictEffectiveHeading}</h2>
          {detail.effective.seq !== undefined && (
            <span className="wv-by" title={`#${detail.effective.seq}`}>
              {detail.effective.actor !== undefined
                ? who(detail.effective.actor)
                : `#${detail.effective.seq}`}
            </span>
          )}
        </div>
        {detail.effective.partially_deleted === true && (
          <div className="wv-banner wv-banner-warn" role="note">
            <span>{s.pendingPartialDeletedNote}</span>
          </div>
        )}
        {!detail.effective.exists ? (
          <p className="wv-hint-text">{s.pendingConflictNoExists}</p>
        ) : detail.effective.spans !== undefined ? (
          <SpansList spans={detail.effective.spans} locale={locale} />
        ) : (
          <ValuesKeyValueList values={detail.effective.values} locale={locale} />
        )}
      </section>

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingConflictCandidatesHeading}</h2>
          <span className="wv-section-count num">{detail.candidates.length}</span>
        </div>
        <div className="wv-produced-list">
          {detail.candidates.map((cand) => {
            const isSelected = selectedCandidate === cand.index;
            const candImpact = detail.candidate_impact?.[String(cand.index)];
            return (
              <div
                key={cand.index}
                className={`wv-candidate-card ${isSelected ? "is-selected" : ""}`}
              >
                <div className="wv-rev-top">
                  <div className="wv-rev-title">
                    <span title={`#${cand.seq} · ${cand.ver} · ${cand.cause}`}>
                      {s.pendingConflictCandidateHeader(candidateName(cand.index))}
                    </span>
                    <span className="wv-by">
                      {[
                        who(cand.actor),
                        s.browse.intent(cand.intent),
                        ...(cand.level !== undefined ? [s.browse.level(cand.level)] : []),
                        ...(cand.literal !== undefined ? [s.browse.literal(cand.literal)] : []),
                      ].join(" · ")}
                    </span>
                  </div>
                  {allowCandidateSelect && (
                    <button
                      type="button"
                      className={`wv-btn wv-btn-sm ${isSelected ? "wv-btn-primary" : ""}`}
                      aria-pressed={isSelected}
                      onClick={() => onSelectCandidate(cand.index)}
                    >
                      {isSelected
                        ? s.pendingConflictCandidateSelected
                        : s.pendingConflictSelectCandidate(candidateName(cand.index))}
                    </button>
                  )}
                </div>
                {cand.valid !== undefined && (
                  <div className="wv-rev-meta num">
                    {segmentText(cand.valid, locale, shape.timeZone)}
                  </div>
                )}
                {cand.values !== undefined ? (
                  <ValuesKeyValueList values={cand.values} locale={locale} />
                ) : (
                  <p className="wv-hint-text">{s.pendingProposalRevoke}</p>
                )}
                {candImpact !== undefined && <ImpactDetails impact={candImpact} locale={locale} />}
              </div>
            );
          })}
        </div>
      </section>

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingConflictPreviousHeading}</h2>
        </div>
        {detail.previous.partially_deleted === true && (
          <div className="wv-banner wv-banner-warn" role="note">
            <span>{s.pendingPartialDeletedNote}</span>
          </div>
        )}
        {!detail.previous.exists ? (
          <p className="wv-hint-text">{s.pendingConflictNoExists}</p>
        ) : detail.previous.spans !== undefined ? (
          <SpansList spans={detail.previous.spans} locale={locale} />
        ) : (
          <ValuesKeyValueList values={detail.previous.values} locale={locale} />
        )}
        {detail.dropped_fields !== undefined && (
          <p className="wv-hint-text">
            {s.pendingDroppedFields(namesOf(shape, detail.dropped_fields, locale))}
          </p>
        )}
        {detail.reverted_by_previous.length > 0 && (
          <div className="wv-rev-item">
            <div className="wv-field-display">{s.pendingConflictRevertedByPrevious}</div>
            <div className="wv-produced-list">
              {detail.reverted_by_previous.map((rv) => (
                <div
                  key={`${rv.seq}-${rv.fields.join(",")}`}
                  className="wv-rev-meta"
                  title={`#${rv.seq}`}
                >
                  {who(rv.actor)} · {namesOf(shape, rv.fields, locale)}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function FlaggedSection({
  detail,
  locale,
}: {
  readonly detail: FlaggedDetail;
  readonly locale: ViewerLocale;
}) {
  const shape = useContext(Shape);
  const s = getStrings(locale);
  return (
    <>
      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingFlaggedKeysHeading}</h2>
          <span className="wv-by">{namesOf(shape, detail.keys, locale)}</span>
        </div>
        {detail.partially_deleted === true && (
          <div className="wv-banner wv-banner-warn" role="note">
            <span>{s.pendingPartialDeletedNote}</span>
          </div>
        )}
        <ValuesKeyValueList values={detail.matched_values} locale={locale} />
      </section>

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingFlaggedRelatedHeading}</h2>
          <span className="wv-section-count num">{detail.related.length}</span>
        </div>
        <div className="wv-produced-list">
          {detail.related.map((rel) => (
            <div
              key={`${rel.table}-${formatTargetLabel(rel, locale)}`}
              className="wv-rev-item wv-mono-text num"
            >
              {rel.table} · {formatTargetLabel(rel, locale)}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function SchemaChangeSection({
  detail,
  locale,
}: {
  readonly detail: SchemaChangeDetail;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  return (
    <>
      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingSchemaChangesHeading}</h2>
        </div>
        <div className="wv-produced-list">
          {detail.changes.map((chg) => (
            <div
              key={`${chg.change}-${formatSchemaTarget(chg.target)}-${chg.from ?? ""}`}
              className="wv-schema-change-item"
            >
              <div className="wv-pending-row-head">
                <b title={`${chg.change} · ${chg.class}`}>{s.browse.schemaChange(chg.change)}</b>
                <span>{formatSchemaTarget(chg.target)}</span>
                {chg.destructive && (
                  <span className="wv-mark-chip is-bad">{s.pendingSchemaDestructive}</span>
                )}
                {!chg.compatible_with_old_writes && (
                  <span className="wv-mark-chip is-warn">{s.pendingSchemaIncompatible}</span>
                )}
                {chg.auto && <span className="wv-mark-chip is-good">{s.pendingSchemaAuto}</span>}
                {chg.as_never_written === true && (
                  <span className="wv-mark-chip is-neutral">{s.pendingSchemaNeverWritten}</span>
                )}
              </div>
              {chg.from !== undefined && (
                <div className="wv-schema-rename">
                  {s.pendingSchemaRenamedFrom(chg.from)} → {formatSchemaTarget(chg.target)}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingSchemaImpactHeading}</h2>
        </div>
        <div className="wv-pending-meta num">
          <span>{s.pendingSchemaRowsAffected(detail.impact.rows_affected)}</span>
          {detail.impact.estimated_seconds !== undefined && (
            <span>{s.pendingSchemaEstimatedSec(detail.impact.estimated_seconds)}</span>
          )}
          {detail.impact.trial !== undefined && (
            <span>
              {s.pendingSchemaTrialSummary(detail.impact.trial.rows, detail.impact.trial.failed)}
            </span>
          )}
        </div>
        {detail.impact.source_deletion_lost !== undefined && (
          <div className="wv-banner wv-banner-warn">
            {s.pendingSourceDeletionLost(detail.impact.source_deletion_lost.join(", "))}
          </div>
        )}
        {detail.impact.derived_changed.length > 0 && (
          <div className="wv-rev-item">
            <div className="wv-field-display">{s.pendingSchemaDerivedChanged}</div>
            <div className="wv-produced-list">
              {detail.impact.derived_changed.map((d) => (
                <div key={d.table} className="wv-rev-meta wv-mono-text num">
                  {d.table}: {d.rows}
                </div>
              ))}
            </div>
          </div>
        )}
        {detail.migration !== undefined && (
          <div className="wv-rev-item">
            <div className="wv-field-display">{s.pendingSchemaMigrationHeading}</div>
            <div className="wv-rev-meta num">
              {s.pendingMigrationState(detail.migration.state)}
              {detail.migration.progress !== undefined
                ? ` (${detail.migration.progress.done}/${detail.migration.progress.total})`
                : ""}
            </div>
            {detail.migration.failure !== undefined && (
              <div className="wv-filter-error wv-mono-text num">
                {detail.migration.failure.table}.{detail.migration.failure.field} (
                {detail.migration.failure.row}): {detail.migration.failure.reason}
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}

function DeletionSection({
  detail,
  locale,
  nowMs,
  onOpenPendingItem,
}: {
  readonly detail: DeletionDetail;
  readonly locale: ViewerLocale;
  readonly nowMs: number;
  readonly onOpenPendingItem: (itemId: string) => void;
}) {
  const shape = useContext(Shape);
  const s = getStrings(locale);
  const sources = detail.sources ?? [];
  const rows = detail.rows ?? [];

  return (
    <>
      {detail.status === "open" && (
        <section className="wv-pending-card">
          <div className="wv-pending-card-head">
            <h2>{s.pendingDeletionGraceHeading}</h2>
            <span className="wv-meta-chip num">
              {s.pendingSummaryDeletion(
                detail.totals.sources,
                detail.totals.rows,
                detail.totals.derived,
              )}
            </span>
          </div>
          <GraceBox
            limit={detail}
            expiresAt={detail.expires_at}
            label={s.pendingDeletionCountdownLabel}
            overdue={detail.overdue === true}
            tryAnyway
            nowMs={nowMs}
            locale={locale}
            timeZone={shape.timeZone}
            onOpenPendingItem={onOpenPendingItem}
          />
          <DeletionOrderNote
            text={s.deletionCancelFirst}
            deletions={detail.cancel_first}
            locale={locale}
            timeZone={shape.timeZone}
            onOpenPendingItem={onOpenPendingItem}
          />
        </section>
      )}

      <section className="wv-pending-card">
        <div className="wv-pending-card-head">
          <h2>{s.pendingDeletionRowsHeading}</h2>
          <span className="wv-section-count num">{detail.totals.rows}</span>
        </div>
        {detail.totals.rows > rows.length && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.pendingDeletionTruncated(rows.length, detail.totals.rows)}</span>
          </div>
        )}
        <div className="wv-produced-list">
          {rows.map((rowRef) => (
            <div
              key={`${formatTargetTable(rowRef, locale)}-${formatTargetLabel(rowRef, locale)}`}
              className="wv-rev-item wv-mono-text num"
            >
              {formatTargetTable(rowRef, locale)} · {formatTargetLabel(rowRef, locale)}
            </div>
          ))}
        </div>
      </section>

      {detail.states.length > 0 && (
        <section className="wv-pending-card">
          <div className="wv-pending-card-head">
            <h2>{s.pendingDeletionStatesHeading}</h2>
          </div>
          <div className="wv-produced-list">
            {detail.states.map((st) => (
              <div key={`${st.place}-${st.state}-${st.since}`} className="wv-rev-item">
                <div className="wv-pending-row-head">
                  <b>{s.browse.deletionPlace(st.place)}</b>
                  <span className={`wv-mark-chip ${st.overdue === true ? "is-bad" : "is-neutral"}`}>
                    {s.browse.deletionState(st.state)}
                  </span>
                  {st.managed === false && (
                    <span className="wv-meta-chip">{s.pendingDeletionUnmanagedBackup}</span>
                  )}
                  {st.deferred_to_next_start === true && (
                    <span className="wv-meta-chip">{s.pendingDeletionDeferredNextStart}</span>
                  )}
                </div>
                <div className="wv-rev-meta num">
                  <InstantText at={st.since} locale={locale} />
                  {st.due !== undefined ? ` → ${deadlineText(st.due, locale, shape.timeZone)}` : ""}
                </div>
                {st.missing !== undefined && st.missing.length > 0 && (
                  <div className="wv-rev-meta wv-mono-text">{st.missing.join(", ")}</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <details className="wv-pending-card">
        <summary className="wv-pending-card-head">
          <h2>{s.pendingDeletionSourcesHeading}</h2>
          <span className="wv-section-count num">{detail.totals.sources}</span>
        </summary>
        {detail.totals.sources > sources.length && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.pendingDeletionTruncated(sources.length, detail.totals.sources)}</span>
          </div>
        )}
        <div className="wv-inline-links">
          {sources.map((srcId) => (
            <span key={srcId} className="wv-type-pill num">
              {srcId}
            </span>
          ))}
        </div>
      </details>
    </>
  );
}

/**
 * Pure presentational body for `/pending/{item_id}` (exported for SSR rendering and contract tests).
 */
export function PendingDetailContent({
  detail,
  shape = {},
  sessionMode,
  locale,
  nowMs,
  selectedCandidate,
  note,
  submitting,
  copiedCommand,
  mismatchNotice = false,
  reviewAcknowledged = false,
  mismatchBoxRef,
  rejectedDecisions,
  onToggleReviewAck,
  onSelectCandidate,
  onNoteChange,
  onSubmitDecision,
  onCopyCommand,
  onOpenPendingItem,
}: {
  readonly detail: PendingDetailResult;
  readonly shape?: DataShape;
  readonly sessionMode: WebSession["mode"];
  readonly locale: ViewerLocale;
  readonly nowMs: number;
  readonly selectedCandidate: number | undefined;
  readonly note: string;
  readonly submitting: boolean;
  readonly copiedCommand: string | null;
  readonly mismatchNotice?: boolean;
  readonly reviewAcknowledged?: boolean;
  readonly mismatchBoxRef?: RefObject<HTMLDivElement | null> | undefined;
  readonly rejectedDecisions?: ReadonlySet<string> | undefined;
  readonly onToggleReviewAck?: ((checked: boolean) => void) | undefined;
  readonly onSelectCandidate: (index: number) => void;
  readonly onNoteChange: (value: string) => void;
  readonly onSubmitDecision: (decision: Decision) => void;
  readonly onCopyCommand: (cmd: string) => void;
  readonly onOpenPendingItem: (itemId: string) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  // Keep cancel button available whenever the server reports the item open and offering `cancel`.
  const allSubmittable = viewerSubmittableDecisions(detail).filter(
    (d) => rejectedDecisions?.has(d) !== true,
  );
  const knownSubmittable = allSubmittable.filter((d) =>
    isKnownDecision(s.pendingDecisionLabels, d),
  );
  const unknownDecisions = allSubmittable.filter(
    (d) => !isKnownDecision(s.pendingDecisionLabels, d),
  );
  const userOnly = detail.status === "open" ? (detail.user_session_only ?? []) : [];
  const showNoteInput =
    detail.status === "open" && detail.type !== "deletion" && knownSubmittable.length > 0;
  const needsReviewAck = mismatchNotice && !reviewAcknowledged;

  const handlePendingLink = (e: MouseEvent<HTMLAnchorElement>, targetItemId: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPendingItem(targetItemId);
  };

  const localCommands: { readonly cmd: string; readonly what?: string }[] = [];
  if (sessionMode === "local" && userOnly.length > 0) {
    for (const dec of userOnly) {
      if (dec === "take_candidate" && detail.type === "conflict") {
        if (detail.candidates.length === 0) {
          localCommands.push({ cmd: buildLocalResolveCommand(detail.id, dec) });
        } else {
          for (const cand of detail.candidates) {
            localCommands.push({
              cmd: buildLocalResolveCommand(detail.id, dec, cand.index),
              what: s.pendingConflictCandidateHeader(candidateName(cand.index)),
            });
          }
        }
      } else {
        localCommands.push({ cmd: buildLocalResolveCommand(detail.id, dec) });
      }
    }
  }

  return (
    <Shape.Provider value={shape}>
      <div className="wv-pending-stack">
        <p className="wv-pending-about">
          {[
            s.browse.pendingBy(who(detail.opened_by)),
            formatInstantShort(detail.opened_at, locale, { includeYear: true }),
            "target" in detail
              ? `${detail.slot} / ${shape.table ?? shortTableName(detail.target.table)}`
              : detail.slot,
            ...("target" in detail &&
            detail.target.unit !== undefined &&
            detail.target.unit.length > 0 &&
            detail.target.unit[0] !== "*"
              ? [namesOf(shape, detail.target.unit, locale)]
              : []),
          ].join(" · ")}
        </p>
        <ZoneNote timeZone={shape.timeZone} locale={locale} />

        {detail.blocked !== undefined && (
          <div className="wv-banner wv-banner-warn" role="status">
            <div className="wv-produced-list">
              <span>
                {(detail.type === "schema_change"
                  ? s.pendingSwitchBlockedBanner
                  : s.pendingBlockedBanner)(
                  deadlineText(detail.blocked.expires_at, locale, shape.timeZone),
                )}
              </span>
              <div className="wv-inline-links">
                <span className="wv-meta-k">{s.pendingBlockedDeletionsLabel}:</span>
                {detail.blocked.deletions.map((delId, i) => (
                  <a
                    key={delId}
                    href={pendingItemPath(delId)}
                    className="wv-mark-chip is-warn is-link"
                    title={delId}
                    onClick={(e) => handlePendingLink(e, delId)}
                  >
                    {s.pendingBlockedOpen(i + 1)}
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}

        {detail.decisions_refused?.map((r) => (
          <div key={r.decision} className="wv-banner wv-banner-warn" role="status">
            <span>
              {s.pendingRefusedBanner(
                r.fields === undefined
                  ? r
                  : { ...r, fields: r.fields.map((f) => nameOf(shape, f)) },
              )}
            </span>
          </div>
        ))}

        {detail.type === "deletion" && detail.overdue === true && (
          <div className="wv-banner wv-banner-bad" role="status">
            <span>
              {s.pendingOverdueBanner(deadlineText(detail.expires_at, locale, shape.timeZone))}
            </span>
          </div>
        )}

        {detail.resolution !== undefined && (
          <div className="wv-banner wv-banner-good" role="status">
            <span>
              {"executed" in detail.resolution
                ? s.pendingExecutedBanner(
                    detail.resolution.reason,
                    formatInstantShort(detail.resolution.at, locale, { includeYear: true }),
                    detail.resolution.seq,
                  )
                : s.pendingResolvedBanner(
                    decisionLabel(s.pendingDecisionLabels, detail.resolution.decision),
                    who(detail.resolution.actor, "within"),
                    formatInstantShort(detail.resolution.at, locale, { includeYear: true }),
                    detail.resolution.seq,
                  )}
              {"note" in detail.resolution && detail.resolution.note !== undefined
                ? ` · ${detail.resolution.note}`
                : ""}
            </span>
          </div>
        )}

        {detail.superseded !== undefined && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>
              {s.pendingSupersededBanner(
                detail.superseded.reason,
                formatInstantShort(detail.superseded.at, locale, { includeYear: true }),
                detail.superseded.by,
              )}
            </span>
          </div>
        )}

        {detail.type === "awaiting_confirmation" && (
          <AwaitingSection detail={detail} locale={locale} />
        )}
        {detail.type === "conflict" && (
          <ConflictSection
            detail={detail}
            locale={locale}
            selectedCandidate={selectedCandidate}
            allowCandidateSelect={knownSubmittable.includes("take_candidate")}
            onSelectCandidate={onSelectCandidate}
          />
        )}
        {detail.type === "flagged" && <FlaggedSection detail={detail} locale={locale} />}
        {detail.type === "schema_change" && <SchemaChangeSection detail={detail} locale={locale} />}
        {detail.type === "deletion" && (
          <DeletionSection
            detail={detail}
            locale={locale}
            nowMs={nowMs}
            onOpenPendingItem={onOpenPendingItem}
          />
        )}

        {detail.status === "open" && (
          <section
            className="wv-pending-card"
            data-unsaved={submitting || selectedCandidate !== undefined ? "" : undefined}
          >
            <div className="wv-pending-card-head">
              <h2>{s.pendingActionsHeading}</h2>
            </div>

            {userOnly.length > 0 && (
              <section className="wv-user-only-box" aria-label={s.pendingUserSessionOnlyTitle}>
                <h3>{s.pendingUserSessionOnlyTitle}</h3>
                <p>
                  {s.pendingUserSessionOnlyDesc(
                    userOnly.map((d) => decisionLabel(s.pendingDecisionLabels, d)),
                    sessionMode === "local",
                  )}
                </p>
                {sessionMode === "server" ? (
                  isSafeConfirmUrl(detail.confirm_url) ? (
                    <div className="wv-decision-bar">
                      <a
                        className="wv-btn wv-btn-primary"
                        href={detail.confirm_url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {s.pendingServerConfirmBtn}
                      </a>
                    </div>
                  ) : (
                    <p>{s.pendingServerConfirmUnavailable}</p>
                  )
                ) : (
                  <>
                    <p>{s.pendingLocalCommandHint}</p>
                    <div className="wv-cmd-list">
                      {localCommands.map(({ cmd, what }) => (
                        <div key={cmd} className="wv-cmd-row">
                          {what !== undefined && <span className="wv-by">{what}</span>}
                          <code className="wv-cmd-code">{cmd}</code>
                          <button
                            type="button"
                            className="wv-btn wv-btn-sm"
                            onClick={() => onCopyCommand(cmd)}
                          >
                            {copiedCommand === cmd ? s.pendingCopiedCommand : s.pendingCopyCommand}
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}

            {mismatchNotice && (
              <div ref={mismatchBoxRef} className="wv-reconfirm-box" role="alert" tabIndex={-1}>
                <span>{s.pendingMismatchBanner}</span>
                <label className="wv-reconfirm-check">
                  <input
                    type="checkbox"
                    checked={reviewAcknowledged}
                    onChange={(e) => onToggleReviewAck?.(e.target.checked)}
                  />
                  <span>{s.pendingMismatchReviewAck}</span>
                </label>
              </div>
            )}

            {showNoteInput && (
              <label className="wv-field">
                <span>{s.pendingNoteLabel}</span>
                <input
                  type="text"
                  className="wv-input"
                  placeholder={s.pendingNotePlaceholder}
                  value={note}
                  disabled={submitting}
                  onChange={(e) => onNoteChange(e.target.value)}
                />
              </label>
            )}

            {knownSubmittable.length > 0 ? (
              <>
                <div className="wv-decision-bar">
                  {knownSubmittable.map((decision) => {
                    const needsCandidate =
                      detail.type === "conflict" &&
                      decision === "take_candidate" &&
                      selectedCandidate === undefined;
                    return (
                      <button
                        key={decision}
                        type="button"
                        className={decisionButtonClass(decision)}
                        disabled={submitting || needsCandidate || needsReviewAck}
                        onClick={() => onSubmitDecision(decision)}
                      >
                        {submitting ? s.pendingSubmitting : s.pendingDecisionLabels[decision]}
                      </button>
                    );
                  })}
                </div>
                {needsReviewAck && <p className="wv-hint-text">{s.pendingMismatchConfirmHint}</p>}
              </>
            ) : userOnly.length === 0 && unknownDecisions.length === 0 ? (
              <p className="wv-hint-text">{s.pendingNoActionsAvailable}</p>
            ) : null}

            {unknownDecisions.length > 0 && (
              <div className="wv-unknown-decisions" role="note">
                <span>{s.pendingUnknownDecisionsHint(unknownDecisions)}</span>
                <div className="wv-inline-links">
                  {unknownDecisions.map((dec) => (
                    <span key={dec} className="wv-meta-chip wv-mono-text">
                      {dec}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        <details className="wv-technical">
          <summary>{s.browse.technical}</summary>
          <dl className="wv-kv-table">
            <dt>{s.browse.connectionId}</dt>
            <dd className="num">{detail.id}</dd>
            <dt>{s.pendingItemVerLabel}</dt>
            <dd className="num">{detail.item_ver}</dd>
            <dt>{s.pendingReasonLabel}</dt>
            <dd>{detail.reason}</dd>
            {"target" in detail && (
              <>
                <dt>{s.pendingTargetLabel}</dt>
                <dd className="num">
                  {detail.target.table} · {formatTargetLabel(detail.target, locale)}
                </dd>
              </>
            )}
            {detail.type === "schema_change" && (
              <>
                <dt>{s.pendingSchemaDraftLabel}</dt>
                <dd className="num">
                  {detail.draft} · {s.pendingSchemaTargetSv(detail.sv, detail.target_sv)}
                </dd>
              </>
            )}
          </dl>
        </details>
      </div>
    </Shape.Provider>
  );
}

/** An item is read again this long after the deletion that limits it is due, then each time after twice as long. */
const LIMIT_REREAD_MS = 30_000;
const LIMIT_REREAD_MAX_MS = 300_000;

export function PendingDetailPage({
  client,
  itemId,
  sessionMode,
  locale,
  onGoPendingList,
  onOpenPendingItem,
  onPendingMutated,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly itemId: string;
  readonly sessionMode: WebSession["mode"];
  readonly locale: ViewerLocale;
  readonly onGoPendingList: () => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onPendingMutated?: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [detail, setDetail] = useState<PendingDetailResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<number | undefined>(undefined);
  const [note, setNote] = useState("");
  const [shape, setShape] = useState<DataShape>({});
  const [submitting, setSubmitting] = useState(false);
  const [mismatchNotice, setMismatchNotice] = useState(false);
  const [mismatchVersion, setMismatchVersion] = useState(0);
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [rejectedDecisions, setRejectedDecisions] = useState<ReadonlySet<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  /** With the error of a cancellation: the deletion is as it was. */
  const [uncancelled, setUncancelled] = useState<Uncancelled>();
  const [actionNotice, setActionNotice] = useState<{
    readonly tone: "good" | "warn" | "bad";
    readonly text: string;
    /** The deletions a cancellation left on the same rows. */
    readonly left?: DeletionDetail["cancel_first"];
    readonly rows?: CancelledRows | undefined;
  } | null>(null);
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const detailGateRef = useRef<RequestGate | null>(null);
  if (detailGateRef.current === null) detailGateRef.current = new RequestGate();
  const prevDetailRef = useRef<PendingDetailResult | null>(null);
  const mismatchBoxRef = useRef<HTMLDivElement | null>(null);

  const applyDetail = useCallback((next: PendingDetailResult) => {
    const prev = prevDetailRef.current;
    prevDetailRef.current = next;
    setDetail(next);
    setSelectedCandidate((prevSel) => nextSelectedCandidate(prev, next, prevSel));
    if (prev === null || prev.id !== next.id || prev.item_ver !== next.item_ver) {
      setRejectedDecisions(new Set());
    }
  }, []);

  const loadDetail = useCallback(async () => {
    const gate = detailGateRef.current;
    if (gate === null) return;
    await runPendingDetailLoad(gate, client, itemId, {
      onStart: () => {
        setLoading(true);
        setNotFound(false);
        setLoadError(null);
      },
      onSuccess: (res) => {
        applyDetail(res);
      },
      onNotFound: () => setNotFound(true),
      onUnauthorized,
      onError: setLoadError,
      onFinally: () => setLoading(false),
    });
  }, [applyDetail, client, itemId, onUnauthorized]);

  useEffect(() => {
    setMismatchNotice(false);
    setReviewAcknowledged(false);
    setRejectedDecisions(new Set());
    setActionError(null);
    setActionNotice(null);
    void loadDetail();
    return () => {
      detailGateRef.current?.abort();
    };
  }, [loadDetail]);

  // Bring the inline 409 notice into view and move focus to it so it cannot be missed.
  useEffect(() => {
    if (!mismatchNotice || mismatchVersion === 0) return;
    const node = mismatchBoxRef.current;
    if (node === null) return;
    if (typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
    node.focus();
  }, [mismatchNotice, mismatchVersion]);

  // Local 1-second timer for open privacy deletion grace periods.
  useEffect(() => {
    if (detail?.type !== "deletion" || detail.status !== "open" || detail.overdue === true) {
      return;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [detail]);

  // Once the other deletion is due, whether this one can still be cancelled is the service's to say.
  const limitedUntil =
    detail?.type === "deletion" && detail.status === "open" ? detail.cancellable_until : undefined;
  const limitPast = limitedUntil !== undefined && nowMs > Date.parse(limitedUntil) + 2_000;
  // It carries out what is due at intervals of its own: read again until it no longer names that time,
  // less and less often, and not while the page is hidden.
  useEffect(() => {
    if (!limitPast) return;
    let wait = LIMIT_REREAD_MS;
    let timer: number | undefined;
    const read = () => {
      timer = undefined;
      if (document.visibilityState === "hidden") return;
      void loadDetail();
      timer = window.setTimeout(read, wait);
      wait = Math.min(wait * 2, LIMIT_REREAD_MAX_MS);
    };
    // Shown again, with a read left out meanwhile.
    const shown = () => {
      if (timer === undefined) read();
    };
    read();
    document.addEventListener("visibilitychange", shown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [limitPast, loadDetail]);

  // The table the item is about: the types of its values and the slot's time zone.
  const slot = detail?.slot;
  const table =
    detail === null
      ? undefined
      : "target" in detail
        ? detail.target.table
        : detail.type === "deletion"
          ? detail.rows?.[0]?.table
          : undefined;
  useEffect(() => {
    setShape({});
    if (slot === undefined || table === undefined) return;
    const gone = new AbortController();
    client.getTable(slot, table.slice(table.indexOf(".") + 1), gone.signal).then(
      ({ tables: [t] }) => {
        if (gone.signal.aborted || t === undefined) return;
        setShape({
          timeZone: t.timezone,
          fields: new Map(t.fields.map((f) => [f.name, f.type])),
          labels: new Map(t.fields.map((f) => [f.name, pickDisplayName(f.label, f.name, locale)])),
          table: pickDisplayName(t.label, t.table, locale),
        });
      },
      // It cannot be read: the values stay as the service gives them, and a deadline names its zone.
      () => {},
    );
    return () => gone.abort();
  }, [client, slot, table, locale]);

  const activity = useActivityPoll({
    client,
    slot: detail?.slot,
    enabled: detail !== null && !loading && !notFound,
    onUnauthorized,
  });

  const handleManualRefresh = () => {
    activity.dismissAndAcknowledge();
    setMismatchNotice(false);
    setReviewAcknowledged(false);
    setRejectedDecisions(new Set());
    setActionError(null);
    void loadDetail();
  };

  const handleCopyCommand = (cmd: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
      void navigator.clipboard.writeText(cmd).then(
        () => setCopiedCommand(cmd),
        () => setCopiedCommand(cmd),
      );
    } else {
      setCopiedCommand(cmd);
    }
  };

  const handleSubmitDecision = async (decision: Decision) => {
    if (detail === null || submitting) return;
    if (mismatchNotice && !reviewAcknowledged) return;
    setSubmitting(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const isDeletionCancel = detail.type === "deletion" && decision === "cancel";
      const result = await client.resolvePendingItem(detail.id, {
        decision,
        ...(isDeletionCancel ? {} : { item_ver: detail.item_ver }),
        ...(detail.type === "conflict" &&
        decision === "take_candidate" &&
        selectedCandidate !== undefined
          ? { candidate: selectedCandidate }
          : {}),
        ...(!isDeletionCancel && note.trim() !== "" ? { note: note.trim() } : {}),
      });
      setMismatchNotice(false);
      setReviewAcknowledged(false);
      let tone: "good" | "warn" | "bad" = "good";
      const parts: string[] = [];
      if (result.schema !== undefined) {
        if (result.schema.switched) {
          parts.push(
            s.pendingResolveSuccessBanner(
              decisionLabel(s.pendingDecisionLabels, result.decision),
              result.item_ver,
            ),
          );
          if (result.schema.sv !== undefined) {
            parts.push(s.pendingResolveSuccessSchema(result.schema.sv));
          }
          if (result.schema.source_deletion_lost !== undefined) {
            parts.push(
              s.pendingResolveSourceDeletionLost(result.schema.source_deletion_lost.join(", ")),
            );
          }
        } else {
          const mig = result.schema.migration;
          tone = mig?.state === "failed" || mig?.failure !== undefined ? "bad" : "warn";
          parts.push(s.pendingResolveSchemaNotSwitched(mig?.state, mig?.progress));
          if (mig?.failure !== undefined) {
            parts.push(
              s.pendingResolveSchemaFailure(
                mig.failure.table,
                mig.failure.field,
                mig.failure.row,
                mig.failure.reason,
              ),
            );
          }
        }
      } else {
        parts.push(
          s.pendingResolveSuccessBanner(
            decisionLabel(s.pendingDecisionLabels, result.decision),
            result.item_ver,
          ),
        );
      }
      if (result.cancelled !== undefined) {
        parts.push(s.pendingResolveSuccessCancelled(result.cancelled.rows.length));
      }
      setActionNotice({
        tone,
        text: parts.join(" "),
        left: result.cancelled?.still_pending,
        rows: result.cancelled?.rows,
      });
      setNote("");
      onPendingMutated?.();
      await loadDetail();
    } catch (err: unknown) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      setUncancelled(uncancelledOf(err));
      const updatedCurrent = extractConfirmationMismatchCurrent(err);
      if (updatedCurrent !== undefined) {
        // Refresh UI to server's `current`, clear candidate choice, and require explicit review ack.
        applyDetail(updatedCurrent);
        setMismatchNotice(true);
        setReviewAcknowledged(false);
        setMismatchVersion((v) => v + 1);
        return;
      }
      const closedInfo = extractItemClosedInfo(err);
      if (closedInfo !== undefined) {
        setMismatchNotice(false);
        setReviewAcknowledged(false);
        const detailText =
          closedInfo.reason === "expired" && closedInfo.expiresAt !== undefined
            ? s.pendingOverdueBanner(deadlineText(closedInfo.expiresAt, locale, shape.timeZone))
            : (closedInfo.reason ??
              (closedInfo.resolution !== undefined
                ? "resolved"
                : closedInfo.superseded !== undefined
                  ? closedInfo.superseded.reason
                  : "closed"));
        setActionError(s.pendingClosedErrorBanner(detailText));
        onPendingMutated?.();
        await loadDetail();
        return;
      }
      if (err instanceof WebError && err.code === "read_first") {
        setActionError(s.pendingReadFirstBanner);
        return;
      }
      if (err instanceof WebError && err.status === 403 && err.code === "insufficient_scope") {
        setMismatchNotice(false);
        setReviewAcknowledged(false);
        setRejectedDecisions((prev) => new Set([...prev, decision]));
        setActionError(s.pendingForbiddenBanner);
        // Re-fetch details so updated `user_session_only` / `confirm_url` / CLI guidance appears.
        await loadDetail();
        return;
      }
      setActionError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      // Another deletion of the same row may have been carried out by now: the item says so.
      if (detail?.type === "deletion") await loadDetail();
    } finally {
      setSubmitting(false);
    }
  };

  useViewerTitle(locale, notFound ? s.notFoundTitle : s.pendingHeading);
  if (notFound) {
    return <NotFoundView locale={locale} onGoHome={onGoPendingList} />;
  }

  return (
    <div className="wv-list-page">
      <Breadcrumb
        above={[{ label: s.pendingBackToList, href: pendingListPath(), onOpen: onGoPendingList }]}
        locale={locale}
      />
      <ActivityBanner
        hasUpdates={activity.hasUpdates}
        restored={activity.restored}
        locale={locale}
        refreshing={loading}
        onRefresh={handleManualRefresh}
      />

      <div className="wv-list-head">
        <div className="wv-title-row">
          <h1>{detail === null ? s.pendingHeading : s.pendingTypeLabels[detail.type]}</h1>
          {detail !== null && (
            <span
              className={`wv-mark-chip ${
                detail.status === "open"
                  ? "is-warn"
                  : detail.status === "resolved"
                    ? "is-good"
                    : "is-neutral"
              }`}
            >
              {s.pendingStatusLabels[detail.status]}
            </span>
          )}
        </div>
        <button
          type="button"
          className="wv-btn wv-btn-sm wv-btn-ghost"
          aria-label={s.activityRefreshBtn}
          title={s.activityRefreshBtn}
          disabled={loading}
          onClick={handleManualRefresh}
        >
          <RefreshIcon />
        </button>
      </div>

      {loadError !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{errorText(loadError, locale)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadDetail()}>
            {s.retry}
          </button>
        </div>
      )}

      {actionError !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <UncancelledNote
            of={uncancelled}
            message={actionError}
            locale={locale}
            timeZone={shape.timeZone}
            onOpenPendingItem={onOpenPendingItem}
          />
        </div>
      )}

      {actionNotice !== null && (
        <div
          className={`wv-banner ${
            actionNotice.tone === "bad"
              ? "wv-banner-bad"
              : actionNotice.tone === "warn"
                ? "wv-banner-warn"
                : "wv-banner-good"
          }`}
          role={actionNotice.tone === "good" ? "status" : "alert"}
        >
          <span>{actionNotice.text}</span>
        </div>
      )}
      <CameBackNote rows={actionNotice?.rows} locale={locale} />
      <DeletionOrderNote
        text={s.deletionStillPending}
        deletions={actionNotice?.left}
        locale={locale}
        timeZone={shape.timeZone}
        onOpenPendingItem={onOpenPendingItem}
      />

      {loading && detail === null ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : detail !== null ? (
        <PendingDetailContent
          detail={detail}
          shape={shape}
          sessionMode={sessionMode}
          locale={locale}
          nowMs={nowMs}
          selectedCandidate={selectedCandidate}
          note={note}
          submitting={submitting}
          copiedCommand={copiedCommand}
          mismatchNotice={mismatchNotice}
          reviewAcknowledged={reviewAcknowledged}
          mismatchBoxRef={mismatchBoxRef}
          rejectedDecisions={rejectedDecisions}
          onToggleReviewAck={setReviewAcknowledged}
          onSelectCandidate={setSelectedCandidate}
          onNoteChange={setNote}
          onSubmitDecision={(dec) => void handleSubmitDecision(dec)}
          onCopyCommand={handleCopyCommand}
          onOpenPendingItem={onOpenPendingItem}
        />
      ) : null}
    </div>
  );
}
