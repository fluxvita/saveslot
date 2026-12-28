// The operations started from this page that a person confirms elsewhere, each with where it stands
// (docs/spec/13-web-viewer/05-browsing.md «Operations that need confirmation»).

import { type RefObject, useId } from "react";
import { type Asked, isSettled } from "../asked.ts";
import type { WebClient } from "../client.ts";
import { formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import type { AskedStrings } from "../i18n-asked.ts";

function titleOf(x: Asked, t: AskedStrings): string {
  if (x.kind === "connections.issue") return t.titleIssue(x.name);
  if (x.kind === "connections.update") return t.titleUpdate(x.name);
  if (x.kind === "artifact.share_invite") return t.titleInvite(x.name);
  if (x.kind === "artifact.share_confirm") return t.titleShare(x.name);
  return x.kind === "policy.set" ? t.titlePolicy(x.name) : t.export;
}

function doneText(x: Asked, t: AskedStrings): string {
  if (x.kind === "connections.issue") return t.doneIssue(x.name);
  if (x.kind === "connections.update") return t.doneUpdate(x.name);
  if (x.kind === "artifact.share_invite") return t.doneInvite;
  if (x.kind === "artifact.share_confirm") return t.doneShare(x.name);
  return x.kind === "policy.set" ? t.donePolicy(x.name) : t.doneExport;
}

function failedText(x: Asked, t: AskedStrings): string {
  const words = {
    "connections.issue": [t.failed, t.failedIssue],
    "connections.update": [t.failed],
    "policy.set": [t.failedPolicy],
    export: [t.failedExport],
    "artifact.share_invite": [t.failedInvite],
    "artifact.share_confirm": [t.failedShare],
  }[x.kind];
  return [...words, t.failedReason].join(" ");
}

/** Ten minutes away at most: the time alone, unless that is on another day. */
function untilText(at: string, locale: ViewerLocale): string {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : formatInstantShort(at, locale);
}

function statusText(x: Asked, t: AskedStrings, locale: ViewerLocale): string {
  switch (x.status) {
    case "waiting":
      return (x.unread ? t.wasWaiting : t.waiting)(untilText(x.expiresAt, locale));
    case "executing":
      return x.unread ? t.wasExecuting : t.executing;
    case "executed":
      return doneText(x, t);
    case "failed":
      return failedText(x, t);
    case "unknown":
      if (x.kind === "policy.set") return t.unknownPolicy;
      if (x.kind === "artifact.share_invite" || x.kind === "artifact.share_confirm")
        return t.unknownShare;
      return x.kind === "export" ? t.unknownExport : t.unknown;
    default:
      return t.notDone[x.status];
  }
}

export function AskedList({
  client,
  list,
  firstRef,
  locale,
}: {
  readonly client: WebClient;
  readonly list: readonly Asked[];
  /** The title of the newest: given the focus once it is recorded. */
  readonly firstRef: RefObject<HTMLHeadingElement | null>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const t = s.asked;
  const id = useId();
  if (list.length === 0) return null;
  return (
    <section className="wv-asked-list" aria-label={t.heading}>
      {list.map((x, i) => (
        <article key={x.id} className={`wv-asked is-${x.status}`}>
          <h3 ref={i === 0 ? firstRef : undefined} tabIndex={-1} aria-describedby={`${id}${x.id}`}>
            {titleOf(x, t)}
          </h3>
          {/* It changes by itself: told to a screen reader, and the focus stays where it is. */}
          <div role="status" id={`${id}${x.id}`}>
            <p>{statusText(x, t, locale)}</p>
            {x.unread && <p className="wv-asked-unread">{t.unread}</p>}
          </div>
          {x.status === "waiting" && (
            <>
              {x.confirmUrl !== undefined && (
                <>
                  <p>{t.signInFirst}</p>
                  <a
                    className="wv-btn wv-btn-primary"
                    href={x.confirmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t.openPage}
                  </a>
                </>
              )}
              <p>
                {x.confirmUrl !== undefined ? t.orTerminal : t.inTerminal}{" "}
                <code>saveslot approve</code>
              </p>
              <p className="wv-hint-text">{t.reload}</p>
            </>
          )}
          {isSettled(x) && (
            <button
              type="button"
              className="wv-btn wv-btn-sm"
              onClick={() => client.asked.remove(x.id)}
            >
              {s.close}
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
