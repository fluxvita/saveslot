// Table page (`/slots/{slot_id}/tables/{table_id}`): resolves stable `table_id` via `catalog`
// (`list`), loads the table's full field schema (`catalog` `table`), and renders both the schema
// view and the read-only Records tab (per-field filtering, sorting, cursor paging, full marks,
// and manual-refresh activity banner).

import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "../browsing-contract.ts";
import type { WebClient } from "../client.ts";
import { runTableDetailLoad } from "../detail-loaders.ts";
import { errorText } from "../error-text.ts";
import { useActivityPoll } from "../hooks/useActivityPoll.ts";
import { useWho } from "../hooks/useWho.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { pickDisplayName, qualifiedTableName, shortTableName } from "../labels.ts";
import type { HistoryState } from "../records-history.ts";
import { RequestGate } from "../request-gate.ts";
import { slotPath, slotsPath } from "../routes.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { ActivityBanner } from "./ActivityBanner.tsx";
import { Breadcrumb } from "./Breadcrumb.tsx";
import { InfoIcon, RefreshIcon } from "./Icons.tsx";
import { NotFoundView } from "./NotFoundView.tsx";
import { Popover } from "./Popover.tsx";
import { TableRecordsTab } from "./TableRecordsTab.tsx";
import { Tabs } from "./Tabs.tsx";
import { InstantText, ZoneNote } from "./Zones.tsx";

function tableKindLabel(kind: "base" | "derived" | "linked", locale: ViewerLocale): string {
  const s = getStrings(locale);
  if (kind === "derived") return s.tableKindDerived;
  if (kind === "linked") return s.tableKindLinked;
  return s.tableKindBase;
}

function tableTimeLabel(table: BrowsingCatalogTable, locale: ViewerLocale): string | undefined {
  const s = getStrings(locale);
  if (table.time === undefined) return undefined;
  if (table.time.type === "event") return s.tableTimeEvent(table.time.field);
  if (table.time.type === "state") return s.tableTimeState(table.time.granularity);
  return s.tableTimeNone;
}

export function TableDetailPage({
  client,
  slotId,
  tableId,
  locale,
  onGoSlots,
  onOpenSlot,
  onOpenRow,
  onOpenPendingItem,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slotId: string;
  readonly tableId: string;
  readonly locale: ViewerLocale;
  readonly onGoSlots: () => void;
  readonly onOpenSlot: (slotId: string) => void;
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
  const who = useWho(locale);
  const [slot, setSlot] = useState<BrowsingCatalogSlot | null>(null);
  const [table, setTable] = useState<BrowsingCatalogTable | null>(null);
  const [activeTab, setActiveTab] = useState<"fields" | "records">("records");
  const [refreshToken, setRefreshToken] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const tableGateRef = useRef<RequestGate | null>(null);
  if (tableGateRef.current === null) tableGateRef.current = new RequestGate();

  const loadTable = useCallback(async () => {
    const gate = tableGateRef.current;
    if (gate === null) return;
    await runTableDetailLoad(gate, client, slotId, tableId, {
      onStart: () => {
        setLoading(true);
        setNotFound(false);
        setError(null);
      },
      onSuccess: ({ slot: resolvedSlot, table: detail }) => {
        setSlot(resolvedSlot);
        setTable(detail);
      },
      onNotFound: () => {
        setSlot(null);
        setTable(null);
        setNotFound(true);
      },
      onUnauthorized,
      onError: setError,
      onFinally: () => {
        setLoading(false);
      },
    });
  }, [client, onUnauthorized, slotId, tableId]);

  useEffect(() => {
    const gate = tableGateRef.current;
    gate?.setScope(`${slotId}/${tableId}`);
    setSlot(null);
    setTable(null);
    setActiveTab("records");
    void loadTable();
    return () => {
      gate?.abort();
    };
  }, [loadTable, slotId, tableId]);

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
    void loadTable();
    setRefreshToken((n) => n + 1);
  };

  const rawShort = table && slot ? shortTableName(table.table, slot.slot) : "";
  const displayName = table && slot ? pickDisplayName(table.label, rawShort, locale) : "";
  useViewerTitle(
    locale,
    notFound ? s.notFoundTitle : displayName || (loading ? s.loading : s.genericErrorTitle),
  );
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
        <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadTable()}>
          {s.retry}
        </button>
      </div>
    );
  }

  const timeText = tableTimeLabel(table, locale);
  const linkedFacts =
    table.link?.facts !== undefined && !("unavailable" in table.link.facts)
      ? table.link.facts
      : undefined;
  const linkedUnavailable = table.link?.facts !== undefined && "unavailable" in table.link.facts;
  const rowCount = table.profile?.rows ?? linkedFacts?.rows;

  return (
    <div className={`wv-browsing-page ${activeTab === "records" ? "wv-fit" : ""}`}>
      <ActivityBanner
        hasUpdates={activity.hasUpdates}
        restored={activity.restored}
        locale={locale}
        refreshing={loading}
        onRefresh={handleManualRefresh}
      />

      {error !== null && (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{errorText(error, locale)}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={() => void loadTable()}>
            {s.retry}
          </button>
        </div>
      )}

      <Tabs
        label={displayName}
        items={[
          { key: "records", label: s.tableTabRecords },
          { key: "fields", label: s.tableTabFields },
        ]}
        active={activeTab}
        onChange={setActiveTab}
        before={
          <div className="wv-table-head">
            <Breadcrumb
              above={[
                { label: s.navSlots, href: slotsPath(), onOpen: onGoSlots },
                {
                  label: slot.slot,
                  href: slotPath(slot.slot_id),
                  onOpen: () => onOpenSlot(slot.slot_id),
                },
              ]}
              locale={locale}
            />
            <h1 className="wv-table-title" title={displayName}>
              {displayName}
            </h1>
            <Popover label={s.browse.aboutTable} trigger={<InfoIcon />} className="wv-icon-btn">
              <div className="wv-about">
                <div className="wv-detail-title-row">
                  {table.kind !== "base" && (
                    <span className={`wv-kind-pill is-${table.kind}`}>
                      {tableKindLabel(table.kind, locale)}
                    </span>
                  )}
                  {rowCount !== undefined && (
                    <span className="wv-meta-chip num">{s.slotRowsCount(rowCount)}</span>
                  )}
                </div>
                {table.description !== "" && <p>{table.description}</p>}
              </div>
            </Popover>
            {table.profile?.scale !== undefined && (
              <span className="wv-health-pill is-broken">
                <span className="ss-lamp warn" />
                <span>
                  {table.profile.scale.level === "beyond_tested"
                    ? s.tableScaleBeyond
                    : s.tableScaleLarge}
                </span>
              </span>
            )}
          </div>
        }
        after={
          <div className="wv-table-head-end">
            <ZoneNote timeZone={table.timezone} dataOnly locale={locale} />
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
        }
      >
        {activeTab === "records" ? (
          <TableRecordsTab
            client={client}
            slot={slot}
            table={table}
            locale={locale}
            refreshToken={refreshToken}
            onOpenRow={onOpenRow}
            onOpenPendingItem={onOpenPendingItem}
            onUnauthorized={onUnauthorized}
          />
        ) : (
          <div className="wv-schema-stack">
            <div className="wv-schema-meta-grid">
              <div className="wv-meta-kv">
                <span className="wv-meta-k">{s.browse.tableName}</span>
                <span className="wv-meta-v wv-mono-text">{qualifiedTableName(table)}</span>
              </div>
              <div className="wv-meta-kv">
                <span className="wv-meta-k">{s.browse.tableId}</span>
                <span className="wv-meta-v wv-mono-text num">{table.table_id}</span>
              </div>
              <div className="wv-meta-kv">
                <span className="wv-meta-k">{s.browse.tableVersion}</span>
                <span className="wv-meta-v num">{table.sv}</span>
              </div>
              <div className="wv-meta-kv">
                <span className="wv-meta-k">{s.browse.tableZone}</span>
                <span className="wv-meta-v">{table.timezone}</span>
              </div>
              {timeText !== undefined && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.browse.tableTime}</span>
                  <span className="wv-meta-v">{timeText}</span>
                </div>
              )}
              {table.profile?.time_range !== undefined && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.tableTimeRange}</span>
                  <span className="wv-meta-v num">
                    {table.profile.time_range.from}
                    {" — "}
                    {table.profile.time_range.to ?? s.spansOngoing}
                  </span>
                </div>
              )}
              {table.entity_key !== undefined && table.entity_key.length > 0 && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.tableEntityKey}</span>
                  <span className="wv-meta-v wv-mono-text">{table.entity_key.join(", ")}</span>
                </div>
              )}
              {table.external_key !== undefined && table.external_key.length > 0 && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.tableExternalKey}</span>
                  <span className="wv-meta-v wv-mono-text">{table.external_key.join(", ")}</span>
                </div>
              )}
              {table.duplicate_keys !== undefined && table.duplicate_keys.length > 0 && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.tableDuplicateKeys}</span>
                  <span className="wv-meta-v wv-mono-text">
                    {table.duplicate_keys.map((g) => `(${g.join(", ")})`).join(" · ")}
                  </span>
                </div>
              )}
              {table.together !== undefined && table.together.length > 0 && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.tableTogether}</span>
                  <span className="wv-meta-v wv-mono-text">
                    {table.together.map((g) => `(${g.join(", ")})`).join(" · ")}
                  </span>
                </div>
              )}
              {table.link !== undefined && (
                <div className="wv-meta-kv">
                  <span className="wv-meta-k">{s.tableLinkedProvider}</span>
                  <span className="wv-meta-v">
                    <span className="wv-mono-text">{table.link.provider}</span>
                    {linkedUnavailable && (
                      <span className="wv-meta-sub"> · {s.tableLinkedUnavailable}</span>
                    )}
                    {linkedFacts?.earliest !== undefined && (
                      <span className="wv-meta-sub num">
                        {" · "}
                        <InstantText
                          at={linkedFacts.earliest}
                          timeZone={table.timezone}
                          locale={locale}
                        />
                        {linkedFacts.latest !== undefined && (
                          <>
                            {" — "}
                            <InstantText
                              at={linkedFacts.latest}
                              timeZone={table.timezone}
                              locale={locale}
                            />
                          </>
                        )}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>

            {table.fields.length === 0 ? (
              <div className="ss-empty-compact">{s.tableNoFields}</div>
            ) : (
              <div className="wv-table-scroll">
                <table className="wv-schema-table">
                  <thead>
                    <tr>
                      <th>{s.fieldColName}</th>
                      <th>{s.fieldColType}</th>
                      <th>{s.fieldColConstraints}</th>
                      <th>{s.fieldColDescription}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.fields.map((field) => {
                      const labelText = pickDisplayName(field.label, field.name, locale);
                      const showRaw = labelText !== field.name;
                      return (
                        <tr key={field.name}>
                          <td>
                            <div className="wv-field-name-cell">
                              <span className="wv-field-display">{labelText}</span>
                              {field.required === true && (
                                <span className="wv-req-pill">{s.fieldRequired}</span>
                              )}
                            </div>
                            {showRaw && <div className="wv-mono-sub">{field.name}</div>}
                          </td>
                          <td>
                            <span className="wv-type-pill">{field.type}</span>
                            {field.unit !== undefined && (
                              <div className="wv-field-sub">{s.fieldUnit(field.unit)}</div>
                            )}
                            {field.precision !== undefined && (
                              <div className="wv-field-sub num">scale {field.precision.scale}</div>
                            )}
                          </td>
                          <td>
                            <div className="wv-constraints-cell">
                              {(field.min !== undefined || field.max !== undefined) && (
                                <span className="wv-constraint-tag num">
                                  {s.fieldRange(field.min, field.max)}
                                </span>
                              )}
                              {field.ref !== undefined && (
                                <span className="wv-constraint-tag wv-mono-text">
                                  {s.fieldRef(field.ref.table)}
                                </span>
                              )}
                              {field.values !== undefined && field.values.length > 0 && (
                                <div className="wv-enum-list">
                                  {field.values.map((v) => (
                                    <span key={v} className="wv-enum-chip">
                                      {v}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {field.examples !== undefined && field.examples.length > 0 && (
                                <div className="wv-field-sub">
                                  {s.fieldExamples(field.examples)}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="wv-field-desc">{field.description}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {table.rule !== undefined && (
              <section className="wv-rule-card">
                <div className="wv-rule-head">
                  <h3>{s.tableDerivedRule}</h3>
                  <span className="wv-mono-id num">
                    {table.rule.id} · v{table.rule.version}
                  </span>
                </div>
                {table.rule.depends_on.length > 0 && (
                  <div className="wv-rule-deps">
                    <span className="wv-meta-k">{s.tableDependsOn}:</span>
                    <span className="wv-mono-text">{table.rule.depends_on.join(", ")}</span>
                  </div>
                )}
                <pre className="wv-rule-sql">{table.rule.sql}</pre>
              </section>
            )}

            {table.described_by !== undefined && (
              <p className="wv-schema-foot">
                {s.tableDescribedBy(who(table.described_by.actor, "within"), table.described_by.sv)}
              </p>
            )}
          </div>
        )}
      </Tabs>
    </div>
  );
}
