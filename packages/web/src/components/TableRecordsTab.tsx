// Read-only Table Records tab (#639):
// - Per-field filter builder using valid `WhereOp`s for each field type (plus `valid_from`/`valid_to`
//   on state tables), ANDed in `POST /web/query`.
// - No cross-field search and no mark filtering (out of scope by spec).
// - Column sorting (`order`) and cursor pagination with a frontend `cursorStack`.
// - Full `Marks` & `InputMarks` rendering with `/pending/{item_id}` links.

import type { FieldType, QueryResult, Row, WhereOp } from "@fluxvita/saveslot-contract";
import { type MouseEvent, useCallback, useEffect, useMemo, useState } from "react";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName } from "../labels.ts";
import {
  formatRecordValue,
  formatTargetLabel,
  parseFilterValue,
  recordLinkId,
  validWhereOpsForType,
} from "../record-format.ts";
import { rowPath } from "../routes.ts";
import { MarksBadges } from "./MarksBadges.tsx";

interface FilterDraft {
  readonly id: number;
  readonly field: string;
  readonly op: WhereOp;
  readonly value: string;
}

interface AppliedFilter {
  readonly field: string;
  readonly op: WhereOp;
  readonly value?: ReturnType<typeof parseFilterValue>;
}

interface FilterableField {
  readonly name: string;
  readonly label: string;
  readonly type: FieldType | "valid_from" | "valid_to";
  readonly enumValues?: readonly string[] | undefined;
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

  const filterableFields = useMemo<readonly FilterableField[]>(() => {
    const base: FilterableField[] = table.fields.map((f) => ({
      name: f.name,
      label: pickDisplayName(f.label, f.name, locale),
      type: f.type,
      enumValues: f.values,
    }));
    if (isState) {
      base.push(
        { name: "valid_from", label: s.recordsColValidFrom, type: "valid_from" },
        { name: "valid_to", label: s.recordsColValidTo, type: "valid_to" },
      );
    }
    return base;
  }, [isState, locale, s.recordsColValidFrom, s.recordsColValidTo, table.fields]);

  const fieldMap = useMemo(() => {
    const map = new Map<string, FilterableField>();
    for (const f of filterableFields) map.set(f.name, f);
    return map;
  }, [filterableFields]);

  const [nextDraftId, setNextDraftId] = useState(1);
  const [drafts, setDrafts] = useState<FilterDraft[]>([]);
  const [appliedFilters, setAppliedFilters] = useState<AppliedFilter[]>([]);
  const [sort, setSort] = useState<SortState | null>(null);
  const [pageSize, setPageSize] = useState<number>(20);
  // Stack of cursors for previously visited pages; length === pageIndex (0-based).
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([]);
  const [currentCursor, setCurrentCursor] = useState<string | undefined>(undefined);

  const [result, setResult] = useState<QueryResult | null>(null);
  const [loadedPage, setLoadedPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Reset paging/filter state when switching to a different table.
  // biome-ignore lint/correctness/useExhaustiveDependencies: table.table_id is the intentional reset key.
  useEffect(() => {
    setDrafts([]);
    setAppliedFilters([]);
    setSort(null);
    setCursorStack([]);
    setCurrentCursor(undefined);
  }, [table.table_id]);

  const loadPage = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await client.queryTable(
          {
            table: table.table,
            limit: pageSize,
            ...(currentCursor !== undefined ? { cursor: currentCursor } : {}),
            ...(appliedFilters.length > 0
              ? {
                  where: appliedFilters.map((f) => ({
                    field: f.field,
                    op: f.op,
                    ...(f.value !== undefined ? { value: f.value } : {}),
                  })),
                }
              : {}),
            ...(sort !== null ? { order: [{ field: sort.field, dir: sort.dir }] } : {}),
          },
          signal,
        );
        if (signal?.aborted) return;
        setResult(res);
        setLoadedPage(cursorStack.length + 1);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [
      appliedFilters,
      client,
      currentCursor,
      cursorStack.length,
      onUnauthorized,
      pageSize,
      sort,
      table.table,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshToken intentionally triggers a manual reload.
  useEffect(() => {
    const controller = new AbortController();
    void loadPage(controller.signal);
    return () => controller.abort();
  }, [loadPage, refreshToken]);

  const addDraft = () => {
    const first = filterableFields[0];
    if (first === undefined) return;
    const ops = validWhereOpsForType(first.type);
    const defaultOp: WhereOp = ops[0] ?? "=";
    setDrafts((prev) => [
      ...prev,
      { id: nextDraftId, field: first.name, op: defaultOp, value: "" },
    ]);
    setNextDraftId((n) => n + 1);
  };

  const updateDraftField = (id: number, fieldName: string) => {
    const meta = fieldMap.get(fieldName);
    const ops = meta !== undefined ? validWhereOpsForType(meta.type) : ["=" as const];
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              field: fieldName,
              op: ops.includes(d.op) ? d.op : (ops[0] ?? "="),
              value: "",
            }
          : d,
      ),
    );
  };

  const updateDraftOp = (id: number, op: WhereOp) => {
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
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, value } : d)));
  };

  const removeDraft = (id: number) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const applyFilters = () => {
    const built: AppliedFilter[] = [];
    for (const d of drafts) {
      const meta = fieldMap.get(d.field);
      if (meta === undefined) continue;
      const parsed = parseFilterValue(d.value, meta.type, d.op);
      if (parsed === undefined) continue;
      built.push({ field: d.field, op: d.op, value: parsed });
    }
    setCursorStack([]);
    setCurrentCursor(undefined);
    setAppliedFilters(built);
  };

  const clearFilters = () => {
    setDrafts([]);
    setAppliedFilters([]);
    setCursorStack([]);
    setCurrentCursor(undefined);
  };

  const toggleSort = (fieldName: string) => {
    setCursorStack([]);
    setCurrentCursor(undefined);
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
    setCursorStack((prev) => [...prev, currentCursor]);
    setCurrentCursor(result.next_cursor);
  };

  const handlePrevPage = () => {
    if (cursorStack.length === 0) return;
    const prevCursor = cursorStack[cursorStack.length - 1];
    setCursorStack((prev) => prev.slice(0, -1));
    setCurrentCursor(prevCursor);
  };

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setCursorStack([]);
    setCurrentCursor(undefined);
  };

  const onRowAnchorClick = (e: MouseEvent<HTMLAnchorElement>, rowId: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenRow(slot.slot_id, table.table_id, rowId);
  };

  const rows: readonly Row[] = result?.rows ?? [];
  const totalCount = result?.total ?? rows.length;
  const canLinkRows = table.kind !== "derived";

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
              const isEnumSingle =
                meta?.type === "enum" &&
                meta.enumValues !== undefined &&
                meta.enumValues.length > 0 &&
                (draft.op === "=" || draft.op === "!=");
              const isBoolSingle = meta?.type === "boolean" && !isNullOp;
              const isDateSingle =
                (meta?.type === "date" ||
                  meta?.type === "valid_from" ||
                  meta?.type === "valid_to") &&
                !isNullOp;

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
                      className="wv-select wv-filter-val"
                      aria-label={s.recordsFilterValue}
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
                      className="wv-select wv-filter-val"
                      aria-label={s.recordsFilterValue}
                      value={draft.value}
                      onChange={(e) => updateDraftValue(draft.id, e.target.value)}
                    >
                      <option value="">—</option>
                      <option value="true">{s.yes}</option>
                      <option value="false">{s.no}</option>
                    </select>
                  ) : (
                    <input
                      type={isDateSingle ? "date" : "text"}
                      className="wv-input wv-filter-val"
                      aria-label={s.recordsFilterValue}
                      placeholder={
                        draft.op === "in" ? s.recordsFilterValueListHint : s.recordsFilterValue
                      }
                      value={draft.value}
                      onChange={(e) => updateDraftValue(draft.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") applyFilters();
                      }}
                    />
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
      </section>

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
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadPage()}>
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
                  const targetLabel = formatTargetLabel(row, locale);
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
                          <td className="wv-mono-cell num">{row.valid_from ?? "—"}</td>
                          <td className="wv-mono-cell num">
                            {row.valid_to === null || row.valid_to === undefined
                              ? s.spansOngoing
                              : (row.valid_to_inclusive ?? row.valid_to)}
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
                          <td key={field.name} className={cellClass}>
                            {formatRecordValue(rawVal, locale, {
                              fieldType: field.type,
                              ...(field.unit !== undefined ? { unit: field.unit } : {}),
                              timeZone: table.timezone,
                            })}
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
                disabled={cursorStack.length === 0 || loading}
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
