// The connections (`/connections`, docs/spec/13-web-viewer/05-browsing.md §1): each with its
// scopes, its slot range and its last use, and what a person does with it (§11).

import type { Connection, ConnectionsListResult } from "@fluxvita/saveslot-contract";
import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { WebClient } from "../client.ts";
import { useCursorList } from "../hooks/useCursorList.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { type ConnectionAction, ConnectionDialog } from "./ConnectionDialogs.tsx";
import { CursorListBody } from "./CursorListBody.tsx";
import { RefreshIcon } from "./Icons.tsx";
import { InstantText } from "./Zones.tsx";

/** One connection. No range given is every slot; an empty one is none, not all. */
export function ConnectionRow({
  connection: c,
  locale,
  onAction,
}: {
  readonly connection: Connection;
  readonly locale: ViewerLocale;
  readonly onAction: (action: ConnectionAction) => void;
}) {
  const s = getStrings(locale);
  const at = (iso: string) => <InstantText at={iso} locale={locale} />;
  return (
    <div className="wv-pending-row">
      <div className="wv-pending-row-main">
        <div className="wv-pending-row-head">
          <span className="wv-pending-summary">{c.name}</span>
          {c.state !== undefined && (
            <span className="wv-mark-chip is-neutral">{s.connectionStates[c.state]}</span>
          )}
          <span className="wv-meta-chip">{s.connectionVia[c.via]}</span>
          <span className="wv-mono-sub num">{c.id}</span>
        </div>
        <dl className="wv-kv-table">
          <dt>{s.connectionScopes}</dt>
          <dd className="wv-mono-text">{c.scopes.join(", ")}</dd>
          <dt>{s.connectionSlots}</dt>
          <dd>
            {c.slots === undefined
              ? s.connectionAllSlots
              : c.slots.length === 0
                ? s.connectionNoSlots
                : c.slots.map((x) => x.slot).join(", ")}
          </dd>
          <dt>{s.connectionLastUsed}</dt>
          <dd className="num">
            {c.last_used_at !== undefined ? at(c.last_used_at) : s.connectionNoUse}
          </dd>
          {c.last_activity_at !== undefined && (
            <>
              <dt>{s.connectionLastActivity}</dt>
              <dd className="num">{at(c.last_activity_at)}</dd>
            </>
          )}
          <dt>{s.connectionCreated}</dt>
          <dd className="num">{at(c.created_at)}</dd>
          {c.revoked_at !== undefined && (
            <>
              <dt>{s.connectionRevokedAt}</dt>
              <dd className="num">{at(c.revoked_at)}</dd>
            </>
          )}
        </dl>
        {/* A revoked or disabled one gives no access: nothing to manage here. */}
        {c.state === undefined && (
          <div className="wv-row-actions">
            <button type="button" className="wv-btn wv-btn-sm" onClick={() => onAction("rename")}>
              {s.connectionRename}
            </button>
            {(c.slots === undefined || c.slots.length > 1) && (
              <button type="button" className="wv-btn wv-btn-sm" onClick={() => onAction("narrow")}>
                {s.connectionNarrow}
              </button>
            )}
            <button
              type="button"
              className="wv-btn wv-btn-sm wv-btn-danger"
              onClick={() => onAction("revoke")}
            >
              {s.connectionRevoke}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ConnectionsPage({
  client,
  locale,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [inactive, setInactive] = useState(false);
  const [asked, setAsked] = useState<{ connection: Connection; action: ConnectionAction }>();
  const [told, setTold] = useState("");
  const toldRef = useRef<HTMLParagraphElement>(null);
  const read = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      client.listConnections({
        ...(inactive ? { include_revoked: true } : {}),
        limit: 50,
        ...(cursor !== undefined ? { cursor } : {}),
        signal,
      }),
    [client, inactive],
  );
  const list = useCursorList<ConnectionsListResult>({
    scope: String(inactive),
    read,
    onUnauthorized,
  });
  const connections = list.pages.flatMap((p) => p.connections);

  return (
    <div className="wv-list-page">
      <div className="wv-list-head">
        <div>
          <h1>{s.connectionsHeading}</h1>
          <p className="wv-list-sub">{s.connectionsSubtitle}</p>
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

      {/* Takes the focus once a step is done: the row it was started from may be gone. */}
      <p ref={toldRef} tabIndex={-1} role="status" className="wv-told">
        {told}
      </p>

      <div className="wv-pending-filters">
        <label className="wv-reconfirm-check">
          <input
            type="checkbox"
            checked={inactive}
            onChange={(e) => setInactive(e.target.checked)}
          />
          <span>{s.connectionsShowInactive}</span>
        </label>
      </div>

      <CursorListBody
        list={list}
        count={connections.length}
        emptyTitle={s.connectionsEmptyTitle}
        emptyDesc={s.connectionsEmptyDesc}
        locale={locale}
      >
        <div className="wv-section-head">
          <h2>{s.connectionsHeading}</h2>
          <span className="wv-section-count num">{list.pages[0]?.total}</span>
        </div>
        <div className="wv-pending-list">
          {connections.map((c) => (
            <ConnectionRow
              key={c.id}
              connection={c}
              locale={locale}
              onAction={(action) => {
                setTold("");
                setAsked({ connection: c, action });
              }}
            />
          ))}
        </div>
      </CursorListBody>

      {asked !== undefined && (
        <ConnectionDialog
          client={client}
          connection={asked.connection}
          action={asked.action}
          locale={locale}
          onClose={() => setAsked(undefined)}
          onDone={(text) => {
            flushSync(() => {
              setAsked(undefined);
              setTold(text);
            });
            toldRef.current?.focus();
            list.reload();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}
