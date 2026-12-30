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
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import { type OfOneTable, type WebClient, WebError } from "../client.ts";
import { errorText } from "../error-text.ts";
import { useActivityPoll } from "../hooks/useActivityPoll.ts";
import { Me, useWho } from "../hooks/useWho.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { fieldLabel, pickDisplayName, qualifiedTableName, shortTableName } from "../labels.ts";
import { dispatchRecordTarget, formatRecordValue, isDeletedValue } from "../record-format.ts";
import { isNumberField, kindTones, recordTitle, titleFieldOf } from "../record-view.ts";
import { type HistoryState, historyStateOf, listKey } from "../records-history.ts";
import { RequestGate } from "../request-gate.ts";
import { slotPath, slotsPath, tablePath } from "../routes.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { ActivityBanner } from "./ActivityBanner.tsx";
import { Breadcrumb } from "./Breadcrumb.tsx";
import { RefreshIcon } from "./Icons.tsx";
import { MarksBadges } from "./MarksBadges.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { RecordReading } from "./RecordReading.tsx";
import { RecordValue } from "./RecordValue.tsx";
import { SourceDrawer } from "./SourceDrawer.tsx";
import { Tabs } from "./Tabs.tsx";
import { InstantText, segmentText, valueHover, ZoneNote } from "./Zones.tsx";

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
          <span className="wv-source-chip-kind">{s.browse.sourceKind(src.kind)}</span>
          {src.correction === true && <span>· {s.sourceCorrectionBadge}</span>}
          {src.removed === true && <span>· {s.rowHistoryRemoved}</span>}
        </button>
      ))}
    </div>
  );
}

/** How many fields of a write are shown at first. */
const MANY_FIELDS = 8;

/** The sources of one change, each once. */
function sourcesOf(item: TimelineField): readonly SourceRef[] {
  const all = [...(item.sources?.value ?? []), ...(item.sources?.operation ?? [])];
  return all.filter((src, at) => all.findIndex((x) => x.id === src.id) === at);
}

/** What a change is besides its value. */
function TimelineItemChips({
  item,
  locale,
}: {
  readonly item: TimelineField;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  // In effect goes without saying where there is a value, or an existence, that shows it.
  const plain =
    item.result === "applied" &&
    (item.before !== undefined || item.after !== undefined || item.exists !== undefined);
  const chips = [
    ...(plain || item.removed === true ? [] : [s.browse.result(item.result)]),
    ...(item.no_value === true ? [s.rowHistoryNoValue] : []),
    ...(item.uncovered === true ? [s.rowHistoryUncovered] : []),
  ];
  if (chips.length === 0 && item.removed !== true) return null;
  return (
    <div className="wv-field-meta-cell">
      {chips.map((c) => (
        <span key={c} className="wv-meta-chip">
          {c}
        </span>
      ))}
      {item.removed === true && <span className="wv-mark-chip is-bad">{s.rowHistoryRemoved}</span>}
    </div>
  );
}

/** Pure presentational card for one `history.timeline` entry, using localized field labels and typed value formatting. */
export function TimelineEntryCard({
  entry,
  first = false,
  fieldMap,
  timeZone,
  locale,
  onInspectSeq,
  onOpenSource,
}: {
  readonly entry: TimelineEntry;
  /** The record began with it: a write by a key is an update also where it made the record. */
  readonly first?: boolean;
  readonly fieldMap: ReadonlyMap<string, BrowsingCatalogTable["fields"][number]>;
  readonly timeZone: string;
  readonly locale: ViewerLocale;
  readonly onInspectSeq: (seq: number) => void;
  readonly onOpenSource: (sourceId: string) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const viaText = viaLabel(entry.via, locale);
  const [all, setAll] = useState(false);
  const items = Object.entries(entry.fields).flatMap(([fieldName, change]) =>
    flattenTimelineField(change).map((item) => ({ fieldName, item, sources: sourcesOf(item) })),
  );
  // One write mostly has one source for all it says: named once, and at a field only where it differs.
  const common = (items[0]?.sources ?? []).filter((src) =>
    items.every((i) => i.sources.some((x) => x.id === src.id)),
  );
  const shown = all || items.length <= MANY_FIELDS + 1 ? items : items.slice(0, MANY_FIELDS);

  return (
    <article className="wv-rev-item">
      <div className="wv-rev-top">
        <div className="wv-rev-title num">
          <span>#{entry.seq}</span>
          <span className="wv-meta-chip">
            {s.browse.intent(first && entry.intent === "update" ? "insert" : entry.intent)}
          </span>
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

      {common.length > 0 && (
        <div className="wv-tl-sources">
          <span className="wv-meta-k">{s.browse.writeSources}: </span>
          <SourceLinks sources={common} locale={locale} onOpenSource={onOpenSource} />
        </div>
      )}

      <div className="wv-timeline-fields">
        {shown.map(({ fieldName, item, sources }) => {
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
          // Existence is no field: said as what the item did, in the words of `history_changes`.
          const existence =
            fieldName !== "*"
              ? undefined
              : item.exists === undefined
                ? s.rowHistoryExistence
                : item.exists
                  ? s.rowHistoryRecordRestored
                  : s.rowHistoryRecordRevoked;
          const own = sources.filter((src) => !common.some((c) => c.id === src.id));
          return (
            <div
              key={`${entry.seq}-${fieldName}-${item.result}-${item.valid?.valid_from ?? ""}-${item.valid?.valid_to ?? ""}`}
              className="wv-tl-field"
            >
              <span
                className="wv-field-display"
                title={existence === undefined ? fieldName : undefined}
              >
                {existence ?? displayName}
              </span>
              <div className="wv-tl-field-body">
                {item.before !== undefined && item.after !== undefined ? (
                  <div className="wv-tl-diff num">
                    <span>
                      {s.rowHistoryBefore}: {formatRecordValue(item.before, locale, formatOpts)}
                    </span>
                    <span aria-hidden="true"> → </span>
                    <span>
                      {s.rowHistoryAfter}: {formatRecordValue(item.after, locale, formatOpts)}
                    </span>
                  </div>
                ) : item.before !== undefined ? (
                  <div className="wv-tl-diff num">
                    {s.rowHistoryBefore}: {formatRecordValue(item.before, locale, formatOpts)}
                  </div>
                ) : item.after !== undefined ? (
                  <div className="wv-tl-diff num">
                    {formatRecordValue(item.after, locale, formatOpts)}
                  </div>
                ) : null}
                <TimelineItemChips item={item} locale={locale} />
                {own.length > 0 && (
                  <div className="wv-tl-sources">
                    <span className="wv-meta-k">{s.rowHistorySources}: </span>
                    <SourceLinks sources={own} locale={locale} onOpenSource={onOpenSource} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {shown.length < items.length && (
          <button
            type="button"
            className="wv-btn wv-btn-sm wv-btn-ghost wv-tl-more"
            onClick={() => setAll(true)}
          >
            {s.browse.moreFields(items.length - shown.length)}
          </button>
        )}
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

/** The ID of the record, for whoever asks an Agent about it. */
function RecordId({ id, locale }: { readonly id: string; readonly locale: ViewerLocale }) {
  const t = getStrings(locale).browse;
  const [copied, setCopied] = useState(false);
  return (
    <p className="wv-record-id">
      <span>{t.recordId}</span>
      <span className="wv-mono-id num">{id}</span>
      <button
        type="button"
        className="wv-btn wv-btn-sm wv-btn-ghost"
        onClick={() => {
          // Refused by the browser: the ID is on the page to select.
          navigator.clipboard?.writeText(id).then(
            () => setCopied(true),
            () => {},
          );
        }}
      >
        <span aria-live="polite">{copied ? t.copied : t.copyId}</span>
      </button>
    </p>
  );
}

/** Without a value, and not because a deletion took it. */
const isEmptyField = (row: Row, field: string): boolean =>
  (row.values[field] ?? null) === null && !isDeletedValue(row.values[field], row.marks);

/** The fields of a record: the empty ones, and what a value rests on, only when asked for. */
function RecordFields({
  row,
  table,
  locale,
  evidence,
  empties,
  wasThere,
}: {
  readonly row: Row;
  readonly table: BrowsingCatalogTable;
  readonly locale: ViewerLocale;
  readonly evidence: boolean;
  readonly empties: boolean;
  readonly wasThere: (field: string) => boolean;
}) {
  const s = getStrings(locale);
  const fields = table.fields.filter((f) => empties || !isEmptyField(row, f.name));
  return (
    <div className="wv-table-scroll">
      <table className="wv-schema-table wv-record-table">
        <thead>
          <tr>
            <th scope="col">{s.fieldColName}</th>
            <th scope="col">{s.rowFieldColValue}</th>
            {evidence && <th scope="col">{s.rowFieldColMeta}</th>}
          </tr>
        </thead>
        <tbody>
          {fields.map((field) => {
            const meta = row.detail?.fields[field.name];
            const value = row.values[field.name];
            return (
              <tr key={field.name}>
                <th scope="row" title={field.name}>
                  {pickDisplayName(field.label, field.name, locale)}
                </th>
                <td
                  className={isNumberField(field) ? "num" : undefined}
                  title={valueHover(value, field.type, locale, table.timezone)}
                >
                  <RecordValue
                    value={value}
                    field={field}
                    marks={row.marks}
                    locale={locale}
                    timeZone={table.timezone}
                    mayBeAbsent={!wasThere(field.name)}
                  />
                  {meta?.ref !== undefined && (
                    <div className="wv-field-sub">
                      <span className="wv-meta-k">{s.rowRefSummaryLabel}: </span>
                      {Object.entries(meta.ref.values)
                        .map(([k, v]) => `${k}=${formatRecordValue(v, locale)}`)
                        .join(", ")}
                    </div>
                  )}
                </td>
                {evidence && (
                  <td>
                    <div className="wv-field-meta-cell">
                      {meta?.level !== undefined && (
                        <span className="wv-meta-chip">{s.browse.level(meta.level)}</span>
                      )}
                      {meta?.literal !== undefined && (
                        <span className="wv-meta-chip">{s.browse.literal(meta.literal)}</span>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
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
  onStepRow,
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
  readonly onOpenTable: (slotId: string, tableId: string, state?: HistoryState) => void;
  /** Goes to another record of the table in this one's place. */
  readonly onStepRow: (rowId: string, state: HistoryState) => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onPendingMutated?: (() => void) | undefined;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);

  const [slot, setSlot] = useState<BrowsingCatalogSlot | null>(null);
  const [table, setTable] = useState<BrowsingCatalogTable | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  /** The record `rows` are of: another one's are shown, dimmed, until this one's are read. */
  const [rowsOf, setRowsOf] = useState(rowId);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [evidence, setEvidence] = useState(false);
  const [empties, setEmpties] = useState(false);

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
  /** The record whose values are on the page. */
  const loadedRef = useRef<string>(undefined);
  const me = useContext(Me);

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
      setRowsOf(rowId);
      loadedRef.current = reqKey;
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
      // What is on the page already stays, with the failure above it.
      if (loadedRef.current !== reqKey) {
        setRows([]);
        setRowsOf(rowId);
      }
      setError(err);
    } finally {
      if (req.isCurrent() && activeKeyRef.current === reqKey) setLoading(false);
    }
  }, [client, onUnauthorized, rowId, slotId, tableId]);

  useEffect(() => {
    timelineGateRef.current?.setScope(recordKey);
    asOfGateRef.current?.setScope(recordKey);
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
        setTimelineError(errorText(err, locale));
      } finally {
        if (req.isCurrent() && activeKeyRef.current === reqKey) setTimelineLoading(false);
      }
    },
    [client, locale, onUnauthorized, rowId, table],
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
      setAsOfError(errorText(err, locale, "moment"));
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

  const titleField = table === null ? undefined : titleFieldOf(table);
  const title =
    table === null || rowsOf !== rowId
      ? undefined
      : rows
          .map((r) => recordTitle(r, titleField, locale, table.timezone))
          .find((x) => x !== undefined);
  // Not by the record's title: the browser keeps a page's title, and it is a value of the user's.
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
        <span>{error === null ? s.genericErrorTitle : errorText(error, locale)}</span>
        <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadRecord()}>
          {s.retry}
        </button>
      </div>
    );
  }

  const rawShort = shortTableName(table.table, slot.slot);
  const tableDisplayName = pickDisplayName(table.label, rawShort, locale);
  const stale = rowsOf !== rowId;
  const from = historyStateOf(listKey(me, slotId, tableId));
  const ids = from.ids ?? [];
  const at = ids.indexOf(rowId);
  const step = (label: string, to: string | undefined) => (
    <button
      type="button"
      className="wv-btn wv-btn-sm"
      disabled={to === undefined}
      onClick={() => to !== undefined && onStepRow(to, from)}
    >
      {label}
    </button>
  );
  const isState = table.time?.type === "state";

  // A record as it was is in the schema version of its time: a field added since is not in it, and
  // was not deleted. Where the versions differ, another stretch that gives the field shows it was there.
  const wasThere = (field: string, historical: boolean) =>
    !historical ||
    asOfResult === null ||
    asOfResult.sv === table.sv ||
    asOfResult.rows.some((r) => r.values[field] !== undefined);

  // Of every stretch of the record: one switch shows them all.
  const emptyFields = table.fields.filter((f) => rows.some((r) => isEmptyField(r, f.name))).length;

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
          {row.changed_by !== undefined && (
            <span className="wv-rev-meta">{s.recordsChangedBy(who(row.changed_by, "within"))}</span>
          )}
          {evidence && row.ver !== undefined && (
            <span className="wv-mono-id num">{s.recordsVerLabel(row.ver)}</span>
          )}
          <button
            type="button"
            className="wv-btn wv-btn-sm wv-btn-ghost wv-record-toggle"
            aria-pressed={evidence}
            onClick={() => setEvidence((v) => !v)}
          >
            {evidence ? s.browse.hideEvidence : s.browse.showEvidence}
          </button>
        </div>
        <MarksBadges
          marks={row.marks}
          fieldLabel={(f) => fieldLabel(table, f, locale)}
          inputMarks={row.input_marks}
          locale={locale}
          onOpenPendingItem={onOpenPendingItem}
        />
      </div>

      {evidence || empties ? (
        <RecordFields
          row={row}
          table={table}
          locale={locale}
          evidence={evidence}
          empties={empties}
          wasThere={(field) => wasThere(field, historical)}
        />
      ) : (
        <RecordReading
          table={table}
          row={row}
          // Left out only where it says what the heading says: another stretch, or the record as it
          // was, may have had another title.
          titleField={
            title !== undefined && recordTitle(row, titleField, locale, table.timezone) === title
              ? titleField
              : undefined
          }
          kinds={kindTones(table.fields, rows)}
          columns
          locale={locale}
          wasThere={(field) => wasThere(field, historical)}
          foot={<RecordId key={rowId} id={rowId} locale={locale} />}
        />
      )}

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
      <Breadcrumb
        above={[
          { label: s.navSlots, href: slotsPath(), onOpen: onGoSlots },
          {
            label: slot.slot,
            href: slotPath(slot.slot_id),
            onOpen: () => onOpenSlot(slot.slot_id),
          },
          {
            label: tableDisplayName,
            href: tablePath(slot.slot_id, table.table_id),
            onOpen: () =>
              onOpenTable(
                slot.slot_id,
                table.table_id,
                from.records === undefined ? undefined : { records: from.records },
              ),
          },
        ]}
        locale={locale}
      />

      <header className="wv-detail-head">
        <div className="wv-detail-title-col">
          <div className="wv-detail-title-row">
            <h1 className={`wv-detail-title ${title === undefined ? "wv-mono-text num" : ""}`}>
              {title ?? rowId}
            </h1>
          </div>
        </div>
        <div className="wv-detail-actions">
          {ids.length > 1 && at >= 0 && (
            <>
              {step(s.browse.prevRecord, ids[at - 1])}
              <span className="wv-pager-info num">
                {s.browse.recordPosition(at + 1, ids.length)}
              </span>
              {step(s.browse.nextRecord, ids[at + 1])}
            </>
          )}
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
          <span>{errorText(error, locale)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadRecord()}>
            {s.retry}
          </button>
        </div>
      )}

      <Tabs
        label={title ?? rowId}
        items={[
          { key: "values", label: s.rowTabValues },
          { key: "history", label: s.rowTabHistory },
        ]}
        active={activeTab}
        onChange={setActiveTab}
      >
        {activeTab === "values" ? (
          <div className={`wv-records-stack ${stale ? "is-busy" : ""}`} aria-busy={stale}>
            {rows.map((row) => renderRowValuesBlock(row, row.historical === true))}
            {emptyFields > 0 && (evidence || empties) && (
              <button
                type="button"
                className="wv-btn wv-btn-sm wv-btn-ghost wv-record-more"
                aria-expanded={empties}
                onClick={() => setEmpties((v) => !v)}
              >
                {empties ? s.browse.hideEmpty : s.browse.showEmpty(emptyFields)}
              </button>
            )}
          </div>
        ) : table.kind === "linked" ? (
          <section className="wv-center-stage">
            <p>{s.rowLinkedNoHistory}</p>
          </section>
        ) : (
          <div className="wv-records-stack">
            <Tabs
              label={s.rowTabHistory}
              look="pills"
              items={[
                { key: "timeline", label: s.rowHistoryTimeline },
                { key: "as_of", label: s.rowHistoryAsOf },
              ]}
              active={historyMode}
              onChange={setHistoryMode}
            >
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
                        {timeline.entries.map((entry, i) => (
                          <TimelineEntryCard
                            key={entry.seq}
                            entry={entry}
                            first={
                              timeline.next_cursor === undefined &&
                              i === timeline.entries.length - 1
                            }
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
                        <details className="wv-row-reads">
                          <summary>
                            {s.rowHistoryReadsHeading}{" "}
                            <span className="wv-section-count num">{timeline.reads.length}</span>
                          </summary>
                          <div className="wv-produced-list">
                            {timeline.reads.map((r) => (
                              <div key={r.read} className="wv-rev-meta num">
                                {who(r.actor)} · #{r.seq} ·{" "}
                                <InstantText
                                  at={r.at}
                                  timeZone={timeline.timezone}
                                  locale={locale}
                                />
                                {r.task !== undefined ? ` · ${r.task}` : ""}
                              </div>
                            ))}
                          </div>
                        </details>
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
            </Tabs>
          </div>
        )}
      </Tabs>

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
