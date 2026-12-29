// Row/entity detail page (`/slots/{slot_id}/tables/{table_id}/rows/{id}`, #639).
// Resolves `(slotId, tableId)` via `resolveTableById`, dispatches `row` (`r_...`) vs `entity`
// (`e_...`) by table temporal type and ID prefix, and normalizes missing/mismatched/empty/404
// to the single neutral `NotFoundView`. Renders current values with all marks, `history.timeline`,
// `history.as_of`, and clickable `sources.get` drawer (respecting the 50-item cap).

import type {
  AsOfParams,
  AsOfResult,
  Row,
  SourceRef,
  TimelineEntry,
  TimelineField,
  TimelineParams,
  TimelineResult,
} from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import { type OfOneTable, type WebClient, WebError } from "../client.ts";
import { useActivityPoll } from "../hooks/useActivityPoll.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, qualifiedTableName, shortTableName } from "../labels.ts";
import { dispatchRecordTarget, formatRecordValue, isDeletedValue } from "../record-format.ts";
import { RequestGate } from "../request-gate.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { ActivityBanner } from "./ActivityBanner.tsx";
import { RefreshIcon } from "./Icons.tsx";
import { MarksBadges } from "./MarksBadges.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { SourceDrawer } from "./SourceDrawer.tsx";
import { DeletedValue, InstantText, segmentText, valueHover, ZoneNote } from "./Zones.tsx";

function tableKindLabel(kind: "base" | "derived" | "linked", locale: ViewerLocale): string {
  const s = getStrings(locale);
  if (kind === "derived") return s.tableKindDerived;
  if (kind === "linked") return s.tableKindLinked;
  return s.tableKindBase;
}

function parseAsOfInput(raw: string): number | string | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num >= 0 ? num : undefined;
  }
  const dt = new Date(trimmed);
  if (!Number.isNaN(dt.getTime()) && trimmed.includes("T")) {
    return trimmed;
  }
  return undefined;
}

function viaLabel(via: TimelineEntry["via"], locale: ViewerLocale): string | undefined {
  if (via === undefined) return undefined;
  const s = getStrings(locale);
  if ("resolve" in via) return s.rowHistoryViaResolve(via.decision);
  if ("deletion" in via) return s.rowHistoryViaDeletion(via.action);
  if ("undo" in via) return s.rowHistoryViaUndo(via.undo);
  return s.rowHistoryViaSchema(via.schema.sv);
}

function flattenTimelineField(item: TimelineField | TimelineField[]): TimelineField[] {
  return Array.isArray(item) ? item : [item];
}

function SourceLinks({
  sources,
  locale,
  onOpenSource,
}: {
  readonly sources: readonly SourceRef[];
  readonly locale: ViewerLocale;
  readonly onOpenSource: (sourceId: string) => void;
}) {
  if (sources.length === 0) return null;
  const s = getStrings(locale);
  return (
    <div className="wv-source-links">
      {sources.map((src) => (
        <button
          key={src.id}
          type="button"
          className={`wv-source-chip ${src.removed === true ? "is-removed" : ""}`}
          onClick={() => onOpenSource(src.id)}
        >
          <span className="wv-mono-text num">{src.id}</span>
          <span className="wv-source-chip-kind">{src.kind}</span>
          {src.correction === true && <span>· {s.sourceCorrectionBadge}</span>}
          {src.removed === true && <span>· {s.rowHistoryRemoved}</span>}
        </button>
      ))}
    </div>
  );
}

/** Pure presentational card for one `history.timeline` entry, using localized field labels and typed value formatting. */
export function TimelineEntryCard({
  entry,
  fieldMap,
  timeZone,
  locale,
  onInspectSeq,
  onOpenSource,
}: {
  readonly entry: TimelineEntry;
  readonly fieldMap: ReadonlyMap<string, BrowsingCatalogTable["fields"][number]>;
  readonly timeZone: string;
  readonly locale: ViewerLocale;
  readonly onInspectSeq: (seq: number) => void;
  readonly onOpenSource: (sourceId: string) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const viaText = viaLabel(entry.via, locale);

  return (
    <article className="wv-rev-item">
      <div className="wv-rev-top">
        <div className="wv-rev-title num">
          <span>#{entry.seq}</span>
          <span className="wv-meta-chip">{entry.intent}</span>
          {viaText !== undefined && <span className="wv-meta-chip">{viaText}</span>}
        </div>
        <div className="wv-timeline-actions">
          <span className="wv-rev-meta num">
            {who(entry.actor)} ·{" "}
            <InstantText at={entry.recorded_at} timeZone={timeZone} locale={locale} />
          </span>
          <button
            type="button"
            className="wv-btn wv-btn-sm wv-btn-ghost"
            onClick={() => onInspectSeq(entry.seq)}
          >
            {s.rowInspectSeq(entry.seq)}
          </button>
        </div>
      </div>

      {entry.valid !== undefined && (
        <div className="wv-rev-meta num">{segmentText(entry.valid, locale, timeZone)}</div>
      )}

      {entry.dropped_fields === true && (
        <div className="wv-hint-text">{s.rowHistoryDroppedFields}</div>
      )}

      <div className="wv-timeline-fields">
        {Object.entries(entry.fields).map(([fieldName, rawChange]) => {
          const fieldMeta = fieldMap.get(fieldName);
          const displayName =
            fieldMeta !== undefined
              ? pickDisplayName(fieldMeta.label, fieldName, locale)
              : fieldName;
          const formatOpts = {
            ...(fieldMeta !== undefined ? { fieldType: fieldMeta.type } : {}),
            ...(fieldMeta?.unit !== undefined ? { unit: fieldMeta.unit } : {}),
            timeZone,
          };
          const items = flattenTimelineField(rawChange);
          return items.map((item) => {
            // Existence is no field: said as what the item did, in the words of `history_changes`.
            const existence =
              fieldName !== "*"
                ? undefined
                : item.exists === undefined
                  ? s.rowHistoryExistence
                  : item.exists
                    ? s.rowHistoryRecordRestored
                    : s.rowHistoryRecordRevoked;
            const allSources = [...(item.sources?.value ?? []), ...(item.sources?.operation ?? [])];
            return (
              <div
                key={`${entry.seq}-${fieldName}-${item.result}-${item.valid?.valid_from ?? ""}-${item.valid?.valid_to ?? ""}`}
                className="wv-tl-field"
              >
                <div className="wv-tl-field-top">
                  <span
                    className={
                      existence === undefined && displayName === fieldName
                        ? "wv-mono-text wv-field-display"
                        : "wv-field-display"
                    }
                  >
                    {existence ?? displayName}
                  </span>
                  {displayName !== fieldName && <span className="wv-mono-sub">{fieldName}</span>}
                  <span className="wv-meta-chip">{item.result}</span>
                  {item.no_value === true && (
                    <span className="wv-meta-chip">{s.rowHistoryNoValue}</span>
                  )}
                  {item.uncovered === true && (
                    <span className="wv-meta-chip">{s.rowHistoryUncovered}</span>
                  )}
                  {item.removed === true && (
                    <span className="wv-mark-chip is-bad">{s.rowHistoryRemoved}</span>
                  )}
                </div>
                {(item.before !== undefined || item.after !== undefined) && (
                  <div className="wv-tl-diff num">
                    {item.before !== undefined && (
                      <span>
                        {s.rowHistoryBefore}: {formatRecordValue(item.before, locale, formatOpts)}
                      </span>
                    )}
                    {item.before !== undefined && item.after !== undefined && (
                      <span aria-hidden="true"> → </span>
                    )}
                    {item.after !== undefined && (
                      <span>
                        {s.rowHistoryAfter}: {formatRecordValue(item.after, locale, formatOpts)}
                      </span>
                    )}
                  </div>
                )}
                {allSources.length > 0 && (
                  <div className="wv-tl-sources">
                    <span className="wv-meta-k">{s.rowHistorySources}: </span>
                    <SourceLinks sources={allSources} locale={locale} onOpenSource={onOpenSource} />
                  </div>
                )}
              </div>
            );
          });
        })}
      </div>

      {entry.premises !== undefined && entry.premises.length > 0 && (
        <div className="wv-tl-premises">
          <span className="wv-meta-k">{s.rowHistoryPremises}: </span>
          {entry.premises.map((p) => (
            <span
              key={
                "hidden" in p
                  ? `tl-p-hidden-${entry.seq}-${p.state}-${p.since ?? "0"}`
                  : `tl-p-${entry.seq}-${p.target.table}-${p.target.row ?? p.target.entity ?? ""}-${p.ver}`
              }
              className="wv-meta-chip num"
            >
              {"hidden" in p
                ? s.rowPremiseHidden(p.state)
                : s.rowPremiseVisible(p.target.table, p.state, p.ver)}
            </span>
          ))}
        </div>
      )}
    </article>
  );
}

export function RowDetailPage({
  client,
  slotId,
  tableId,
  rowId,
  locale,
  onGoSlots,
  onOpenSlot,
  onOpenTable,
  onOpenPendingItem,
  onPendingMutated,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slotId: string;
  readonly tableId: string;
  readonly rowId: string;
  readonly locale: ViewerLocale;
  readonly onGoSlots: () => void;
  readonly onOpenSlot: (slotId: string) => void;
  readonly onOpenTable: (slotId: string, tableId: string) => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onPendingMutated?: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);

  const [slot, setSlot] = useState<BrowsingCatalogSlot | null>(null);
  const [table, setTable] = useState<BrowsingCatalogTable | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"values" | "history">("values");
  const [historyMode, setHistoryMode] = useState<"timeline" | "as_of">("timeline");

  const [timeline, setTimeline] = useState<TimelineResult | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const [asOfInput, setAsOfInput] = useState("");
  const [asOfValidAt, setAsOfValidAt] = useState("");
  const [asOfError, setAsOfError] = useState<string | null>(null);
  const [asOfLoading, setAsOfLoading] = useState(false);
  const [asOfResult, setAsOfResult] = useState<AsOfResult | null>(null);

  const [openSourceId, setOpenSourceId] = useState<string | null>(null);

  const recordKey = `${slotId}/${tableId}/${rowId}`;
  const activeKeyRef = useRef(recordKey);
  activeKeyRef.current = recordKey;

  const recordGateRef = useRef<RequestGate | null>(null);
  const timelineGateRef = useRef<RequestGate | null>(null);
  const asOfGateRef = useRef<RequestGate | null>(null);
  if (recordGateRef.current === null) recordGateRef.current = new RequestGate();
  if (timelineGateRef.current === null) timelineGateRef.current = new RequestGate();
  if (asOfGateRef.current === null) asOfGateRef.current = new RequestGate();

  const tableFieldMap = useMemo(() => {
    const map = new Map<string, BrowsingCatalogTable["fields"][number]>();
    for (const f of table?.fields ?? []) map.set(f.name, f);
    return map;
  }, [table]);

  const loadRecord = useCallback(async () => {
    const gate = recordGateRef.current;
    if (gate === null) return;
    const reqKey = activeKeyRef.current;
    const req = gate.start(reqKey);
    setLoading(true);
    setNotFound(false);
    setError(null);
    try {
      const resolved = await client.getTableById(slotId, tableId, req.signal);
      if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
      if (resolved === undefined) {
        setSlot(null);
        setTable(null);
        setRows([]);
        setNotFound(true);
        return;
      }
      const detail = resolved.table;
      const target = dispatchRecordTarget(detail.kind, detail.time?.type, rowId);
      if (target === undefined) {
        setSlot(null);
        setTable(null);
        setRows([]);
        setNotFound(true);
        return;
      }
      const queryRes = await client.queryTable(
        {
          table: qualifiedTableName(detail),
          detail: "detailed",
          ...(target.kind === "row" ? { row: target.row } : { entity: target.entity }),
        },
        req.signal,
      );
      if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
      if (queryRes.rows.length === 0) {
        setSlot(null);
        setTable(null);
        setRows([]);
        setNotFound(true);
        return;
      }
      setSlot(resolved.slot);
      setTable(detail);
      setRows(queryRes.rows);
    } catch (err) {
      if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      if (
        err instanceof WebError &&
        (err.status === 404 ||
          (err.status === 400 &&
            err.code === "invalid_argument" &&
            (err.reason === "malformed" ||
              err.reason === "not_state_table" ||
              err.reason === "derived_table" ||
              err.reason === "linked_table")))
      ) {
        setSlot(null);
        setTable(null);
        setRows([]);
        setNotFound(true);
        return;
      }
      setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      if (req.isCurrent() && activeKeyRef.current === reqKey) setLoading(false);
    }
  }, [client, onUnauthorized, rowId, slotId, tableId]);

  useEffect(() => {
    timelineGateRef.current?.setScope(recordKey);
    asOfGateRef.current?.setScope(recordKey);
    setSlot(null);
    setTable(null);
    setRows([]);
    setActiveTab("values");
    setHistoryMode("timeline");
    setTimeline(null);
    setTimelineLoading(false);
    setTimelineError(null);
    setAsOfInput("");
    setAsOfValidAt("");
    setAsOfResult(null);
    setAsOfLoading(false);
    setAsOfError(null);
    setOpenSourceId(null);
    void loadRecord();
    return () => {
      recordGateRef.current?.abort();
      timelineGateRef.current?.abort();
      asOfGateRef.current?.abort();
    };
  }, [loadRecord, recordKey]);

  const loadTimeline = useCallback(
    async (cursor?: string) => {
      const gate = timelineGateRef.current;
      if (gate === null || table === null || table.kind === "linked") return;
      const target = dispatchRecordTarget(table.kind, table.time?.type, rowId);
      if (target === undefined) return;
      const reqKey = activeKeyRef.current;
      const req = gate.start(reqKey);
      setTimelineLoading(true);
      setTimelineError(null);
      try {
        const params: OfOneTable<TimelineParams> = {
          mode: "timeline",
          table: qualifiedTableName(table),
          expand_sources: true,
          limit: 20,
          ...(cursor !== undefined ? { cursor } : {}),
          ...(target.kind === "row" ? { row: target.row } : { entity: target.entity }),
        };
        const res = await client.history(params, req.signal);
        if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
        setTimeline((prev) =>
          cursor !== undefined && prev !== null
            ? { ...res, entries: [...prev.entries, ...res.entries] }
            : res,
        );
      } catch (err) {
        if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        setTimelineError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        if (req.isCurrent() && activeKeyRef.current === reqKey) setTimelineLoading(false);
      }
    },
    [client, onUnauthorized, rowId, table],
  );

  useEffect(() => {
    if (
      activeTab === "history" &&
      historyMode === "timeline" &&
      timeline === null &&
      table !== null &&
      table.kind !== "linked" &&
      !timelineLoading &&
      timelineError === null
    ) {
      void loadTimeline();
    }
  }, [activeTab, historyMode, loadTimeline, table, timeline, timelineError, timelineLoading]);

  const runAsOf = async (overridePoint?: number | string) => {
    const gate = asOfGateRef.current;
    if (gate === null || table === null || table.kind === "linked") return;
    const target = dispatchRecordTarget(table.kind, table.time?.type, rowId);
    if (target === undefined) return;
    const point = overridePoint !== undefined ? overridePoint : parseAsOfInput(asOfInput);
    if (point === undefined) {
      setAsOfError(s.rowHistoryAsOfInvalid);
      return;
    }
    if (overridePoint !== undefined) {
      setAsOfInput(String(overridePoint));
      setHistoryMode("as_of");
    }
    const reqKey = activeKeyRef.current;
    const req = gate.start(reqKey);
    setAsOfLoading(true);
    setAsOfError(null);
    try {
      const params: OfOneTable<AsOfParams> = {
        mode: "as_of",
        table: qualifiedTableName(table),
        as_of: point,
        detail: "detailed",
        ...(asOfValidAt.trim() !== "" ? { valid_at: asOfValidAt.trim() } : {}),
        ...(target.kind === "row" ? { row: target.row } : { entity: target.entity }),
      };
      const res = await client.history(params, req.signal);
      if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
      setAsOfResult(res);
    } catch (err) {
      if (!req.isCurrent() || activeKeyRef.current !== reqKey) return;
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      setAsOfError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
    } finally {
      if (req.isCurrent() && activeKeyRef.current === reqKey) setAsOfLoading(false);
    }
  };

  const activity = useActivityPoll({
    client,
    slot: slot?.slot,
    slotId: slot?.slot_id,
    tableId: table?.table_id,
    enabled: slot !== null && table !== null && !notFound,
    onUnauthorized,
  });

  const handleManualRefresh = () => {
    activity.dismissAndAcknowledge();
    void loadRecord();
    if (activeTab === "history" && historyMode === "timeline" && table?.kind !== "linked") {
      void loadTimeline();
    }
  };

  useViewerTitle(locale, notFound ? s.notFoundTitle : s.rowDetailHeading);
  if (loading && table === null) {
    return <div className="ss-empty-compact">{s.loading}</div>;
  }

  if (notFound) {
    return <NotFoundView locale={locale} onGoHome={onGoSlots} />;
  }

  if (table === null || slot === null) {
    return (
      <div className="wv-banner wv-banner-bad" role="alert">
        <span>{error ?? s.genericErrorTitle}</span>
        <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadRecord()}>
          {s.retry}
        </button>
      </div>
    );
  }

  const rawShort = shortTableName(table.table, slot.slot);
  const tableDisplayName = pickDisplayName(table.label, rawShort, locale);
  const firstRow = rows[0];
  const isState = table.time?.type === "state";

  // A record as it was is in the schema version of its time: a field added since is not in it, and
  // was not deleted. Where the versions differ, another stretch that gives the field shows it was there.
  const wasThere = (field: string, historical: boolean) =>
    !historical ||
    asOfResult === null ||
    asOfResult.sv === table.sv ||
    asOfResult.rows.some((r) => r.values[field] !== undefined);

  const renderRowValuesBlock = (row: Row, historical: boolean) => (
    <section
      key={`${row.row ?? row.entity ?? "group"}-${row.valid_from ?? "all"}-${row.ver ?? ""}`}
      className="wv-record-card"
    >
      <div className="wv-record-card-head">
        <div className="wv-detail-title-row">
          {isState && (
            <h2 className="wv-record-seg-title num">{segmentText(row, locale, table.timezone)}</h2>
          )}
          {historical && <span className="wv-meta-chip">{s.rowHistoricalBadge}</span>}
          {row.ver !== undefined && (
            <span className="wv-mono-id num">{s.recordsVerLabel(row.ver)}</span>
          )}
          {row.changed_by !== undefined && (
            <span className="wv-rev-meta">{s.recordsChangedBy(who(row.changed_by, "within"))}</span>
          )}
        </div>
        <MarksBadges
          marks={row.marks}
          inputMarks={row.input_marks}
          locale={locale}
          onOpenPendingItem={onOpenPendingItem}
        />
      </div>

      <div className="wv-table-scroll">
        <table className="wv-schema-table">
          <thead>
            <tr>
              <th>{s.fieldColName}</th>
              <th>{s.rowFieldColValue}</th>
              <th>{s.rowFieldColMeta}</th>
            </tr>
          </thead>
          <tbody>
            {table.fields.map((field) => {
              const display = pickDisplayName(field.label, field.name, locale);
              const meta = row.detail?.fields[field.name];
              return (
                <tr key={field.name}>
                  <td>
                    <div className="wv-field-display">{display}</div>
                    {display !== field.name && <div className="wv-mono-sub">{field.name}</div>}
                  </td>
                  <td
                    className={
                      field.type === "integer" ||
                      field.type === "decimal" ||
                      field.type === "quantity"
                        ? "num"
                        : undefined
                    }
                    title={valueHover(row.values[field.name], field.type, locale, table.timezone)}
                  >
                    {isDeletedValue(row.values[field.name], row.marks) &&
                    wasThere(field.name, historical) ? (
                      <DeletedValue locale={locale} />
                    ) : (
                      formatRecordValue(row.values[field.name], locale, {
                        fieldType: field.type,
                        ...(field.unit !== undefined ? { unit: field.unit } : {}),
                        timeZone: table.timezone,
                      })
                    )}
                  </td>
                  <td>
                    <div className="wv-field-meta-cell">
                      {meta?.level !== undefined && (
                        <span className="wv-meta-chip">{s.rowLevelLabel(meta.level)}</span>
                      )}
                      {meta?.literal !== undefined && (
                        <span className="wv-meta-chip">{s.rowLiteralLabel(meta.literal)}</span>
                      )}
                      {meta?.ref !== undefined && (
                        <div className="wv-field-sub">
                          <span className="wv-meta-k">{s.rowRefSummaryLabel}: </span>
                          <span className="wv-mono-text">
                            {Object.entries(meta.ref.values)
                              .map(([k, v]) => `${k}=${formatRecordValue(v, locale)}`)
                              .join(", ")}
                          </span>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {row.detail?.premises !== undefined && row.detail.premises.length > 0 && (
        <div className="wv-premises-box">
          <h3>{s.rowPremisesHeading}</h3>
          <ul className="wv-premises-list">
            {row.detail.premises.map((p) => (
              <li
                key={
                  "hidden" in p
                    ? `premise-hidden-${p.state}-${p.since ?? "0"}-${p.fields.join(",")}`
                    : `premise-${p.premise.table}-${p.premise.row ?? p.premise.entity ?? ""}-${p.seen}-${p.fields.join(",")}`
                }
                className="wv-rev-meta num"
              >
                {"hidden" in p
                  ? s.rowPremiseHidden(p.state)
                  : s.rowPremiseVisible(p.premise.table, p.state, p.seen)}
                {p.since !== undefined ? ` · #${p.since}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );

  return (
    <div className="wv-browsing-page">
      <nav className="wv-breadcrumb" aria-label="Breadcrumb">
        <button type="button" className="wv-crumb-link" onClick={onGoSlots}>
          {s.navSlots}
        </button>
        <span className="wv-crumb-sep" aria-hidden="true">
          /
        </span>
        <button type="button" className="wv-crumb-link" onClick={() => onOpenSlot(slot.slot_id)}>
          {slot.slot}
        </button>
        <span className="wv-crumb-sep" aria-hidden="true">
          /
        </span>
        <button
          type="button"
          className="wv-crumb-link"
          onClick={() => onOpenTable(slot.slot_id, table.table_id)}
        >
          {tableDisplayName}
        </button>
        <span className="wv-crumb-sep" aria-hidden="true">
          /
        </span>
        <span className="wv-crumb-current wv-mono-text num">{rowId}</span>
      </nav>

      <header className="wv-detail-head">
        <div className="wv-detail-title-col">
          <div className="wv-detail-title-row">
            <h1 className="wv-detail-title wv-mono-text num">{rowId}</h1>
            <span className={`wv-kind-pill is-${table.kind}`}>
              {tableKindLabel(table.kind, locale)}
            </span>
            {firstRow?.ver !== undefined && (
              <span className="wv-mono-id num">{s.recordsVerLabel(firstRow.ver)}</span>
            )}
          </div>
          <p className="wv-browsing-desc">
            {tableDisplayName} · {qualifiedTableName(table)}
          </p>
        </div>
        <div className="wv-detail-actions">
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={s.refreshNow}
            title={s.refreshNow}
            disabled={loading}
            onClick={handleManualRefresh}
          >
            <RefreshIcon className={loading ? "wv-spin" : undefined} />
          </button>
        </div>
      </header>

      <ActivityBanner
        hasUpdates={activity.hasUpdates}
        restored={activity.restored}
        locale={locale}
        refreshing={loading}
        onRefresh={handleManualRefresh}
      />

      {/* A source's details, opened over the page, have instants of the device's time zone. */}
      <ZoneNote timeZone={table.timezone} locale={locale} />

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadRecord()}>
            {s.retry}
          </button>
        </div>
      )}

      <div className="wv-subtabs" role="tablist" aria-label={rowId}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "values"}
          className={`wv-subtab ${activeTab === "values" ? "is-active" : ""}`}
          onClick={() => setActiveTab("values")}
        >
          <span>{s.rowTabValues}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          className={`wv-subtab ${activeTab === "history" ? "is-active" : ""}`}
          onClick={() => setActiveTab("history")}
        >
          <span>{s.rowTabHistory}</span>
        </button>
      </div>

      {activeTab === "values" ? (
        <div className="wv-records-stack">
          {rows.map((row) => renderRowValuesBlock(row, row.historical === true))}
        </div>
      ) : table.kind === "linked" ? (
        <section className="wv-center-stage">
          <p>{s.rowLinkedNoHistory}</p>
        </section>
      ) : (
        <div className="wv-records-stack">
          <div className="wv-mode-pills" role="tablist" aria-label={s.rowTabHistory}>
            <button
              type="button"
              role="tab"
              aria-selected={historyMode === "timeline"}
              className={`wv-btn wv-btn-sm ${historyMode === "timeline" ? "wv-btn-primary" : ""}`}
              onClick={() => setHistoryMode("timeline")}
            >
              {s.rowHistoryTimeline}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={historyMode === "as_of"}
              className={`wv-btn wv-btn-sm ${historyMode === "as_of" ? "wv-btn-primary" : ""}`}
              onClick={() => setHistoryMode("as_of")}
            >
              {s.rowHistoryAsOf}
            </button>
          </div>

          {historyMode === "timeline" ? (
            <div className="wv-records-stack">
              {timeline?.partially_deleted === true && (
                <div className="wv-banner wv-banner-warn" role="status">
                  <span>{s.rowHistoryPartialDeleted}</span>
                </div>
              )}

              {timelineError !== null && (
                <div className="wv-banner wv-banner-bad" role="alert">
                  <span>{timelineError}</span>
                  <button
                    type="button"
                    className="wv-btn wv-btn-sm"
                    onClick={() => void loadTimeline()}
                  >
                    {s.retry}
                  </button>
                </div>
              )}

              {timelineLoading && timeline === null ? (
                <div className="ss-empty-compact">{s.loading}</div>
              ) : timeline === null || timeline.entries.length === 0 ? (
                <div className="ss-empty-compact">{s.rowNoHistory}</div>
              ) : (
                <>
                  <div className="wv-timeline-list">
                    {timeline.entries.map((entry) => (
                      <TimelineEntryCard
                        key={entry.seq}
                        entry={entry}
                        fieldMap={tableFieldMap}
                        timeZone={timeline.timezone}
                        locale={locale}
                        onInspectSeq={(seq) => void runAsOf(seq)}
                        onOpenSource={setOpenSourceId}
                      />
                    ))}
                  </div>

                  {timeline.next_cursor !== undefined && (
                    <div className="wv-load-more">
                      <button
                        type="button"
                        className="wv-btn"
                        disabled={timelineLoading}
                        onClick={() => void loadTimeline(timeline.next_cursor)}
                      >
                        {timelineLoading ? s.loading : s.loadMore}
                      </button>
                    </div>
                  )}

                  {timeline.reads !== undefined && timeline.reads.length > 0 && (
                    <section className="wv-section-block">
                      <div className="wv-section-head">
                        <h3>{s.rowHistoryReadsHeading}</h3>
                        <span className="wv-section-count num">{timeline.reads.length}</span>
                      </div>
                      <div className="wv-produced-list">
                        {timeline.reads.map((r) => (
                          <div key={r.read} className="wv-rev-meta num">
                            {who(r.actor)} · #{r.seq} ·{" "}
                            <InstantText at={r.at} timeZone={timeline.timezone} locale={locale} />
                            {r.task !== undefined ? ` · ${r.task}` : ""}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="wv-records-stack">
              <form
                className="wv-filter-panel"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAsOf();
                }}
              >
                <div className="wv-filter-row">
                  <label className="wv-field">
                    <span>{s.rowHistoryAsOfInputLabel}</span>
                    <input
                      type="text"
                      className="wv-input"
                      placeholder={s.rowHistoryAsOfInputPlaceholder}
                      value={asOfInput}
                      onChange={(e) => setAsOfInput(e.target.value)}
                    />
                  </label>
                  {isState && (
                    <label className="wv-field">
                      <span>{s.rowHistoryAsOfValidAtLabel}</span>
                      <input
                        type="text"
                        className="wv-input"
                        placeholder="2026-12-01"
                        value={asOfValidAt}
                        onChange={(e) => setAsOfValidAt(e.target.value)}
                      />
                    </label>
                  )}
                  <button
                    type="submit"
                    className="wv-btn wv-btn-sm wv-btn-primary wv-asof-submit"
                    disabled={asOfLoading}
                  >
                    {asOfLoading ? s.loading : s.rowHistoryAsOfApply}
                  </button>
                </div>
              </form>

              {asOfError !== null && (
                <div className="wv-banner wv-banner-bad" role="alert">
                  <span>{asOfError}</span>
                </div>
              )}

              {asOfResult !== null && (
                <div className="wv-records-stack">
                  <div
                    className="wv-meta-chip num"
                    title={
                      asOfResult.as_of.recorded_at !== undefined
                        ? formatInstantFull(
                            asOfResult.as_of.recorded_at,
                            locale,
                            asOfResult.timezone,
                          )
                        : undefined
                    }
                  >
                    {s.rowHistoryAsOfMeta(
                      asOfResult.as_of.seq,
                      asOfResult.as_of.recorded_at !== undefined
                        ? formatInstantShort(asOfResult.as_of.recorded_at, locale, {
                            includeYear: true,
                            timeZone: asOfResult.timezone,
                          })
                        : undefined,
                    )}
                  </div>
                  {asOfResult.partially_deleted === true && (
                    <div className="wv-banner wv-banner-warn" role="status">
                      <span>{s.recordsPartialDeletedNotice}</span>
                    </div>
                  )}
                  {asOfResult.rows.length === 0 ? (
                    <div className="ss-empty-compact">{s.rowHistoryAsOfEmpty}</div>
                  ) : (
                    asOfResult.rows.map((r) => renderRowValuesBlock(r, true))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {openSourceId !== null && (
        <SourceDrawer
          client={client}
          sourceId={openSourceId}
          locale={locale}
          timeZone={table.timezone}
          onClose={() => setOpenSourceId(null)}
          onOpenPendingItem={onOpenPendingItem}
          onPendingMutated={onPendingMutated}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}
