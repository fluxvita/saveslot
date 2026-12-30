// Read-only Table Records tab (#639):
// - Filters by field with the valid `WhereOp`s of its type, ANDed in `POST /web/query`
//   (pseudo-fields `valid_from`/`valid_to` require `valid_during` per 04-contract §4 and are not
//   offered; state tables still show their validity columns).
// - No cross-field search and no mark filtering (out of scope by spec).
// - Sorting (`order`) and cursor pagination with a frontend `cursorStack`.
// - Filters, order, page and scroll position are in the browser's history entry, so that coming
//   back from a record finds the list as it was left (../record-view.ts `RecordsView`).

import type { QueryResult, Row } from "@fluxvita/saveslot-contract";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import { type WebClient, WebError } from "../client.ts";
import { errorText } from "../error-text.ts";
import { useNarrow, useRoomy } from "../hooks/useNarrow.ts";
import { Me } from "../hooks/useWho.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, qualifiedTableName } from "../labels.ts";
import { recordLinkId } from "../record-format.ts";
import {
  fieldsInOrder,
  hiddenColumns,
  kindTones,
  saveHiddenColumns,
  titleFieldOf,
} from "../record-view.ts";
import {
  type HistoryState,
  historyStateOf,
  listKey,
  type OpenRecord,
  type RecordFilter,
  type RecordsView,
  type SortState,
  saveRecordsView,
} from "../records-history.ts";
import {
  INITIAL_RECORDS_PAGE,
  type RecordsPageState,
  recordsPageNext,
  recordsPagePrev,
  recordsPageReset,
  shouldRestartOnHandleExpired,
} from "../records-paging.ts";
import {
  inOrder,
  isLaidOut,
  NO_LAYOUT,
  savedLayout,
  saveLayout,
  type TableLayout,
} from "../table-layout.ts";
import { ColumnMenu, PageSize } from "./ColumnMenu.tsx";
import { ChevronRightIcon } from "./Icons.tsx";
import { type FilterableField, RecordFilters } from "./RecordFilters.tsx";
import { RecordPeek } from "./RecordPeek.tsx";
import { RecordCards, RecordsTable } from "./RecordsTable.tsx";

export type { FilterableField };

/**
 * Builds the filterable field list for `TableRecordsTab`'s `where` builder.
 * Only declared schema fields are included: `valid_from`/`valid_to` in `where` require
 * `valid_during` on state tables (04-contract §4) and are not sent by this read-only tab.
 */
export function filterableFieldsForTable(
  table: BrowsingCatalogTable,
  locale: ViewerLocale,
): readonly FilterableField[] {
  const title = titleFieldOf(table);
  return [...(title === undefined ? [] : [title]), ...fieldsInOrder(table, title)].map((f) => ({
    name: f.name,
    label: pickDisplayName(f.label, f.name, locale),
    type: f.type,
    unit: f.unit,
    enumValues: f.values,
  }));
}

/** The list as it was left, without what the table no longer has a field for. */
function restoredView(key: string, table: BrowsingCatalogTable): RecordsView | undefined {
  const view = historyStateOf(key).records;
  if (view === undefined) return undefined;
  const has = (name: string) => table.fields.some((f) => f.name === name);
  if (view.filters.every((f) => has(f.field)) && (view.sort === null || has(view.sort.field))) {
    return view;
  }
  // The cursor is of the read it came from: another read starts at the first page.
  return {
    ...view,
    filters: view.filters.filter((f) => has(f.field)),
    sort: view.sort !== null && has(view.sort.field) ? view.sort : null,
    page: INITIAL_RECORDS_PAGE,
    open: undefined,
  };
}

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
  readonly onOpenRow: (
    slotId: string,
    tableId: string,
    rowId: string,
    state?: HistoryState,
  ) => void;
  readonly onOpenPendingItem: (itemId: string) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const t = s.browse;
  const narrow = useNarrow();
  const roomy = useRoomy();
  const tableName = qualifiedTableName(table);
  const me = useContext(Me);
  const key = listKey(me, slot.slot_id, table.table_id);
  /** Of what is kept on the device: how the table is laid out, and nothing of its records. */
  const layoutKey = `${slot.slot_id}/${table.table_id}`;
  const filterableFields = useMemo(() => filterableFieldsForTable(table, locale), [locale, table]);
  // A linked table's rows have no page, and a derived one's are told by their key.
  const titleField = table.kind === "derived" ? undefined : titleFieldOf(table);

  const [restored] = useState(() => restoredView(key, table));
  const [handledRefreshToken, setHandledRefreshToken] = useState(refreshToken);
  const [filters, setFilters] = useState<readonly RecordFilter[]>(restored?.filters ?? []);
  const [sort, setSort] = useState<SortState | null>(restored?.sort ?? null);
  const [pageSize, setPageSize] = useState<number>(restored?.pageSize ?? 20);
  const [pageState, setPageState] = useState<RecordsPageState>({
    ...INITIAL_RECORDS_PAGE,
    ...restored?.page,
  });
  const [hidden, setHidden] = useState<readonly string[]>(() => hiddenColumns(layoutKey));

  const [layout, setLayout] = useState<TableLayout>(() => savedLayout(layoutKey));
  const changeLayout = (next: TableLayout) => {
    setLayout(next);
    saveLayout(layoutKey, next);
  };
  const [open, setOpen] = useState<OpenRecord | undefined>(restored?.open);

  const [result, setResult] = useState<QueryResult | null>(null);
  /** What the records on the page were asked for with. */
  const [resultOf, setResultOf] = useState<Pick<RecordsView, "filters" | "sort" | "pageSize">>();
  const [loadedPage, setLoadedPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const stackRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Where the next records go: a place to come back to, or their start. */
  const scrollTo = useRef<RecordsView["scroll"] | "start" | undefined>(restored?.scroll);

  // Atomically reset pagination before effects run on manual refresh so page 2+ never fires a
  // stale cursor read against the previous snapshot.
  if (refreshToken !== handledRefreshToken) {
    setHandledRefreshToken(refreshToken);
    setPageState(recordsPageReset(pageState, false));
  }

  const view = useCallback(
    (): RecordsView => ({
      key,
      filters,
      sort,
      pageSize,
      page: { cursor: pageState.cursor, stack: pageState.stack },
      open,
      scroll: {
        page: window.scrollY,
        top: scrollRef.current?.scrollTop ?? 0,
        left: scrollRef.current?.scrollLeft ?? 0,
      },
    }),
    [filters, key, open, pageSize, pageState.cursor, pageState.stack, sort],
  );

  // Kept as it changes and not as the page is left: by then the entry is of the next page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hiding a column changes how wide the table is.
  useEffect(() => {
    if (result === null) return;
    saveRecordsView(view());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mark = () => {
      const box = scrollRef.current;
      // Some systems hide the scroll bar: the edge says that there are more columns.
      if (box === null) return;
      box.parentElement?.style.setProperty("--bar", `${box.offsetWidth - box.clientWidth}px`);
      box.dataset["more"] = String(box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    };
    mark();
    const later = () => {
      mark();
      clearTimeout(timer);
      timer = setTimeout(() => saveRecordsView(view()), 150);
    };
    // Captured: the scroll of the table's own box does not bubble.
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", mark);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", later, true);
      window.removeEventListener("resize", mark);
    };
  }, [hidden, layout, result, view]);

  useLayoutEffect(() => {
    if (result === null) return;
    const to = scrollTo.current;
    scrollTo.current = undefined;
    if (to === undefined) return;
    if (to === "start") {
      scrollRef.current?.scrollTo({ top: 0 });
      const top = stackRef.current?.getBoundingClientRect().top ?? 0;
      if (top < 0) stackRef.current?.scrollIntoView({ block: "start" });
      return;
    }
    scrollRef.current?.scrollTo({ top: to.top, left: to.left });
    window.scrollTo({ top: to.page });
  }, [result]);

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
            ...(filters.length > 0 ? { where: filters.map((f) => ({ ...f.clause })) } : {}),
            ...(sort !== null ? { order: [{ field: sort.field, dir: sort.dir }] } : {}),
          },
          signal,
        );
        if (signal.aborted) return;
        setResult(res);
        setResultOf({ filters, sort, pageSize });
        setLoadedPage(pageState.stack.length + 1);
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof WebError && err.status === 401) {
          onUnauthorized(err.login, err.reason);
          return;
        }
        if (err instanceof WebError && shouldRestartOnHandleExpired(pageState.cursor, err.code)) {
          restarting = true;
          scrollTo.current = "start";
          setPageState((prev) => recordsPageReset(prev, true));
          return;
        }
        setError(err);
      } finally {
        if (!signal.aborted && !restarting) setLoading(false);
      }
    };

    void run();
    return () => controller.abort();
  }, [
    client,
    filters,
    onUnauthorized,
    pageSize,
    pageState.cursor,
    pageState.nonce,
    pageState.stack.length,
    sort,
    tableName,
  ]);

  const goTo = (next: (prev: RecordsPageState) => RecordsPageState) => {
    scrollTo.current = "start";
    // The records of another read are not those it was one of.
    setOpen(undefined);
    setPageState(next);
  };
  const changeFilters = (next: readonly RecordFilter[]) => {
    setFilters(next);
    goTo(recordsPageReset);
  };
  const changeSort = (next: SortState | null) => {
    setSort(next);
    goTo(recordsPageReset);
  };

  const changePageSize = (next: number) => {
    setPageSize(next);
    goTo(recordsPageReset);
  };

  const rows: readonly Row[] = result?.rows ?? [];
  // After a failure the records on the page stay, unless they are those of other filters or another order.
  const sameList =
    result !== null &&
    resultOf?.filters === filters &&
    resultOf.sort === sort &&
    resultOf.pageSize === pageSize;
  const total = result?.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize), loadedPage);
  const openRow = (rowId: string) => {
    const records = view();
    saveRecordsView(records);
    const ids = rows.flatMap((r) => recordLinkId(r) ?? []);
    onOpenRow(slot.slot_id, table.table_id, rowId, { records, ids: [...new Set(ids)] });
  };
  const kinds = useMemo(
    () =>
      kindTones(
        table.fields.filter((f) => f !== titleField),
        result?.rows ?? [],
      ),
    [result, table, titleField],
  );
  // By its ID where it has one: after a refresh it may stand elsewhere on the page.
  const openAt = (() => {
    if (open === undefined || !roomy) return -1;
    const idAt = (at: number) => {
      const row = rows[at];
      return row === undefined ? undefined : recordLinkId(row);
    };
    if (rows[open.at] !== undefined && idAt(open.at) === open.id) return open.at;
    return open.id === undefined ? -1 : rows.findIndex((r) => recordLinkId(r) === open.id);
  })();
  const openRowData = rows[openAt];
  const openRowId =
    openRowData === undefined || table.kind !== "base" ? undefined : recordLinkId(openRowData);
  const peek = (at: number) => {
    const row = rows[at];
    if (row === undefined) return;
    setOpen({ at, id: recordLinkId(row) });
    requestAnimationFrame(() =>
      scrollRef.current?.querySelector("tr.is-open")?.scrollIntoView({ block: "nearest" }),
    );
  };
  const closePeek = () => {
    // Before it is gone from the page: the focus would be lost with it.
    scrollRef.current?.querySelector<HTMLElement>("tr.is-open .wv-row-link")?.focus();
    setOpen(undefined);
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    // Typing, choosing, or a dialog over the page.
    if (e.target instanceof Element && e.target.closest("input, select, textarea, dialog") !== null)
      return;
    // In the record itself the arrow keys move its text.
    const reading = e.target instanceof Element && e.target.closest(".wv-peek-body") !== null;
    if (e.key === "Escape") closePeek();
    else if (reading) return;
    else if (e.key === "ArrowDown") peek(openAt + 1);
    else if (e.key === "ArrowUp") peek(openAt - 1);
    else return;
    e.preventDefault();
  };
  const peeking = openRowData !== undefined;
  useEffect(() => {
    if (!peeking) return;
    const onKey = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [peeking]);
  const list = {
    slotId: slot.slot_id,
    table,
    rows,
    titleField,
    kinds,
    locale,
    onOpenRow: openRow,
    onPeek: roomy ? peek : undefined,
    onOpenPendingItem,
  };
  const otherFields = fieldsInOrder(table, titleField);
  const orderedFields = inOrder(otherFields, layout.order);

  return (
    <div className="wv-records-stack" ref={stackRef}>
      <div className="wv-records-tools">
        <RecordFilters
          fields={filterableFields}
          filters={filters}
          locale={locale}
          onChange={changeFilters}
        />
        <div className="wv-pager">
          {result !== null && error === null && (
            <span className="wv-pager-info num" role="status">
              {loading ? t.loadingRecords : t.totalRecords(total)}
            </span>
          )}
          {result !== null && error === null && pages > 1 && (
            <div className="wv-pager-controls">
              <button
                type="button"
                className="wv-icon-btn wv-pager-prev"
                aria-label={s.recordsPrevPage}
                title={s.recordsPrevPage}
                disabled={pageState.stack.length === 0 || loading}
                onClick={() => goTo(recordsPagePrev)}
              >
                <ChevronRightIcon />
              </button>
              <span className="wv-pager-info num">{t.pageOf(loadedPage, pages)}</span>
              <button
                type="button"
                className="wv-icon-btn"
                aria-label={s.recordsNextPage}
                title={s.recordsNextPage}
                disabled={result.next_cursor === undefined || loading}
                onClick={() => {
                  const next = result.next_cursor;
                  if (next !== undefined) goTo((prev) => recordsPageNext(prev, next));
                }}
              >
                <ChevronRightIcon />
              </button>
            </div>
          )}
          {narrow ? (
            <>
              <PageSize size={pageSize} locale={locale} onChange={changePageSize} />
              <label className="wv-pager-size">
                <span>{t.sortBy}</span>
                <select
                  className="wv-select wv-pager-select"
                  value={sort === null ? "" : `${sort.dir}:${sort.field}`}
                  onChange={(e) => {
                    const [dir, ...name] = e.target.value.split(":");
                    changeSort(
                      dir === "asc" || dir === "desc" ? { dir, field: name.join(":") } : null,
                    );
                  }}
                >
                  <option value="">{t.sortNone}</option>
                  {filterableFields.map((f) => [
                    <option key={`asc:${f.name}`} value={`asc:${f.name}`}>
                      {t.sortAsc(f.label)}
                    </option>,
                    <option key={`desc:${f.name}`} value={`desc:${f.name}`}>
                      {t.sortDesc(f.label)}
                    </option>,
                  ])}
                </select>
              </label>
            </>
          ) : (
            <ColumnMenu
              fields={orderedFields}
              laidOut={isLaidOut(layout)}
              onReset={() => {
                setHidden([]);
                saveHiddenColumns(layoutKey, []);
                changeLayout(NO_LAYOUT);
              }}
              hidden={hidden}
              pageSize={pageSize}
              locale={locale}
              onChange={(next) => {
                setHidden(next);
                saveHiddenColumns(layoutKey, next);
              }}
              onPageSize={changePageSize}
            />
          )}
        </div>
      </div>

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
          <span>{errorText(error, locale, filters.length > 0 ? "filters" : undefined)}</span>
          <button
            type="button"
            className="wv-btn wv-btn-sm"
            onClick={() => setPageState((prev) => ({ ...prev, nonce: prev.nonce + 1 }))}
          >
            {s.retry}
          </button>
        </div>
      )}

      {error !== null && (!sameList || rows.length === 0) ? null : result === null ? (
        <div className="ss-empty-compact" role="status">
          {t.loadingRecords}
        </div>
      ) : rows.length === 0 ? (
        <section className={`wv-center-stage ${loading ? "is-busy" : ""}`} aria-busy={loading}>
          <h2>{filters.length > 0 ? s.recordsEmptyTitle : t.noRecordsTitle}</h2>
          <p>{filters.length > 0 ? t.noMatchDesc : t.noRecordsDesc}</p>
        </section>
      ) : narrow ? (
        <div className={loading ? "is-busy" : undefined} aria-busy={loading}>
          <RecordCards {...list} />
        </div>
      ) : (
        <div className={`wv-split ${peeking ? "is-open" : ""}`}>
          <div className="wv-records-frame">
            <section
              ref={scrollRef}
              className={`wv-table-scroll wv-records-scroll ${loading ? "is-busy" : ""}`}
              aria-busy={loading}
              aria-label={t.tableArea(pickDisplayName(table.label, table.table, locale))}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to take the focus for the arrow keys to move it.
              tabIndex={0}
            >
              <RecordsTable
                {...list}
                fields={orderedFields.filter((f) => !hidden.includes(f.name))}
                layout={layout}
                onLayout={(next) =>
                  changeLayout({
                    ...next,
                    // A hidden column keeps its place among the others.
                    order:
                      next.order === layout.order
                        ? next.order
                        : inOrder(orderedFields, next.order).map((f) => f.name),
                  })
                }
                sort={sort}
                open={openAt}
                onSort={(field) =>
                  changeSort(
                    sort?.field !== field
                      ? { field, dir: "asc" }
                      : sort.dir === "asc"
                        ? { field, dir: "desc" }
                        : null,
                  )
                }
              />
            </section>
          </div>
          {openRowData !== undefined && (
            <RecordPeek
              table={table}
              row={openRowData}
              titleField={titleField}
              kinds={kinds}
              at={openAt}
              of={rows.length}
              locale={locale}
              onStep={peek}
              onOpenPage={openRowId === undefined ? undefined : () => openRow(openRowId)}
              onClose={closePeek}
              onOpenPendingItem={onOpenPendingItem}
            />
          )}
        </div>
      )}
    </div>
  );
}
