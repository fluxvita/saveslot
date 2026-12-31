// The one dialog of sharing an Artifact (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own
// Artifact»): access scope first, specific people when relevant, and a prominent Copy link action.

import type {
  ArtifactEvaluation,
  ArtifactShare,
  ArtifactSharePreviewResult,
  ArtifactSharesResult,
} from "@fluxvita/saveslot-contract";
import { ArtifactBlocks, type ThemeMode } from "@fluxvita/saveslot-ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { answered } from "../asked.ts";
import { type WebClient, WebError } from "../client.ts";
import { useFresh } from "../hooks/useAsked.ts";
import { type Seen, type Shares, unusable } from "../hooks/useShares.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import type { SharedStrings } from "../i18n-shared.ts";
import { formatError } from "../pending-helpers.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import { Fresh } from "./AskDialogs.tsx";
import { CopyText } from "./CopyText.tsx";
import { LinkIcon } from "./Icons.tsx";
import { Overlay } from "./Overlay.tsx";
import { Gives, WhatChanged } from "./ShareChanges.tsx";
import { AddressExpired } from "./SignInAgain.tsx";

type ResumeTarget = "public" | "people" | string;

type Step =
  | { readonly kind: "publish" | "reset" | "preview" | "take_off_public" }
  | { readonly kind: "resume"; readonly target?: ResumeTarget }
  | { readonly kind: "remove"; readonly share: ArtifactShare };

interface Props {
  readonly client: WebClient;
  readonly artifactId: string;
  /** The Artifact's. */
  readonly title: string;
  /** The Artifact's, to name its queries and blocks by. */
  readonly blocks: readonly unknown[];
  /** The Artifact Spec's declared parameters, for readable parameter labels. */
  readonly specParams?: unknown;
  /** Latest evaluation on the page, for schema-defined column display labels. */
  readonly evaluation?: ArtifactEvaluation | undefined;
  readonly shares: Shares & { readonly reload: () => Promise<void> };
  /** The revision the page shows. */
  readonly rev: number;
  /** What was shown before it was read again. */
  readonly seen: Seen | undefined;
  readonly onSeen: (seen: Seen) => void;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}

const nameOf = (x: ArtifactShare, t: SharedStrings) => x.email ?? x.account ?? t.accountUnknown;

function stateTone(state: ArtifactShare["state"]): "ok" | "warn" | "wait" | "off" {
  if (state === "active") return "ok";
  if (state === "paused") return "warn";
  if (state === "not_opened") return "wait";
  return "off";
}

/** What a refusal means here; undefined: it is shown as it came. */
function refusalOf(e: WebError, t: SharedStrings): string | undefined {
  if (e.code === "confirmation_mismatch") return t.changedNow;
  if (e.code === "rate_limited") return t.tooMany(e.retryAfter);
  return e.reason === undefined ? undefined : t.refused[e.reason];
}

export function ShareDialog({ shares, rev, seen: shown, onSeen, onClose, ...p }: Props) {
  const { client, artifactId, locale } = p;
  const s = getStrings(locale);
  const t = s.shared;
  const id = useId();
  const { value: now } = shares;
  const reload = () => void shares.reload();
  /** Not what was seen: said, with what it gives now, before anything is sent. */
  const changed =
    now?.acceptance !== undefined &&
    shown !== undefined &&
    (now.acceptance !== shown.acceptance || rev !== shown.rev);
  const agreed = () => onSeen({ acceptance: now?.acceptance, rev });
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState<"add" | "unpublish">();
  /** Told so when adding: what was typed stays, and the person signs in again when they will. */
  const [addressExpired, setAddressExpired] = useState(false);
  /** What was done, or why it was not; `copy`: with the link to send beside it. */
  const [told, setTold] = useState<{ text: string; bad?: true; copy?: true }>();
  const [step, setStep] = useState<Step>();
  const toldRef = useRef<HTMLDivElement>(null);
  const link = useLink(client, artifactId, shares, p.onUnauthorized);
  // Not while it is being read again: what is sent is what is shown.
  const busy = sending !== undefined || shares.loading;
  const hasEmail = email.trim() !== "";

  /** Says what was done where the focus goes: what had it may be gone. */
  const tell = (text: string, more: { copy?: true } = {}) => {
    flushSync(() => {
      setStep(undefined);
      setTold({ text, ...more });
    });
    toldRef.current?.focus();
    reload();
  };
  /** One sent from the dialog itself: a refusal is said in it, and how things stand read again. */
  const send = async (kind: "add" | "unpublish", run: () => Promise<void>, noAnswer: string) => {
    setSending(kind);
    setTold(undefined);
    try {
      await run();
    } catch (e) {
      if (e instanceof WebError && e.status === 401) return p.onUnauthorized(e.login, e.reason);
      if (e instanceof WebError && e.reason === "verified_email_expired") {
        setAddressExpired(true);
        return;
      }
      const text =
        e instanceof WebError && answered(e)
          ? e.code === "not_found" && e.reason === "share"
            ? t.removeGone
            : (refusalOf(e, t) ?? formatError(e))
          : noAnswer;
      setTold({ text, bad: true });
      reload();
    } finally {
      setSending(undefined);
    }
  };
  const add = () => {
    const to = email.trim();
    const acceptance = now?.acceptance;
    if (busy || to === "" || acceptance === undefined) return;
    void send(
      "add",
      async () => {
        const share = await client.share(artifactId, { email: to }, acceptance);
        setEmail("");
        agreed();
        const who = share.email ?? to;
        if (share.state === "not_opened") tell(t.added(who), { copy: true });
        // On the list already, and it stays as it was: not always seen.
        else if (share.state === "active") tell(t.addedBefore(who), { copy: true });
        else tell(t.addedNotSeen(who, t.shareStates[share.state], share.state === "paused"));
      },
      t.addNoAnswer,
    );
  };
  const unpublish = () =>
    void send(
      "unpublish",
      async () => {
        await client.unpublish(artifactId);
        tell(t.unpublished);
      },
      t.unpublishNoAnswer,
    );

  const heading = t.shareWhat(p.title);
  const pausedPeopleCount = now?.shares.filter((x) => x.state === "paused").length ?? 0;
  const isPublic = now?.access === "anyone";
  const hadLinkBefore =
    now !== undefined &&
    (now.link !== undefined ||
      now.link_lost === true ||
      now.shares.length > 0 ||
      now.public !== undefined);
  const steps = {
    ...p,
    now,
    changed,
    hadLinkBefore,
    reading: shares.loading,
    onClose: () => setStep(undefined),
    onDone: tell,
    onAgreed: (text: string) => {
      agreed();
      tell(text);
    },
    onChanged: reload,
  };

  const peopleSection = now !== undefined && (
    <div className="wv-share-people-wrap">
      {now.verified_email_expired === true ? null : !now.can_add ? (
        <p className="wv-hint-text">{t.cannotAdd}</p>
      ) : (
        now.blocked === undefined && (
          <form
            noValidate
            className="wv-share-add-form"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <div className="wv-share-add">
              <input
                className="wv-input"
                type="email"
                autoComplete="off"
                aria-label={t.email}
                placeholder={t.email}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button
                type="submit"
                className={`wv-btn${hasEmail ? " wv-btn-primary" : ""}`}
                disabled={busy || !hasEmail}
              >
                {sending === "add" ? t.adding : t.add}
              </button>
            </div>
            {hasEmail && <p className="wv-share-add-note">{t.sharedNote}</p>}
            {isPublic && (
              <p className="wv-hint-text wv-share-shown-inline">{t.shownAs(now.shown_as)}</p>
            )}
          </form>
        )
      )}

      {now.shares.length > 0 && (
        <ul className="wv-share-people" aria-label={t.people}>
          {now.shares.map((x) => (
            <Person
              key={x.share}
              share={x}
              locale={locale}
              disabled={busy}
              onResume={() => setStep({ kind: "resume", target: x.share })}
              onRemove={() => setStep({ kind: "remove", share: x })}
            />
          ))}
        </ul>
      )}
    </div>
  );

  const addedSubtext =
    now !== undefined && now.shares.length > 0
      ? t.accessAddedCount(now.shares.length)
      : t.accessAddedEmpty;

  return (
    <>
      <Overlay label={heading} centered onEscape={onClose} onBackdrop={onClose}>
        <div className="wv-modal wv-share" data-unsaved={sending !== undefined ? "" : undefined}>
          <div className="wv-drawer-head">
            <h2>{heading}</h2>
            <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
              {s.close}
            </button>
          </div>
          {shares.failed !== undefined ? (
            <div className="wv-drawer-body">
              <div className="wv-banner wv-banner-bad" role="alert">
                <span>{t.sharesUnread}</span>
                <button type="button" className="wv-btn wv-btn-sm" onClick={reload}>
                  {s.retry}
                </button>
              </div>
            </div>
          ) : now === undefined ? (
            <div className="wv-drawer-body">
              <div className="ss-empty-compact">{s.loading}</div>
            </div>
          ) : (
            <>
              <div className="wv-drawer-body">
                {now.blocked !== undefined && (
                  <p className="wv-banner wv-banner-warn">{t.whyNot(now.blocked)}</p>
                )}

                {(now.verified_email_expired === true || addressExpired) && (
                  <AddressExpired open="share" typed={email.trim() !== ""} locale={locale} />
                )}

                <div ref={toldRef} role="status" tabIndex={-1} className="wv-share-told">
                  {told !== undefined && (
                    <div className={`wv-banner wv-banner-${told.bad ? "bad" : "good"}`}>
                      <span>{told.text}</span>
                      {told.copy && link.link !== undefined && (
                        <CopyText text={link.link} small t={t}>
                          {t.copyLink}
                        </CopyText>
                      )}
                    </div>
                  )}
                </div>

                {changed && now.gives !== undefined && (
                  <div className="wv-banner wv-banner-warn wv-share-changed" role="alert">
                    <span>{t.changedSince(t.preview)}</span>
                    <Gives
                      gives={now.gives}
                      blocks={p.blocks}
                      specParams={p.specParams}
                      evaluation={p.evaluation}
                      locale={locale}
                      t={t}
                      open
                    />
                  </div>
                )}

                {/* 1. Access scope first — the primary decision */}
                <fieldset className="wv-fieldset wv-share-access" disabled={busy}>
                  <legend>
                    <h3>{t.access}</h3>
                  </legend>
                  <div className="wv-share-choices">
                    <label className={`wv-share-choice${!isPublic ? " is-selected" : ""}`}>
                      <input
                        type="radio"
                        name={`${id}access`}
                        checked={!isPublic}
                        onChange={unpublish}
                      />
                      <span>
                        <strong>{t.accessAdded}</strong>
                        <small>{addedSubtext}</small>
                      </span>
                    </label>
                    <label className={`wv-share-choice${isPublic ? " is-selected" : ""}`}>
                      <input
                        type="radio"
                        name={`${id}access`}
                        checked={isPublic}
                        disabled={!isPublic && now.acceptance === undefined}
                        onChange={() => setStep({ kind: "publish" })}
                      />
                      <span>
                        <strong>{t.accessAnyone}</strong>
                        <small>{t.accessAnyoneWhat}</small>
                      </span>
                    </label>
                  </div>
                  {now.public !== undefined && now.public.state !== "active" && (
                    <div className="wv-share-public-note">
                      <span>{t.publicStates[now.public.state]}</span>
                      {now.public.state === "paused" && (
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm"
                          onClick={() => setStep({ kind: "resume", target: "public" })}
                        >
                          {t.reviewAndResume}
                        </button>
                      )}
                      {now.public.state === "restored" && (
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm"
                          onClick={() => setStep({ kind: "take_off_public" })}
                        >
                          {t.takeOff}
                        </button>
                      )}
                    </div>
                  )}
                </fieldset>

                {/* 2. Specific people: open when private; tucked behind a clean fold when public */}
                {!isPublic ? (
                  <section className="wv-share-section">
                    <div className="wv-share-section-head">
                      <h3 id={`${id}people`}>{t.people}</h3>
                      {pausedPeopleCount > 1 && (
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm wv-btn-ghost"
                          disabled={busy}
                          onClick={() => setStep({ kind: "resume", target: "people" })}
                        >
                          {t.resumeAll(pausedPeopleCount)}
                        </button>
                      )}
                    </div>
                    {peopleSection}
                  </section>
                ) : (
                  (now.shares.length > 0 || (now.can_add && now.blocked === undefined)) && (
                    <details className="wv-share-people-fold">
                      <summary>
                        <span>
                          {now.shares.length > 0
                            ? t.peopleFold(now.shares.length)
                            : t.addSpecificFold}
                        </span>
                        {pausedPeopleCount > 0 && (
                          <span className="wv-share-fold-badge">
                            <span className="wv-share-dot is-warn" aria-hidden="true" />
                            <span>{t.foldNeedsReview(pausedPeopleCount)}</span>
                          </span>
                        )}
                      </summary>
                      {pausedPeopleCount > 1 && (
                        <div className="wv-share-fold-actions">
                          <button
                            type="button"
                            className="wv-btn wv-btn-sm wv-btn-ghost"
                            disabled={busy}
                            onClick={() => setStep({ kind: "resume", target: "people" })}
                          >
                            {t.resumeAll(pausedPeopleCount)}
                          </button>
                        </div>
                      )}
                      {peopleSection}
                    </details>
                  )
                )}

                {/* 3. Compact utility row: sharer identity (private only) + preview */}
                {now.blocked === undefined && (
                  <div className="wv-share-see">
                    {!isPublic && now.can_add ? <span>{t.shownAs(now.shown_as)}</span> : <span />}
                    <button
                      type="button"
                      className="wv-btn wv-btn-sm"
                      onClick={() => setStep({ kind: "preview" })}
                    >
                      {t.preview}
                    </button>
                  </div>
                )}
              </div>

              <div className="wv-drawer-foot wv-share-foot">
                {link.lost ? (
                  <p className="wv-hint-text wv-share-link">{t.linkLost}</p>
                ) : link.failed ? (
                  <p className="wv-hint-text wv-share-link" role="alert">
                    {t.linkUnread}
                  </p>
                ) : (
                  <CopyText text={link.link} primary icon={<LinkIcon />} t={t}>
                    {t.copyLink}
                  </CopyText>
                )}
                <details className="wv-share-more" open={link.lost || undefined}>
                  <summary>{t.more}</summary>
                  <button
                    type="button"
                    className="wv-btn wv-btn-sm"
                    disabled={busy}
                    onClick={() => setStep({ kind: "reset" })}
                  >
                    {t.reset}
                  </button>
                </details>
              </div>
            </>
          )}
        </div>
      </Overlay>
      {/* Beside the dialog, not inside it: what is below an open one is inert. */}
      {step?.kind === "publish" && <PublishDialog {...steps} />}
      {step?.kind === "resume" && (
        <ResumeDialog {...steps} {...(step.target !== undefined ? { target: step.target } : {})} />
      )}
      {step?.kind === "reset" && <ResetDialog {...steps} onReset={link.take} />}
      {step?.kind === "remove" && <RemoveDialog {...steps} share={step.share} />}
      {step?.kind === "take_off_public" && (
        <Ask
          {...steps}
          title={t.takeOff}
          confirm={t.takeOff}
          noAnswer={t.unpublishNoAnswer}
          run={async () => {
            await client.unpublish(artifactId);
            tell(t.takenOff);
          }}
        >
          <p className="wv-hint-text">{t.takeOffWhat}</p>
        </Ask>
      )}
      {step?.kind === "preview" && <PreviewDialog {...steps} />}
    </>
  );
}

/** The link as `artifact.shares` gives it, and made when there is none yet. */
function useLink(
  client: WebClient,
  artifactId: string,
  { value: now, loading }: Shares,
  onUnauthorized: Props["onUnauthorized"],
) {
  const [got, setGot] = useState<{ link?: string; link_lost?: true; failed?: true }>({});
  useEffect(() => {
    // Not from an earlier read: a link may have been made since.
    if (now === undefined || loading) return;
    if (now.link !== undefined) return setGot({ link: now.link });
    if (now.link_lost) return setGot({ link_lost: true });
    let gone = false;
    client.artifactLink(artifactId).then(
      (made) => {
        if (!gone) setGot(made);
      },
      (e: unknown) => {
        if (gone) return;
        if (e instanceof WebError && e.status === 401) onUnauthorized(e.login, e.reason);
        else setGot({ failed: true });
      },
    );
    return () => {
      gone = true;
    };
  }, [client, artifactId, now, loading, onUnauthorized]);
  return {
    link: got.link,
    lost: got.link_lost === true,
    failed: got.failed === true,
    take: (link: string) => setGot({ link }),
  };
}

function Person({
  share: x,
  locale,
  disabled,
  onResume,
  onRemove,
}: {
  readonly share: ArtifactShare;
  readonly locale: ViewerLocale;
  readonly disabled: boolean;
  readonly onResume: () => void;
  readonly onRemove: () => void;
}) {
  const t = getStrings(locale).shared;
  const name = nameOf(x, t);
  const off = unusable(x);
  const tone = stateTone(x.state);
  return (
    <li className={`wv-share-person${off || x.state === "expired" ? " is-dim" : ""}`}>
      <span className="wv-share-who">
        <span className="wv-share-identity">
          <b>{name}</b>
          {x.email !== undefined && x.account !== undefined && (
            <span className="wv-share-account">{x.account}</span>
          )}
        </span>
        <small className={`wv-share-state is-${tone}`}>
          <span className={`wv-share-dot is-${tone}`} aria-hidden="true" />
          <span>
            {t.shareStates[x.state]}
            {x.added_at !== undefined && (
              <span className="wv-share-added-at" title={formatInstantFull(x.added_at, locale)}>
                {" · "}
                {t.addedAt(formatInstantShort(x.added_at, locale))}
              </span>
            )}
          </span>
        </small>
      </span>
      <span className="wv-share-person-actions">
        {x.state === "paused" && (
          <button
            type="button"
            className="wv-btn wv-btn-sm"
            aria-label={t.resumeWhoAction(name)}
            disabled={disabled}
            onClick={onResume}
          >
            {t.reviewAndResume}
          </button>
        )}
        <button
          type="button"
          className="wv-btn wv-btn-sm"
          aria-label={off ? `${t.takeOff}: ${name}` : t.removeWho(name)}
          disabled={disabled}
          onClick={onRemove}
        >
          {off ? t.takeOff : t.remove}
        </button>
      </span>
    </li>
  );
}

// --- What is asked about first --------------------------------------------------------------------

interface StepProps extends Omit<Props, "shares" | "rev" | "seen" | "onSeen"> {
  readonly now: ArtifactSharesResult | undefined;
  /** What it gives is not what was seen last. */
  readonly changed: boolean;
  /** Whether a link or prior sharing existed before publishing (so people may already hold the link). */
  readonly hadLinkBefore: boolean;
  /** It is being read again: nothing is sent until that is shown. */
  readonly reading: boolean;
  /** Done: closes it, and says so in the dialog below. */
  readonly onDone: (text: string) => void;
  /** The same, of what gives access to what was shown. */
  readonly onAgreed: (text: string) => void;
  /** Refused, or not known: how it stands is read again. */
  readonly onChanged: () => void;
}

function Ask({
  run,
  reading,
  onChanged,
  refusal,
  ...p
}: Pick<StepProps, "reading" | "onChanged" | "locale" | "onClose" | "onUnauthorized"> & {
  readonly title: string;
  readonly confirm: string;
  readonly danger?: boolean;
  readonly ready?: boolean;
  readonly noAnswer: string;
  readonly refusal?: (e: WebError) => string | undefined;
  readonly run: () => Promise<void>;
  readonly children: ReactNode;
}) {
  const t = getStrings(p.locale).shared;
  return (
    <ActionDialog
      title={p.title}
      confirm={p.confirm}
      className="wv-share-ask"
      danger={p.danger ?? false}
      ready={(p.ready ?? true) && !reading}
      noAnswer={p.noAnswer}
      locale={p.locale}
      onClose={p.onClose}
      onUnauthorized={p.onUnauthorized}
      refusal={(e) => refusal?.(e) ?? refusalOf(e, t)}
      run={async () => {
        try {
          await run();
        } catch (e) {
          onChanged();
          throw e;
        }
      }}
    >
      {p.children}
    </ActionDialog>
  );
}

const Notes = ({
  of,
  className = "wv-share-notes",
}: {
  readonly of: readonly string[];
  readonly className?: string;
}) => (
  <ul className={className}>
    {of.map((x) => (
      <li key={x}>{x}</li>
    ))}
  </ul>
);

function PublishDialog({
  client,
  artifactId,
  blocks,
  specParams,
  evaluation,
  now,
  changed,
  hadLinkBefore,
  onAgreed,
  ...p
}: StepProps) {
  const t = getStrings(p.locale).shared;
  const acceptance = now?.acceptance;
  const keyPoints = [...t.publishKey, ...(hadLinkBefore ? [t.publishSameLink] : [])];
  return (
    <Ask
      {...p}
      title={t.publishTitle}
      confirm={t.publish}
      ready={acceptance !== undefined}
      noAnswer={t.publishNoAnswer}
      run={async () => {
        if (acceptance === undefined) return;
        await client.publish(artifactId, acceptance);
        onAgreed(t.published);
      }}
    >
      <div className="wv-share-key-points">
        <Notes of={keyPoints} className="wv-share-key-list" />
      </div>
      <p className="wv-share-publish-summary">{t.publishSummary}</p>
      {changed && <p className="wv-banner wv-banner-warn">{t.changedSince(t.preview)}</p>}
      {now?.gives !== undefined ? (
        // Whoever opens the link switches no parameter.
        <Gives
          gives={{ ...now.gives, params: undefined }}
          blocks={blocks}
          specParams={specParams}
          evaluation={evaluation}
          locale={p.locale}
          t={t}
          open={changed}
        />
      ) : (
        <p className="wv-hint-text">{t.whyNot(now?.blocked)}</p>
      )}
      <details className="wv-share-fold wv-share-cache-fold">
        <summary>{t.publishCacheTitle}</summary>
        <p className="wv-hint-text">{t.publishCacheNote}</p>
      </details>
    </Ask>
  );
}

/** Paused shares matching `target` (one share, all people, public link, or everything paused). */
function pausedOf(now: ArtifactSharesResult, t: SharedStrings, target?: ResumeTarget) {
  const people = now.shares.map((x) => ({ ...x, who: nameOf(x, t), of: "share" as const }));
  const pub =
    now.public !== undefined ? [{ ...now.public, who: t.accessAnyone, of: "public" as const }] : [];
  const list =
    target === "public"
      ? pub
      : target === "people"
        ? people
        : target !== undefined
          ? people.filter((x) => x.share === target)
          : [...people, ...pub];
  return list.filter((x) => x.state === "paused");
}

function ResumeDialog({
  client,
  artifactId,
  blocks,
  now,
  target,
  onAgreed,
  ...p
}: StepProps & { readonly target?: ResumeTarget }) {
  const t = getStrings(p.locale).shared;
  const paused = now === undefined ? [] : pausedOf(now, t, target);
  const alike = new Map<string, typeof paused>();
  for (const x of paused) {
    const key = JSON.stringify(x.changes ?? null);
    alike.set(key, [...(alike.get(key) ?? []), x]);
  }
  const cannot = paused.find((x) => x.acceptance === undefined);
  /** They are resumed one by one: whom a refusal comes too late for. */
  const done = useRef<string[]>([]);
  return (
    <Ask
      {...p}
      title={t.resumeTitle}
      confirm={t.resume}
      ready={paused.length > 0 && cannot === undefined}
      noAnswer={t.resumeNoAnswer}
      refusal={(e) => {
        if (done.current.length === 0) return undefined;
        const some = t.resumedSome(done.current.join(", "));
        const why = e.code === "confirmation_mismatch" ? undefined : refusalOf(e, t);
        return why === undefined ? some : `${some} ${why}`;
      }}
      run={async () => {
        done.current = [];
        for (const x of paused) {
          if (x.acceptance === undefined) return;
          if (x.of === "public") await client.publish(artifactId, x.acceptance);
          else await client.share(artifactId, { share: x.share }, x.acceptance);
          done.current.push(x.who);
        }
        onAgreed(t.resumed);
      }}
    >
      {[...alike].map(([key, list]) => (
        <section key={key} className="wv-share-resume-group">
          <p className="wv-share-resume-who">{t.resumeWho(list.map((x) => x.who).join(", "))}</p>
          {list[0]?.changes !== undefined && (
            <WhatChanged changes={list[0].changes} blocks={blocks} t={t} />
          )}
        </section>
      ))}
      <p className="wv-share-publish-summary">{t.sharedNote}</p>
      {cannot !== undefined && <p className="wv-hint-text">{t.whyNotResume(cannot.blocked)}</p>}
    </Ask>
  );
}

function ResetDialog({
  client,
  artifactId,
  onDone,
  onReset,
  ...p
}: StepProps & { readonly onReset: (link: string) => void }) {
  const t = getStrings(p.locale).shared;
  return (
    <Ask
      {...p}
      title={t.resetTitle}
      confirm={t.reset}
      noAnswer={t.resetNoAnswer}
      run={async () => {
        const made = await client.resetLink(artifactId);
        // At once, not when it is read again: the old one is not to be copied meanwhile.
        if ("link" in made) onReset(made.link);
        onDone(t.resetDone);
      }}
    >
      <Notes of={t.resetWhat} />
    </Ask>
  );
}

/** Removes a person, or takes off the list a share that nobody can use. */
function RemoveDialog({
  client,
  artifactId,
  now,
  share: x,
  onDone,
  ...p
}: StepProps & { readonly share: ArtifactShare }) {
  const t = getStrings(p.locale).shared;
  const name = nameOf(x, t);
  const off = unusable(x);
  return (
    <Ask
      {...p}
      danger={!off}
      title={off ? t.takeOff : t.removeWho(name)}
      confirm={off ? t.takeOff : t.remove}
      noAnswer={t.removeNoAnswer}
      run={async () => {
        let open = false;
        try {
          open = (await client.unshare(artifactId, x.share)).still_public === true;
        } catch (e) {
          // Removed somewhere else meanwhile: it is as was asked.
          if (!(e instanceof WebError && e.code === "not_found" && e.reason === "share")) throw e;
        }
        // Added again somewhere else, they have another share, and can still see it.
        const left = await client.listShares(artifactId).catch(() => undefined);
        const again =
          x.email !== undefined && left?.shares.some((y) => y.email === x.email && !unusable(y));
        if (again) return onDone(t.addedAgain(name));
        if (left === undefined && !off) return onDone(t.removedUnread(name));
        onDone(
          off ? t.takenOff : [t.removed(name), ...(open ? [t.removeStillPublic] : [])].join(" "),
        );
      }}
    >
      <p className="wv-hint-text">{off ? t.takeOffWhat : t.removeWhat(name)}</p>
      {!off && now?.public?.state === "active" && (
        <p className="wv-banner wv-banner-warn">{t.removeStillPublic}</p>
      )}
    </Ask>
  );
}

/** As the others see it, by the same evaluation (`artifact.share_preview`). */
function PreviewDialog({ client, artifactId, theme, locale, onClose, onUnauthorized }: StepProps) {
  const s = getStrings(locale);
  const t = s.shared;
  const { value, failed } = useFresh<ArtifactSharePreviewResult>(
    (signal) => client.previewShare(artifactId, signal),
    onUnauthorized,
  );
  const view = value?.view;
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  const title = text(view?.["title"]);
  const description = text(view?.["description"]);
  return (
    <Overlay label={t.preview} centered onEscape={onClose} onBackdrop={onClose}>
      <div className="wv-modal wv-share wv-share-preview">
        <div className="wv-drawer-head">
          <h2>{t.previewIs}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>
        <div className="wv-drawer-body wv-share-preview-body">
          <Fresh failed={failed} loading={value === undefined} locale={locale}>
            {value !== undefined && view !== undefined && (
              <>
                <div className="wv-share-preview-bar">
                  <span className="wv-sandbox-badge">{t.previewBadge}</span>
                  <span>{value.from !== undefined ? t.from(value.from) : t.fromNone}</span>
                </div>
                <div className="wv-share-preview-canvas">
                  <header className="wv-detail-head">
                    <div className="wv-detail-title-col">
                      <div className="wv-detail-title-row">
                        <h3 className="wv-detail-title">{title}</h3>
                      </div>
                      {description !== "" && <p className="wv-detail-desc">{description}</p>}
                    </div>
                  </header>
                  <ArtifactBlocks
                    rawBlocks={Array.isArray(view["blocks"]) ? view["blocks"] : []}
                    evaluation={value}
                    mode={theme}
                    locale={locale}
                    specVersion={view["spec_version"]}
                  />
                </div>
              </>
            )}
          </Fresh>
        </div>
      </div>
    </Overlay>
  );
}
