// What a person does with a connection from its row (docs/spec/13-web-viewer/05-browsing.md §11):
// revoke it, rename it, narrow its slot range. Wider is the command line's (02-sessions §3.2).

import type { Connection } from "@fluxvita/saveslot-contract";
import { useEffect, useState } from "react";
import type { WebClient, WebError } from "../client.ts";
import { everyPage } from "../cursor-list.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { ActionDialog } from "./ActionDialog.tsx";

export type ConnectionAction = "revoke" | "rename" | "narrow";

interface DialogProps {
  readonly client: WebClient;
  readonly connection: Connection;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  /** Done, with what to tell the person. */
  readonly onDone: (told: string) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}

export function ConnectionDialog({
  action,
  ...p
}: DialogProps & { readonly action: ConnectionAction }) {
  if (action === "revoke") return <RevokeDialog {...p} />;
  return action === "rename" ? <RenameDialog {...p} /> : <NarrowDialog {...p} />;
}

function RevokeDialog({ client, connection: c, onDone, ...p }: DialogProps) {
  const s = getStrings(p.locale);
  return (
    <ActionDialog
      {...p}
      title={s.connectionRevoke}
      confirm={s.connectionRevoke}
      danger
      run={async () => {
        await client.revokeConnection(c.id);
        onDone(s.connectionRevoked(c.name));
      }}
    >
      <p className="wv-hint-text">{s.connectionRevokeAsk(c.name)}</p>
    </ActionDialog>
  );
}

function RenameDialog({ client, connection: c, onDone, ...p }: DialogProps) {
  const s = getStrings(p.locale);
  const [typed, setName] = useState(c.name);
  const name = typed.trim();
  return (
    <ActionDialog
      {...p}
      title={s.connectionRename}
      confirm={s.connectionRename}
      ready={name !== "" && name !== c.name}
      run={async () => {
        const now = await client.updateConnection(c.id, { name });
        onDone(s.connectionRenamed(c.name, now.name));
      }}
    >
      <label className="wv-field">
        <span>{s.connectionNewName}</span>
        <input className="wv-input" value={typed} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="wv-hint-text">{s.connectionRenameHint}</p>
    </ActionDialog>
  );
}

interface SlotChoice {
  readonly slot: string;
  readonly slot_id: string;
}

function NarrowDialog({ client, connection: c, onDone, ...p }: DialogProps) {
  const s = getStrings(p.locale);
  const { onUnauthorized } = p;
  const all = c.slots === undefined;
  // Every slot, for a connection that has all; undefined until each page is there.
  const [choices, setChoices] = useState<readonly SlotChoice[] | undefined>(c.slots);
  const [failed, setFailed] = useState<string | null>(null);
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!all) return;
    const controller = new AbortController();
    const { signal } = controller;
    const found: SlotChoice[] = [];
    everyPage(
      (cursor) =>
        client.listSlots({ limit: 200, ...(cursor !== undefined ? { cursor } : {}), signal }),
      (page) => found.push(...page.slots),
    ).then(
      () => !signal.aborted && setChoices(found),
      (e: WebError) => {
        if (signal.aborted) return;
        if (e.status === 401) onUnauthorized(e.login, e.reason);
        else setFailed(formatError(e));
      },
    );
    return () => controller.abort();
  }, [client, all, onUnauthorized]);

  const kept = (choices ?? []).filter((x) => !out.has(x.slot_id));
  return (
    <ActionDialog
      {...p}
      title={s.connectionNarrow}
      confirm={s.connectionNarrow}
      // From all, a list of every slot is narrower too: without those created later.
      ready={kept.length > 0 && (all || out.size > 0)}
      refusal={(e) => (e.code === "insufficient_scope" ? s.connectionNarrowRefused : undefined)}
      run={async () => {
        await client.updateConnection(c.id, { slots: kept.map((x) => x.slot_id) });
        onDone(s.connectionNarrowed(c.name));
      }}
    >
      <p className="wv-hint-text">{s.connectionNarrowAsk(c.name)}</p>
      {all && <p className="wv-hint-text">{s.connectionNarrowFromAll}</p>}
      {failed !== null ? (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{failed}</span>
        </div>
      ) : choices === undefined ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : (
        <fieldset className="wv-slot-choices">
          <legend>{s.connectionNarrowKeep}</legend>
          {choices.map((x) => (
            <label key={x.slot_id} className="wv-reconfirm-check">
              <input
                type="checkbox"
                checked={!out.has(x.slot_id)}
                onChange={(e) => {
                  const next = new Set(out);
                  if (e.target.checked) next.delete(x.slot_id);
                  else next.add(x.slot_id);
                  setOut(next);
                }}
              />
              <span>{x.slot}</span>
            </label>
          ))}
        </fieldset>
      )}
      {choices !== undefined && kept.length === 0 && (
        <p className="wv-hint-text">{s.connectionNarrowNone}</p>
      )}
      <p className="wv-hint-text">
        {s.connectionNarrowDeleting} <code>saveslot connection slots {c.id} --add …</code>
      </p>
    </ActionDialog>
  );
}
