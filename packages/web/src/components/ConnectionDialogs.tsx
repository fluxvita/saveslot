// What a person does with a connection from its row (docs/spec/13-web-viewer/05-browsing.md §11):
// revoke it, rename it, narrow its slot range, or ask for a wider one, which is confirmed elsewhere.

import type { Connection } from "@fluxvita/saveslot-contract";
import { useState } from "react";
import type { WebClient } from "../client.ts";
import { everyPage } from "../cursor-list.ts";
import { useAsk, useFresh } from "../hooks/useAsked.ts";
import { getStrings } from "../i18n.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import {
  type AskDialogProps,
  askRefusal,
  Check,
  everySlot,
  Fresh,
  NotHere,
  SlotChoices,
} from "./AskDialogs.tsx";

export type ConnectionAction = "revoke" | "rename" | "narrow" | "widen";

interface DialogProps extends AskDialogProps {
  readonly connection: Connection;
  /** The page it is on. */
  readonly place: string;
}

export function ConnectionDialog({
  action,
  ...p
}: DialogProps & { readonly action: ConnectionAction }) {
  if (action === "revoke") return <RevokeDialog {...p} />;
  if (action === "rename") return <RenameDialog {...p} />;
  return action === "narrow" ? <NarrowDialog {...p} /> : <WidenDialog {...p} />;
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

/** The connection as it is now and every slot: what is sent is the whole new range. */
async function rangeNow(client: WebClient, id: string, signal: AbortSignal) {
  let connection: Connection | undefined;
  const [slots] = await Promise.all([
    everySlot(client, signal),
    everyPage(
      (cursor) =>
        client.listConnections({ limit: 200, ...(cursor !== undefined ? { cursor } : {}), signal }),
      (page) => {
        connection ??= page.connections.find((x) => x.id === id);
      },
    ),
  ]);
  return { slots, connection };
}

function NarrowDialog({ client, connection: c, onDone, place, ...p }: DialogProps) {
  const s = getStrings(p.locale);
  const ask = useAsk(client);
  const now = useFresh((signal) => rangeNow(client, c.id, signal), p.onUnauthorized);
  const range = now.value?.connection;
  const all = range !== undefined && range.slots === undefined;
  // Every slot, for a connection that has all.
  const choices = range === undefined ? [] : (range.slots ?? now.value?.slots ?? []);
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const kept = choices.filter((x) => !out.has(x.slot_id)).map((x) => x.slot_id);
  return (
    <ActionDialog
      {...p}
      title={s.connectionNarrow}
      confirm={s.connectionNarrow}
      // From all, a list of every slot is narrower too: without those created later.
      ready={kept.length > 0 && (all || out.size > 0)}
      noAnswer={s.asked.noAnswerNarrow}
      refusal={(e) =>
        e.code === "insufficient_scope" ? s.connectionNarrowRefused : askRefusal(p.locale)(e)
      }
      run={async () => {
        const o = { slots: kept };
        const became = await ask(
          { kind: "connections.update", place, target: c.id, name: c.name },
          o,
          (key) => client.updateConnection(c.id, o, key),
        );
        onDone(became === "asked" ? s.asked.recordedWider : s.connectionNarrowed(c.name));
      }}
    >
      <p className="wv-hint-text">{s.connectionNarrowAsk(c.name)}</p>
      {all && <p className="wv-hint-text">{s.connectionNarrowFromAll}</p>}
      <Fresh failed={now.failed} loading={now.value === undefined} locale={p.locale}>
        {range === undefined ? (
          <p className="wv-hint-text">{s.asked.connectionGone}</p>
        ) : (
          <SlotChoices
            legend={s.connectionNarrowKeep}
            choices={choices}
            chosen={new Set(kept)}
            onChange={(next) =>
              setOut(new Set(choices.map((x) => x.slot_id).filter((x) => !next.has(x))))
            }
          />
        )}
      </Fresh>
      {range !== undefined && kept.length === 0 && (
        <p className="wv-hint-text">{s.connectionNarrowNone}</p>
      )}
      <p className="wv-hint-text">
        {s.connectionNarrowDeleting} <code>saveslot connection slots {c.id} --add …</code>
      </p>
    </ActionDialog>
  );
}

function WidenDialog({ client, connection: c, onDone, place, ...p }: DialogProps) {
  const s = getStrings(p.locale);
  const t = s.asked;
  const ask = useAsk(client);
  const now = useFresh((signal) => rangeNow(client, c.id, signal), p.onUnauthorized);
  const [all, setAll] = useState(false);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const range = now.value?.connection?.slots;
  const has = new Set<string>(range?.map((x) => x.slot_id));
  const choices = now.value?.slots.filter((x) => !has.has(x.slot_id)) ?? [];
  return (
    <ActionDialog
      {...p}
      title={t.widen}
      confirm={t.submit}
      note={t.notYet}
      ready={range !== undefined && (all || added.size > 0)}
      noAnswer={t.noAnswer}
      refusal={askRefusal(p.locale)}
      run={async () => {
        const o = { slots: all ? ("all" as const) : [...has, ...added] };
        const became = await ask(
          { kind: "connections.update", place, target: c.id, name: c.name },
          o,
          (key) => client.updateConnection(c.id, o, key),
        );
        // Done at once: another gave it these slots meanwhile.
        if (became === "asked") onDone();
        else onDone(t.doneUpdate(c.name));
      }}
    >
      <NotHere client={client} locale={p.locale} />
      <p className="wv-hint-text">{t.widenAsk(c.name)}</p>
      <Fresh failed={now.failed} loading={now.value === undefined} locale={p.locale}>
        {range === undefined ? (
          <p className="wv-hint-text">
            {now.value?.connection === undefined ? t.connectionGone : t.widenIsAll}
          </p>
        ) : (
          <>
            <Check checked={all} onChange={() => setAll(!all)}>
              {t.issueAll}
            </Check>
            {!all && choices.length > 0 && (
              <SlotChoices
                legend={t.widenAdd}
                choices={choices}
                chosen={added}
                onChange={setAdded}
              />
            )}
            {choices.length === 0 && <p className="wv-hint-text">{t.widenNothing}</p>}
            {!all && (
              <p className="wv-hint-text">
                {t.widenDeleting} <code>saveslot connection slots {c.id} --add …</code>
              </p>
            )}
          </>
        )}
      </Fresh>
    </ActionDialog>
  );
}
