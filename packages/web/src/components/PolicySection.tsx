// A slot's policy on its page, and asking for a change of it (docs/spec/13-web-viewer/05-browsing.md
// «Operations that need confirmation»).

import { AUTO_APPLY_CLASSES, type SlotPolicy } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type WebClient, WebError } from "../client.ts";
import { isExecuting, useAskedAt } from "../hooks/useAsked.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { PolicyDialog } from "./AskDialogs.tsx";
import { AskedList } from "./AskedList.tsx";

export function PolicySection({
  client,
  slotId,
  reload,
  locale,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slotId: string;
  /** Another value when the page was read again: the policy is too. */
  readonly reload: unknown;
  readonly locale: ViewerLocale;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const t = s.asked;
  const place = `slot:${slotId}`;
  const [policy, setPolicy] = useState<SlotPolicy>();
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const askedRef = useRef<HTMLHeadingElement>(null);
  const reading = useRef<AbortController | undefined>(undefined);

  const load = useCallback(() => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const { signal } = controller;
    client.getPolicy(slotId, signal).then(
      (x) => {
        if (signal.aborted) return;
        setPolicy(x);
        setError(null);
      },
      (e: unknown) => {
        if (signal.aborted) return;
        if (e instanceof WebError && e.status === 401) onUnauthorized(e.login, e.reason);
        else {
          // An earlier one is not shown as the one in effect.
          setPolicy(undefined);
          setError(formatError(e));
        }
      },
    );
  }, [client, slotId, onUnauthorized]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reload` is what reads it again.
  useEffect(() => {
    load();
    return () => reading.current?.abort();
  }, [load, reload]);

  const asks = useAskedAt(client, place, { onSettled: load, onUnauthorized });
  const auto = AUTO_APPLY_CLASSES.filter((x) => policy?.auto_apply.includes(x));

  return (
    <section className="wv-section-block">
      <div className="wv-section-head">
        <h2>{t.policy}</h2>
        <button
          type="button"
          className="wv-btn wv-btn-sm wv-head-action"
          disabled={isExecuting(asks, "policy.set", slotId)}
          onClick={() => setChanging(true)}
        >
          {t.policyChange}
        </button>
      </div>
      <AskedList client={client} list={asks} firstRef={askedRef} locale={locale} />
      {error !== null ? (
        <div className="wv-banner wv-banner-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="wv-btn wv-btn-sm" onClick={load}>
            {s.retry}
          </button>
        </div>
      ) : policy === undefined ? (
        <div className="ss-empty-compact">{s.loading}</div>
      ) : (
        <dl className="wv-kv-table wv-policy">
          <dt>{t.policyAuto}</dt>
          <dd>
            {auto.length === AUTO_APPLY_CLASSES.length
              ? t.policyAutoAll
              : auto.length === 0
                ? t.policyAutoNone
                : auto.map((x) => t.classes[x]).join(locale === "zh-CN" ? "、" : "; ")}
          </dd>
          <dt>{t.policyUndo}</dt>
          <dd>{policy.undo_revoke_others === "apply" ? t.policyUndoOff : t.policyUndoOn}</dd>
          <dt>{t.policyMine}</dt>
          <dd>{policy.user_session_only === undefined ? t.policyMineOff : t.policyMineOn}</dd>
        </dl>
      )}
      {changing && (
        <PolicyDialog
          client={client}
          slotId={slotId}
          locale={locale}
          place={place}
          onClose={() => setChanging(false)}
          onDone={() => {
            flushSync(() => setChanging(false));
            askedRef.current?.focus();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </section>
  );
}
