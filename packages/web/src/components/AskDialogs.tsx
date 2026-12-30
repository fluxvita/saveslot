// What a person asks for here and confirms elsewhere (docs/spec/13-web-viewer/05-browsing.md
// «Operations that need confirmation»): issue a connection, change a slot's policy, export. Widening
// a connection is with the other steps on one (./ConnectionDialogs.tsx).

import {
  AUTO_APPLY_CLASSES,
  type AutoApplyClass,
  type PolicySetParams,
  type Scope,
  type SlotPolicy,
} from "@fluxvita/saveslot-contract";
import { type ReactNode, useEffect, useId, useState } from "react";
import { isSettled } from "../asked.ts";
import { type WebClient, WebError } from "../client.ts";
import { everyPage } from "../cursor-list.ts";
import { readAsked, useAsk, useAskedList, useFresh } from "../hooks/useAsked.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import { CopyText } from "./CopyText.tsx";
import { Words } from "./Words.tsx";

export interface AskDialogProps {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  /** Recorded, and shown as waiting; or done, with what to tell the person. */
  readonly onDone: (told?: string) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}

export interface SlotChoice {
  readonly slot: string;
  readonly slot_id: string;
}

/** Every slot there is now. */
export async function everySlot(client: WebClient, signal: AbortSignal): Promise<SlotChoice[]> {
  const found: SlotChoice[] = [];
  await everyPage(
    (cursor) =>
      client.listSlots({ limit: 200, ...(cursor !== undefined ? { cursor } : {}), signal }),
    (page) => found.push(...page.slots),
  );
  return found;
}

/** The refusal every one of these may get. */
export const askRefusal =
  (locale: ViewerLocale) =>
  (e: WebError): string | undefined =>
    e.code === "rate_limited" ? getStrings(locale).asked.tooMany(e.retryAfter) : undefined;

const APPROVE = "saveslot approve";

/** Before anything is filled in: where it has to be confirmed, when that cannot be in the browser. */
export function NotHere({
  client,
  locale,
}: {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  if (client.session?.confirms_in_browser !== false) return null;
  return (
    <div className="wv-banner wv-banner-warn wv-not-here">
      <span>{s.asked.notHere}</span>
      <code>{APPROVE}</code>
      <CopyText text={APPROVE} small t={s.shared}>
        {s.pendingCopyCommand}
      </CopyText>
    </div>
  );
}

/** What a dialog reads when it opens, or that it could not be read: then nothing can be sent. */
export function Fresh({
  failed,
  loading,
  locale,
  children,
}: {
  readonly failed: unknown;
  readonly loading: boolean;
  readonly locale: ViewerLocale;
  readonly children: ReactNode;
}) {
  const s = getStrings(locale);
  if (failed !== undefined)
    return (
      <div className="wv-banner wv-banner-bad" role="alert">
        <span>
          {s.asked.unreadFirst} {formatError(failed)}
        </span>
      </div>
    );
  return loading ? <div className="ss-empty-compact">{s.loading}</div> : children;
}

/** Slots to choose from, by their IDs. */
export function SlotChoices({
  legend,
  choices,
  chosen,
  onChange,
}: {
  readonly legend: string;
  readonly choices: readonly SlotChoice[];
  readonly chosen: ReadonlySet<string>;
  readonly onChange: (next: ReadonlySet<string>) => void;
}) {
  return (
    <fieldset className="wv-slot-choices">
      <legend>{legend}</legend>
      {choices.map((x) => (
        <Check
          key={x.slot_id}
          checked={chosen.has(x.slot_id)}
          onChange={() => onChange(toggled(chosen, x.slot_id))}
        >
          {x.slot}
        </Check>
      ))}
    </fieldset>
  );
}

export function toggled<T>(set: ReadonlySet<T>, x: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(x)) next.add(x);
  return next;
}

export function Check({
  checked,
  onChange,
  note,
  children,
}: {
  readonly checked: boolean;
  readonly onChange: () => void;
  /** What it is when it is not ticked, below it. */
  readonly note?: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  const described = note === undefined ? {} : { "aria-describedby": id };
  return (
    <div>
      <label className="wv-reconfirm-check">
        <input type="checkbox" checked={checked} onChange={onChange} {...described} />
        <span>{children}</span>
      </label>
      {note !== undefined && (
        <p id={id} className="wv-check-note">
          {note}
        </p>
      )}
    </div>
  );
}

export function IssueDialog({ client, onDone, ...p }: AskDialogProps & { place: string }) {
  const s = getStrings(p.locale);
  const t = s.asked;
  const ask = useAsk(client);
  const slots = useFresh((signal) => everySlot(client, signal), p.onUnauthorized);
  const [typed, setTyped] = useState("");
  const [scopes, setScopes] = useState<ReadonlySet<Scope>>(new Set());
  const [range, setRange] = useState<"all" | "some">();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const name = typed.trim();
  const ranged = range === "all" || (range === "some" && chosen.size > 0);
  return (
    <ActionDialog
      {...p}
      title={t.issue}
      confirm={t.submit}
      note={t.notYet}
      ready={name !== "" && scopes.has("saveslot.read") && ranged}
      noAnswer={t.noAnswer}
      refusal={askRefusal(p.locale)}
      run={async () => {
        const o = {
          name,
          scopes: SCOPES_SHOWN.filter((x) => scopes.has(x)),
          // Left out it is every slot: only when that was chosen.
          ...(range === "all" ? {} : { slots: [...chosen] }),
        };
        await ask({ kind: "connections.issue", place: p.place, name }, o, (key) =>
          client.issueConnection(o, key),
        );
        onDone();
      }}
    >
      <NotHere client={client} locale={p.locale} />
      <p className="wv-hint-text">
        <Words text={t.issueFor} />
      </p>
      <label className="wv-field">
        <span>{t.issueName}</span>
        <input className="wv-input" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </label>
      <fieldset className="wv-slot-choices is-whole">
        <legend>{t.issueScopes}</legend>
        {SCOPES_SHOWN.map((x) => (
          <Check key={x} checked={scopes.has(x)} onChange={() => setScopes(toggled(scopes, x))}>
            <code>{x}</code> <span className="wv-choice-note">{t.scopes[x]}</span>
          </Check>
        ))}
      </fieldset>
      {!scopes.has("saveslot.read") && <p className="wv-hint-text">{t.issueReadNeeded}</p>}
      <fieldset className="wv-slot-choices is-whole">
        <legend>{t.issueRange}</legend>
        {(["all", "some"] as const).map((x) => (
          <label key={x} className="wv-reconfirm-check">
            <input type="radio" name="range" checked={range === x} onChange={() => setRange(x)} />
            <span>{x === "all" ? t.issueAll : t.issueSome}</span>
          </label>
        ))}
      </fieldset>
      {range === "some" && (
        <Fresh failed={slots.failed} loading={slots.value === undefined} locale={p.locale}>
          <SlotChoices
            legend={t.issueChoose}
            choices={slots.value ?? []}
            chosen={chosen}
            onChange={setChosen}
          />
        </Fresh>
      )}
      {!ranged && <p className="wv-hint-text">{t.issueNoRange}</p>}
      <p className="wv-hint-text">{t.issueToken}</p>
    </ActionDialog>
  );
}

const SCOPES_SHOWN: readonly Scope[] = [
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
  "saveslot.delete",
  "saveslot.artifact",
];

const MINE = [{ type: "schema_change", decision: "confirm" }] as const;

export function PolicyDialog({
  client,
  onDone,
  slotId,
  ...p
}: AskDialogProps & { readonly place: string; readonly slotId: string }) {
  const t = getStrings(p.locale).asked;
  const ask = useAsk(client);
  const { value: policy, failed } = useFresh(
    (signal) => client.getPolicy(slotId, signal),
    p.onUnauthorized,
  );
  // What is turned over against the policy read: nothing of it is a value of an earlier one.
  const [classes, setClasses] = useState<ReadonlySet<AutoApplyClass>>(new Set());
  const [undo, setUndo] = useState(false);
  const [mine, setMine] = useState(false);
  const change = policy === undefined ? undefined : policyChange(policy, { classes, undo, mine });
  return (
    <ActionDialog
      {...p}
      title={t.policyChange}
      confirm={t.submit}
      note={t.notYet}
      ready={change !== undefined && Object.keys(change).length > 0}
      noAnswer={t.noAnswer}
      refusal={askRefusal(p.locale)}
      run={async () => {
        if (policy === undefined || change === undefined) return;
        const { slot } = policy;
        await ask(
          { kind: "policy.set", place: p.place, target: slotId, name: slot },
          { slot, change },
          (key) => client.setPolicy(slot, change, key),
        );
        onDone();
      }}
    >
      <NotHere client={client} locale={p.locale} />
      <Fresh failed={failed} loading={policy === undefined} locale={p.locale}>
        {policy !== undefined && (
          <>
            <p className="wv-hint-text">{t.policyAsk(policy.slot)}</p>
            <fieldset className="wv-slot-choices is-whole">
              <legend>{t.policyAuto}</legend>
              {AUTO_APPLY_CLASSES.map((x) => (
                <Check
                  key={x}
                  checked={policy.auto_apply.includes(x) !== classes.has(x)}
                  onChange={() => setClasses(toggled(classes, x))}
                >
                  {t.classes[x]}
                </Check>
              ))}
            </fieldset>
            <p className="wv-hint-text">{t.policyAutoNote}</p>
            <fieldset className="wv-slot-choices is-whole">
              <legend>{t.policyOnlyYou}</legend>
              <Check
                checked={(policy.undo_revoke_others === "user_confirms") !== undo}
                onChange={() => setUndo(!undo)}
                note={t.policyElse(t.policyUndoOff)}
              >
                {t.policyUndo}
              </Check>
              <Check
                checked={(policy.user_session_only !== undefined) !== mine}
                onChange={() => setMine(!mine)}
                note={t.policyElse(t.policyMineOff)}
              >
                {t.policyMine}
              </Check>
            </fieldset>
            <div className="wv-ask-changes" role="status">
              <h3>{t.policyWhat}</h3>
              {change === undefined || Object.keys(change).length === 0 ? (
                <p>{t.policyNoChange}</p>
              ) : (
                <ul>
                  {AUTO_APPLY_CLASSES.filter((x) => classes.has(x)).map((x) => (
                    <li key={x}>
                      {policy.auto_apply.includes(x)
                        ? t.policyFromNow(t.classes[x])
                        : t.policyNoLonger(t.classes[x])}
                    </li>
                  ))}
                  {undo && (
                    <li>
                      {change.undo_revoke_others === "apply"
                        ? t.policyNoLonger(t.policyUndo)
                        : t.policyFromNow(t.policyUndo)}
                    </li>
                  )}
                  {mine && (
                    <li>
                      {t.policyIs(
                        t.policyMine,
                        change.user_session_only?.length === 0 ? t.policyMineOff : t.policyMineOn,
                      )}
                    </li>
                  )}
                </ul>
              )}
            </div>
          </>
        )}
      </Fresh>
    </ActionDialog>
  );
}

/** The keys that change, each with its whole new value. */
export function policyChange(
  now: SlotPolicy,
  turned: {
    readonly classes: ReadonlySet<AutoApplyClass>;
    readonly undo: boolean;
    readonly mine: boolean;
  },
): Omit<PolicySetParams, "slot"> {
  return {
    ...(turned.classes.size > 0
      ? {
          auto_apply: AUTO_APPLY_CLASSES.filter(
            (x) => now.auto_apply.includes(x) !== turned.classes.has(x),
          ),
        }
      : {}),
    ...(turned.undo
      ? { undo_revoke_others: now.undo_revoke_others === "apply" ? "user_confirms" : "apply" }
      : {}),
    ...(turned.mine ? { user_session_only: now.user_session_only === undefined ? MINE : [] } : {}),
  };
}

export function ExportDialog({ client, onDone, ...p }: AskDialogProps & { place: string }) {
  const t = getStrings(p.locale).asked;
  const ask = useAsk(client);
  return (
    <ActionDialog
      {...p}
      title={t.export}
      confirm={t.submit}
      note={t.notYet}
      noAnswer={t.noAnswer}
      refusal={askRefusal(p.locale)}
      run={async () => {
        await ask({ kind: "export", place: p.place, name: "" }, {}, (key) => client.exportAll(key));
        onDone();
      }}
    >
      <NotHere client={client} locale={p.locale} />
      <p className="wv-hint-text">{t.exportWhat}</p>
      <p className="wv-hint-text">
        <Words text={t.exportWhere} />
      </p>
    </ActionDialog>
  );
}

/** Asked before signing out while something waits or is being carried out: what becomes of each. */
export function LeaveDialog({
  client,
  locale,
  run,
  onClose,
  onUnauthorized,
}: Omit<AskDialogProps, "onDone"> & { readonly run: () => Promise<void> }) {
  const s = getStrings(locale);
  const t = s.asked;
  const open = useAskedList(client).filter((x) => !isSettled(x));
  // A page reads only what was started from it: how the others stand is read now.
  useEffect(() => {
    const controller = new AbortController();
    const all = client.asked.list().filter((x) => !isSettled(x));
    void Promise.all(all.map((x) => readAsked(client, x, controller.signal))).catch(
      (e: unknown) => {
        if (e instanceof WebError && !controller.signal.aborted) onUnauthorized(e.login, e.reason);
      },
    );
    return () => controller.abort();
  }, [client, onUnauthorized]);
  const known = open.filter((x) => !x.unread);
  const waiting = known.filter((x) => x.status === "waiting").length;
  const executing = known.length - waiting;
  return (
    <ActionDialog
      title={s.signOut}
      confirm={s.signOut}
      run={run}
      locale={locale}
      onClose={onClose}
      onUnauthorized={onUnauthorized}
    >
      <div role="status">
        {waiting > 0 && <p className="wv-hint-text">{t.leaveWaiting(waiting)}</p>}
        {executing > 0 && <p className="wv-hint-text">{t.leaveExecuting(executing)}</p>}
        {known.length < open.length && <p className="wv-hint-text">{t.leaveUnread}</p>}
        {open.length === 0 && <p className="wv-hint-text">{t.leaveNone}</p>}
      </div>
    </ActionDialog>
  );
}
