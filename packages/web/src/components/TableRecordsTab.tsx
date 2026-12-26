// Read-only Table Records tab (#639):
// - Per-field filter builder using valid `WhereOp`s for each declared field type, ANDed in
//   `POST /web/query` (pseudo-fields `valid_from`/`valid_to` require `valid_during` per
//   04-contract §4 and are not offered in this filter builder; state tables still show their
//   validity columns in the table).
// - No cross-field search and no mark filtering (out of scope by spec).
// - Column sorting (`order`) and cursor pagination with a frontend `cursorStack`.
// - Full `Marks` & `InputMarks` rendering with `/pending/{item_id}` links.

import type { FieldType, QueryResult, Row, WhereOp } from "@fluxvita/saveslot-contract";
import { type MouseEvent, useEffect, useMemo, useState } from "react";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, qualifiedTableName } from "../labels.ts";
import {
  type AppliedFilterClause,
  formatRecordValue,
  formatTargetLabel,
  isDeletedValue,
  recordLinkId,
  validateFilterDrafts,
  validWhereOpsForType,
} from "../record-format.ts";
import {
  INITIAL_RECORDS_PAGE,
  type RecordsPageState,
  recordsPageNext,
  recordsPagePrev,
  recordsPageReset,
  shouldRestartOnHandleExpired,
} from "../records-paging.ts";
import { rowPath } from "../routes.ts";
import { MarksBadges } from "./MarksBadges.tsx";
import { bizTime, DeletedValue, valueHover } from "./Zones.tsx";

interface FilterDraft {
  readonly id: number;
  readonly field: string;
  readonly op: WhereOp;
  readonly value: string;
  readonly unit: string;
}

export interface FilterableField {
  readonly name: string;
  readonly label: string;
  readonly type: FieldType;
  readonly unit?: string | undefined;
  readonly enumValues?: readonly string[] | undefined;
}

/**
 * Builds the filterable field list for `TableRecordsTab`'s `where` builder.
 * Only declared schema fields are included: `valid_from`/`valid_to` in `where` require
 * `valid_during` on state tables (04-contract §4) and are not sent by this read-only tab.
 */
export function filterableFieldsForTable(
  table: BrowsingCatalogTable,
  locale: ViewerLocale,
): readonly FilterableField[] {
  return table.fields.map((f) => ({
    name: f.name,
    label: pickDisplayName(f.label, f.name, locale),
    type: f.type,
    unit: f.unit,
    enumValues: f.values,
  }));
}

interface SortState {
  readonly field: string;
  readonly dir: "asc" | "desc";
}

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

export function TableRecordsTab({
  client,
  slot,
  table,
  locale,
  refreshToken,
  onOpenRow,
  onOpenPendingItem,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slot: BrowsingCatalogSlot;
  readonly table: BrowsingCatalogTable;
  readonly locale: ViewerLocale;
  readonly refreshToken: number;
  readonly onOpenRow: (slotId: string, tableId: string, rowId: string) => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const isState = table.time?.type === "state";
  const tableName = qualifiedTableName(table);

  const filterableFields = useMemo<readonly FilterableField[]>(
    () => filterableFieldsForTable(table, locale),
    [locale, table],
  );

  const fieldMap = useMemo(() => {
    const map = new Map<string, FilterableField>();
    for (const f of filterableFields) map.set(f.name, f);
    return map;
  }, [filterableFields]);

  const [handledTableId, setHandledTableId] = useState(table.table_id);
  const [handledRefreshToken, setHandledRefreshToken] = useState(refreshToken);
  const [nextDraftId, setNextDraftId] = useState(1);
  const [drafts, setDrafts] = useState<FilterDraft[]>([]);
  const [invalidDraftIds, setInvalidDraftIds] = useState<ReadonlySet<number>>(() => new Set());
  const [appliedFilters, setAppliedFilters] = useState<readonly AppliedFilterClause[]>([]);
  const [sort, setSort] = useState<SortState | null>(null);
  const [pageSize, setPageSize] = useState<number>(20);
  const [pageState, setPageState] = useState<RecordsPageState>(INITIAL_RECORDS_PAGE);

  const [result, setResult] = useState<QueryResult | null>(null);
  const [loadedPage, setLoadedPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Atomically reset pagination/filters before effects run on table switch or manual refresh
  // so page 2+ never fires a stale cursor read against the previous snapshot.
  if (table.table_id !== handledTableId) {
    setHandledTableId(table.table_id);
    setHandledRefreshToken(refreshToken);
    setDrafts([]);
    setInvalidDraftIds(new Set());
    setAppliedFilters([]);
    setSort(null);
    setPageState(INITIAL_RECORDS_PAGE);
    setResult(null);
    setLoadedPage(1);
    setError(null);
  } else if (refreshToken !== handledRefreshToken) {
    setHandledRefreshToken(refreshToken);
    setPageState(recordsPageReset(pageState, false));
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: pageState.nonce intentionally forces a fresh read on refresh, retry, or handle_expired restart.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let restarting = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await client.queryTable(
          {
            table: tableName,
            limit: pageSize,
            ...(pageState.cursor !== undefined ? { cursor: pageState.cursor } : {}),
            ...(appliedFilters.length > 0
              ? {
                  where: appliedFilters.map((f) => ({
                    field: f.field,
                    op: f.op,
                    value: f.value,
                  })),
                }
              : {}),
            ...(sort !== null ? { order: [{ field: sort.field, dir: sort.dir }] } : {}),
          },
          signal,
        );
        if (signal.aborted) return;
        setResult(res);
        setLoadedPage(pageState.stack.length + 1);
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        if (err instanceof WebError && shouldRestartOnHandleExpired(pageState.cursor, err.code)) {
          restarting = true;
          setError(null);
          setPageState((prev) => recordsPageReset(prev, true));
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        if (!signal.aborted && !restarting) setLoading(false);
      }
    };

    void run();
    return () => controller.abort();
  }, [
    appliedFilters,
    client,
    onUnauthorized,
    pageSize,
    pageState.cursor,
    pageState.nonce,
    pageState.stack.length,
    sort,
    tableName,
  ]);

  const clearInvalidDraft = (id: number) => {
    setInvalidDraftIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const addDraft = () => {
    const first = filterableFields[0];
    if (first === undefined) return;
    const ops = validWhereOpsForType(first.type);
    const defaultOp: WhereOp = ops[0] ?? "=";
    setDrafts((prev) => [
      ...prev,
      {
        id: nextDraftId,
        field: first.name,
        op: defaultOp,
        value: "",
        unit: first.type === "quantity" ? (first.unit ?? "") : "",
      },
    ]);
    setNextDraftId((n) => n + 1);
  };

  const updateDraftField = (id: number, fieldName: string) => {
    const meta = fieldMap.get(fieldName);
    const ops = meta !== undefined ? validWhereOpsForType(meta.type) : ["=" as const];
    clearInvalidDraft(id);
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              field: fieldName,
              op: ops.includes(d.op) ? d.op : (ops[0] ?? "="),
              value: "",
              unit: meta?.type === "quantity" ? (meta.unit ?? "") : "",
            }
          : d,
      ),
    );
  };

  const updateDraftOp = (id: number, op: WhereOp) => {
    clearInvalidDraft(id);
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              op,
              value: op === "is_null" ? "true" : d.op === "is_null" ? "" : d.value,
            }
          : d,
      ),
    );
  };

  const updateDraftValue = (id: number, value: string) => {
    clearInvalidDraft(id);
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, value } : d)));
  };

  const updateDraftUnit = (id: number, unit: string) => {
    clearInvalidDraft(id);
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, unit } : d)));
  };

  const removeDraft = (id: number) => {
    clearInvalidDraft(id);
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const applyFilters = () => {
    const checked = validateFilterDrafts(drafts, fieldMap);
    if (!checked.ok) {
      setInvalidDraftIds(new Set(checked.invalidIds));
      return;
    }
    setInvalidDraftIds(new Set());
    setPageState((prev) => recordsPageReset(prev, false));
    setAppliedFilters(checked.filters);
  };

  const clearFilters = () => {
    setDrafts([]);
    setInvalidDraftIds(new Set());
    setAppliedFilters([]);
    setPageState((prev) => recordsPageReset(prev, false));
  };

  const toggleSort = (fieldName: string) => {
    setPageState((prev) => recordsPageReset(prev, false));
    setSort((prev) => {
      if (prev === null || prev.field !== fieldName) {
        return { field: fieldName, dir: "asc" };
      }
      if (prev.dir === "asc") {
        return { field: fieldName, dir: "desc" };
      }
      return null;
    });
  };

  const handleNextPage = () => {
    if (result?.next_cursor === undefined) return;
    const nextCursor = result.next_cursor;
    setPageState((prev) => recordsPageNext(prev, nextCursor));
  };

  const handlePrevPage = () => {
    setPageState((prev) => recordsPagePrev(prev));
  };

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPageState((prev) => recordsPageReset(prev, false));
  };

  const retryLoad = () => {
    setPageState((prev) => ({ ...prev, nonce: prev.nonce + 1 }));
  };

  const onRowAnchorClick = (e: MouseEvent<HTMLAnchorElement>, rowId: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenRow(slot.slot_id, table.table_id, rowId);
  };

  const rows: readonly Row[] = result?.rows ?? [];
  const totalCount = result?.total ?? rows.length;
  const canLinkRows = table.kind === "base";

  return (
    <div className="wv-records-stack">
      <section className="wv-filter-panel" aria-label={s.recordsFilterHeading}>
        <div className="wv-filter-panel-head">
          <span className="wv-filter-panel-title">{s.recordsFilterHeading}</span>
          <div className="wv-filter-panel-actions">
            {filterableFields.length > 0 && (
              <button type="button" className="wv-btn wv-btn-sm" onClick={addDraft}>
                {s.recordsAddFilter}
              </button>
            )}
            {(drafts.length > 0 || appliedFilters.length > 0) && (
              <button
                type="button"
                className="wv-btn wv-btn-sm wv-btn-ghost"
                onClick={clearFilters}
              >
                {s.recordsClearFilters}
              </button>
            )}
            {drafts.length > 0 && (
              <button
                type="button"
                className="wv-btn wv-btn-sm wv-btn-primary"
                onClick={applyFilters}
              >
                {s.recordsApplyFilters}
              </button>
            )}
          </div>
        </div>

        {drafts.length > 0 && (
          <div className="wv-filter-rows">
            {drafts.map((draft) => {
              const meta = fieldMap.get(draft.field);
              const ops = meta !== undefined ? validWhereOpsForType(meta.type) : (["="] as const);
              const isNullOp = draft.op === "is_null";
              const isQuantity = meta?.type === "quantity" && !isNullOp;
              const isInvalid = invalidDraftIds.has(draft.id);
              const invalidCls = isInvalid ? " is-invalid" : "";
              const isEnumSingle =
                meta?.type === "enum" &&
                meta.enumValues !== undefined &&
                meta.enumValues.length > 0 &&
                (draft.op === "=" || draft.op === "!=");
              const isBoolSingle = meta?.type === "boolean" && !isNullOp;
              const isDateSingle = meta?.type === "date" && !isNullOp;

              return (
                <div key={draft.id} className="wv-filter-row">
                  <select
                    className="wv-select wv-filter-field"
                    aria-label={s.recordsFilterField}
                    value={draft.field}
                    onChange={(e) => updateDraftField(draft.id, e.target.value)}
                  >
                    {filterableFields.map((f) => (
                      <option key={f.name} value={f.name}>
                        {f.label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="wv-select wv-filter-op"
                    aria-label={s.recordsFilterOp}
                    value={draft.op}
                    onChange={(e) => updateDraftOp(draft.id, e.target.value as WhereOp)}
                  >
                    {ops.map((op) => (
                      <option key={op} value={op}>
                        {s.recordsWhereOpLabels[op]}
                      </option>
                    ))}
                  </select>

                  {isNullOp ? (
                    <select
                      className="wv-select wv-filter-val"
                      aria-label={s.recordsFilterValue}
                      value={draft.value === "false" ? "false" : "true"}
                      onChange={(e) => updateDraftValue(draft.id, e.target.value)}
                    >
                      <option value="true">{s.recordsFilterNullTrue}</option>
                      <option value="false">{s.recordsFilterNullFalse}</option>
                    </select>
                  ) : isEnumSingle ? (
                    <select
                      className={`wv-select wv-filter-val${invalidCls}`}
                      aria-label={s.recordsFilterValue}
                      aria-invalid={isInvalid || undefined}
                      value={draft.value}
                      onChange={(e) => updateDraftValue(draft.id, e.target.value)}
                    >
                      <option value="">—</option>
                      {meta?.enumValues?.map((ev) => (
                        <option key={ev} value={ev}>
                          {ev}
                        </option>
                      ))}
                    </select>
                  ) : isBoolSingle ? (
                    <select
                      className={`wv-select wv-filter-val${invalidCls}`}
                      aria-label={s.recordsFilterValue}
                      aria-invalid={isInvalid || undefined}
                      value={draft.value}
                      onChange={(e) => updateDraftValue(draft.id, e.target.value)}
                    >
                      <option value="">—</option>
                      <option value="true">{s.yes}</option>
                      <option value="false">{s.no}</option>
                    </select>
                  ) : (
                    <>
                      <input
                        type={isDateSingle ? "date" : "text"}
                        className={`wv-input wv-filter-val${invalidCls}`}
                        aria-label={s.recordsFilterValue}
                        aria-invalid={isInvalid || undefined}
                        placeholder={
                          draft.op === "in" ? s.recordsFilterValueListHint : s.recordsFilterValue
                        }
                        value={draft.value}
                        onChange={(e) => updateDraftValue(draft.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") applyFilters();
                        }}
                      />
                      {isQuantity && (
                        <input
                          type="text"
                          className={`wv-input wv-filter-unit${isInvalid && draft.unit.trim() === "" ? " is-invalid" : ""}`}
                          aria-label={s.recordsFilterUnit}
                          aria-invalid={(isInvalid && draft.unit.trim() === "") || undefined}
                          placeholder={meta?.unit ?? s.recordsFilterUnit}
                          value={draft.unit}
                          onChange={(e) => updateDraftUnit(draft.id, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") applyFilters();
                          }}
                        />
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    className="wv-btn wv-btn-sm wv-btn-ghost"
                    onClick={() => removeDraft(draft.id)}
                  >
                    {s.recordsRemoveFilter}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {invalidDraftIds.size > 0 && (
          <p className="wv-filter-error" role="alert">
            {s.recordsFilterInvalid}
          </p>
        )}
      </section>

      {pageState.expiredReset && (
        <div className="wv-banner wv-banner-warn" role="status">
          <span>{s.recordsCursorExpiredNotice}</span>
        </div>
      )}

      {result?.partially_deleted === true && (
        <div className="wv-banner wv-banner-warn" role="status">
          <span>{s.recordsPartialDeletedNotice}</span>
        </div>
      )}

      {result?.linked?.default_window_hours !== undefined && (
        <div className="wv-banner wv-banner-neutral" role="status">
          <span>{s.recordsLinkedWindowNotice(result.linked.default_window_hours)}</span>
        </div>
      )}

      {result?.linked?.filtered !== undefined && result.linked.filtered.length > 0 && (
        <div className="wv-banner wv-banner-warn" role="status">
          <span>{s.recordsLinkedFilteredNotice(result.linked.filtered.length)}</span>
        </div>
      )}

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={retryLoad}>
            {s.retry}
          </button>
        </div>
      )}

      {loading && result === null ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : rows.length === 0 ? (
        <section className="wv-center-stage">
          <h2>{s.recordsEmptyTitle}</h2>
          <p>{s.recordsEmptyDesc}</p>
        </section>
      ) : (
        <>
          <div className="wv-table-scroll">
            <table className="wv-records-table">
              <thead>
                <tr>
                  <th>{s.recordsColId}</th>
                  {isState && (
                    <>
                      <th>{s.recordsColValidFrom}</th>
                      <th>{s.recordsColValidTo}</th>
                    </>
                  )}
                  {table.fields.map((field) => {
                    const label = pickDisplayName(field.label, field.name, locale);
                    const isSorted = sort?.field === field.name;
                    const arrow = isSorted ? (sort.dir === "asc" ? " ↑" : " ↓") : "";
                    const ariaSort = isSorted
                      ? sort.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none";
                    return (
                      <th key={field.name} aria-sort={ariaSort}>
                        <button
                          type="button"
                          className={`wv-sort-btn ${isSorted ? "is-active" : ""}`}
                          onClick={() => toggleSort(field.name)}
                        >
                          <span>{label}</span>
                          {arrow !== "" && <span className="wv-sort-arrow">{arrow}</span>}
                        </button>
                      </th>
                    );
                  })}
                  <th>{s.recordsColMarks}</th>
                  {canLinkRows && <th>{s.recordsColAction}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => {
                  const linkId = canLinkRows ? recordLinkId(row) : undefined;
                  const targetLabel =
                    table.kind === "linked" ? "—" : formatTargetLabel(row, locale);
                  const rowKey = `${linkId ?? targetLabel}-${row.valid_from ?? ""}-${idx}`;
                  return (
                    <tr key={rowKey}>
                      <td className="wv-mono-cell num">
                        {linkId !== undefined ? (
                          <a
                            className="wv-row-link"
                            href={rowPath(slot.slot_id, table.table_id, linkId)}
                            onClick={(e) => onRowAnchorClick(e, linkId)}
                          >
                            {linkId}
                          </a>
                        ) : (
                          <span>{targetLabel}</span>
                        )}
                      </td>
                      {isState && (
                        <>
                          <td className="wv-mono-cell num">
                            {isDeletedValue(row.valid_from, row.marks) ? (
                              <DeletedValue locale={locale} />
                            ) : typeof row.valid_from === "string" ? (
                              bizTime(row.valid_from, locale, table.timezone)
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="wv-mono-cell num">
                            {isDeletedValue(row.valid_to, row.marks) ? (
                              <DeletedValue locale={locale} />
                            ) : row.valid_to === null || row.valid_to === undefined ? (
                              s.spansOngoing
                            ) : (
                              (row.valid_to_inclusive ??
                              bizTime(row.valid_to, locale, table.timezone))
                            )}
                          </td>
                        </>
                      )}
                      {table.fields.map((field) => {
                        const rawVal = row.values[field.name];
                        const isNum =
                          field.type === "integer" ||
                          field.type === "decimal" ||
                          field.type === "quantity";
                        const isNowrap =
                          isNum ||
                          field.type === "date" ||
                          field.type === "zoned_datetime" ||
                          field.type === "enum" ||
                          field.type === "boolean";
                        const cellClass = isNum
                          ? "num wv-nowrap-cell"
                          : isNowrap
                            ? "wv-nowrap-cell"
                            : undefined;
                        return (
                          <td
                            key={field.name}
                            className={cellClass}
                            title={valueHover(rawVal, field.type, locale, table.timezone)}
                          >
                            {isDeletedValue(rawVal, row.marks) ? (
                              <DeletedValue locale={locale} />
                            ) : (
                              formatRecordValue(rawVal, locale, {
                                fieldType: field.type,
                                ...(field.unit !== undefined ? { unit: field.unit } : {}),
                                timeZone: table.timezone,
                              })
                            )}
                          </td>
                        );
                      })}
                      <td className="wv-marks-cell">
                        <MarksBadges
                          marks={row.marks}
                          inputMarks={row.input_marks}
                          locale={locale}
                          onOpenPendingItem={onOpenPendingItem}
                        />
                      </td>
                      {canLinkRows && (
                        <td>
                          {linkId !== undefined ? (
                            <a
                              className="wv-btn wv-btn-sm"
                              href={rowPath(slot.slot_id, table.table_id, linkId)}
                              onClick={(e) => onRowAnchorClick(e, linkId)}
                            >
                              {s.recordsOpenRow}
                            </a>
                          ) : (
                            <span className="wv-mono-sub">{s.recordsDerivedNoRowLink}</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="wv-pager">
            <span className="wv-pager-info num">
              {s.recordsPageSummary(loadedPage, totalCount)}
            </span>
            <div className="wv-pager-controls">
              <label className="wv-pager-size">
                <span>{s.recordsPageSize}</span>
                <select
                  className="wv-select wv-pager-select"
                  value={pageSize}
                  onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                >
                  {PAGE_SIZE_OPTIONS.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="wv-btn wv-btn-sm"
                disabled={pageState.stack.length === 0 || loading}
                onClick={handlePrevPage}
              >
                {s.recordsPrevPage}
              </button>
              <button
                type="button"
                className="wv-btn wv-btn-sm"
                disabled={result?.next_cursor === undefined || loading}
                onClick={handleNextPage}
              >
                {s.recordsNextPage}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
