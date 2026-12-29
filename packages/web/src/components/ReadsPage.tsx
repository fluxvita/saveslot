// The read audit (`/reads`, docs/spec/13-web-viewer/05-browsing.md §1, §2): what the connections
// and the user session read, and when. Versions only, never a value. What a person looks at in the
// viewer is not recorded, and the page says so.

import type { Connection, ReadRecord, ReadsListResult } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useState } from "react";
import type { BrowsingCatalogSlot } from "../browsing-contract.ts";
import type { WebClient } from "../client.ts";
import { everyPage } from "../cursor-list.ts";
import { useCursorList } from "../hooks/useCursorList.ts";
import { useWho } from "../hooks/useWho.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { formatTargetLabel } from "../record-format.ts";
import { CursorListBody } from "./CursorListBody.tsx";
import { RefreshIcon } from "./Icons.tsx";
import { InstantText } from "./Zones.tsx";

/** One read: who, when, by which operation, and what it reached. */
export function ReadRow({
  read,
  locale,
}: {
  readonly read: ReadRecord;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const who = useWho(locale);
  const rows = read.rows ?? [];
  const total = read.rows_total ?? rows.length;
  const kind = s.readsActorKind[read.actor.kind];
  // A table comes with its slot's name; one dropped since, with the last name it had.
  const named = (table: string, dropped: string | undefined) =>
    dropped === undefined ? table : `${table} (${s.readsDropped})`;
  const where = read.table !== undefined ? named(read.table, read.dropped_table) : read.slot;
  return (
    <div className="wv-pending-row">
      <div className="wv-pending-row-main">
        <div className="wv-pending-row-head">
          <span className="wv-pending-summary">{who(read.actor)}</span>
          {kind !== undefined && <span className="wv-meta-chip">{kind}</span>}
          {read.actor.state !== undefined && (
            <span className="wv-mark-chip is-neutral">{s.connectionStates[read.actor.state]}</span>
          )}
          <span className="wv-meta-chip">{s.readsOperations[read.operation]}</span>
          {read.selfcheck === true && <span className="wv-meta-chip">{s.readsSelfcheck}</span>}
          {where !== undefined && <span className="wv-mono-sub">{where}</span>}
        </div>
        <div className="wv-pending-meta num">
          <InstantText at={read.at} locale={locale} />
          {read.source !== undefined && (
            <span>
              {s.readsSource}: <span className="wv-mono-text">{read.source}</span>
            </span>
          )}
          {read.fetched_rows !== undefined && <span>{s.readsFetched(read.fetched_rows)}</span>}
          {(read.coarse ?? []).map((c) => (
            <span key={c.dropped_table ?? c.table}>
              {s.readsWholeTable(named(c.table, c.dropped_table), c.pos)}
            </span>
          ))}
          {read.origin !== undefined && (
            <span>
              {read.origin.trial === true ? s.readsArtifactTrial : s.readsArtifact}:{" "}
              <span className="wv-mono-text">{read.origin.artifact}</span>
            </span>
          )}
          {read.task !== undefined && (
            <span>
              {s.readsTask}: {read.task}
            </span>
          )}
        </div>
        {rows.length > 0 && (
          <details className="wv-read-rows">
            <summary>{s.readsRows(total)}</summary>
            <ul>
              {rows.map((r) => (
                <li
                  key={`${r.dropped_table ?? r.target.table}/${formatTargetLabel(r.target, locale)}/${r.seq}`}
                  className="wv-mono-sub num"
                >
                  {named(r.target.table, r.dropped_table)} · {formatTargetLabel(r.target, locale)} ·{" "}
                  {s.readsVersion(r.seq)}
                </li>
              ))}
              {total > rows.length && <li>{s.readsMoreRows(total - rows.length)}</li>}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

export function ReadsPage({
  client,
  locale,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [connection, setConnection] = useState("");
  const [connections, setConnections] = useState<readonly Connection[]>([]);
  const [missing, setMissing] = useState(false);
  const [slot, setSlot] = useState("");
  const [slots, setSlots] = useState<readonly BrowsingCatalogSlot[]>([]);
  const [slotsMissing, setSlotsMissing] = useState(false);

  // What the filters offer: every connection, every slot. Without them the list still works.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    everyPage(
      (cursor) =>
        client.listConnections({
          include_revoked: true,
          limit: 200,
          ...(cursor !== undefined ? { cursor } : {}),
          signal,
        }),
      (page) => !signal.aborted && setConnections((had) => [...had, ...page.connections]),
    ).catch(() => !signal.aborted && setMissing(true));
    everyPage(
      (cursor) =>
        client.listSlots({ limit: 200, ...(cursor !== undefined ? { cursor } : {}), signal }),
      (page) => !signal.aborted && setSlots((had) => [...had, ...page.slots]),
    ).catch(() => !signal.aborted && setSlotsMissing(true));
    return () => {
      controller.abort();
      setConnections([]);
      setMissing(false);
      setSlots([]);
      setSlotsMissing(false);
    };
  }, [client]);

  const read = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      client.listReads({
        ...(connection !== "" ? { connection } : {}),
        ...(slot !== "" ? { slot } : {}),
        limit: 50,
        ...(cursor !== undefined ? { cursor } : {}),
        signal,
      }),
    [client, connection, slot],
  );
  const list = useCursorList<ReadsListResult>({
    scope: JSON.stringify([connection, slot]),
    read,
    onUnauthorized,
  });
  const reads = list.pages.flatMap((p) => p.reads);
  const first = list.pages[0];

  return (
    <div className="wv-list-page">
      <div className="wv-list-head">
        <div>
          <h1>{s.readsHeading}</h1>
          <p className="wv-list-sub">{s.readsSubtitle}</p>
        </div>
        <button
          type="button"
          className="wv-btn wv-btn-sm"
          disabled={list.loading}
          onClick={list.reload}
        >
          <RefreshIcon />
          <span>{s.activityRefreshBtn}</span>
        </button>
      </div>

      <div className="wv-banner wv-banner-neutral" role="note">
        <span>
          {s.readsSelfNotice}
          {first !== undefined &&
            ` ${s.readsCoveredSince(formatInstantShort(first.covered_since, locale, { includeYear: true }))}`}
        </span>
      </div>

      <div className="wv-pending-filters">
        <label className="wv-field wv-pending-filter-field">
          <span>{s.readsConnectionFilter}</span>
          <select
            className="wv-select"
            value={connection}
            onChange={(e) => setConnection(e.target.value)}
          >
            <option value="">{s.readsAllReaders}</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.state === undefined ? c.name : `${c.name} (${s.connectionStates[c.state]})`}
              </option>
            ))}
            {missing && <option disabled>{s.readsConnectionsMissing}</option>}
          </select>
        </label>
        <label className="wv-field wv-pending-filter-field">
          <span>{s.pendingSlotFilterLabel}</span>
          <select className="wv-select" value={slot} onChange={(e) => setSlot(e.target.value)}>
            <option value="">{s.allSlots}</option>
            {slots.map((sl) => (
              <option key={sl.slot_id} value={sl.slot}>
                {sl.slot}
              </option>
            ))}
            {slotsMissing && <option disabled>{s.readsSlotsMissing}</option>}
          </select>
        </label>
      </div>

      {slot !== "" && (
        <div className="wv-banner wv-banner-neutral" role="note">
          <span>{s.readsSlotNotice}</span>
        </div>
      )}

      <CursorListBody
        list={list}
        count={reads.length}
        emptyTitle={s.readsEmptyTitle}
        emptyDesc={s.readsEmptyDesc}
        locale={locale}
      >
        <div className="wv-section-head">
          <h2>{s.readsHeading}</h2>
          <span className="wv-section-count num">{first?.total}</span>
        </div>
        <div className="wv-pending-list">
          {reads.map((r) => (
            <ReadRow key={r.read} read={r} locale={locale} />
          ))}
        </div>
      </CursorListBody>
    </div>
  );
}
