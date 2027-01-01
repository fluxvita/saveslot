// The one dialog of sharing an Artifact (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own
// Artifact»): who is added, who can see it, who can open its link, and the link. Everything in it
// takes effect at once; what cannot be taken back, or lets more people in, is asked about first.

import type {
  ArtifactShare,
  ArtifactSharePreviewResult,
  ArtifactSharesResult,
} from "@fluxvita/saveslot-contract";
import { ArtifactBlocks, type ShownEvaluation, type ThemeMode } from "@fluxvita/saveslot-ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { answered } from "../asked.ts";
import { type WebClient, WebError } from "../client.ts";
import { useFresh } from "../hooks/useAsked.ts";
import { type Seen, type Shares, seenBy, unusable } from "../hooks/useShares.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import type { SharedStrings } from "../i18n-shared.ts";
import { formatError } from "../pending-helpers.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import { Fresh } from "./AskDialogs.tsx";
import { CopyText } from "./CopyText.tsx";
import { Overlay } from "./Overlay.tsx";
import { PictureDialog } from "./PictureDialog.tsx";
import { Gives, WhatChanged } from "./ShareChanges.tsx";
import { AddressExpired } from "./SignInAgain.tsx";

type Step =
  | { readonly kind: "publish" | "resume" | "reset" | "preview" | "picture" | "take_off_public" }
  | { readonly kind: "remove"; readonly share: ArtifactShare };

interface Props {
  readonly client: WebClient;
  readonly artifactId: string;
  /** The Artifact's. */
  readonly title: string;
  /** The Artifact's, to name its queries by. */
  readonly blocks: readonly unknown[];
  readonly shares: Shares & { readonly reload: () => Promise<void> };
  /** The revision the page shows. */
  readonly rev: number;
  /** What was shown before it was read again. */
  readonly seen: Seen | undefined;
  /** What the page shows, for a picture of it. */
  readonly evaluation: ShownEvaluation | null;
  /** Something was chosen on the page, which its link does not say. */
  readonly chosen: boolean;
  readonly onSeen: (seen: Seen) => void;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}

const nameOf = (x: ArtifactShare, t: SharedStrings) => x.email ?? x.account ?? t.accountUnknown;

/** What a refusal means here; undefined: it is shown as it came. */
function refusalOf(e: WebError, t: SharedStrings): string | undefined {
  if (e.code === "confirmation_mismatch") return t.changedNow;
  if (e.code === "rate_limited") return t.tooMany(e.retryAfter);
  return e.reason === undefined ? undefined : t.refused[e.reason];
}

export function ShareDialog({
  shares,
  rev,
  seen: shown,
  onSeen,
  onClose,
  evaluation,
  chosen,
  ...p
}: Props) {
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
  const seen = now === undefined ? undefined : seenBy(now);
  const steps = {
    ...p,
    now,
    changed,
    reading: shares.loading,
    onClose: () => setStep(undefined),
    onDone: tell,
    onAgreed: (text: string) => {
      agreed();
      tell(text);
    },
    onChanged: reload,
  };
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
                  <p className="wv-banner wv-banner-neutral">{t.whyNot(now.blocked)}</p>
                )}
                {(now.verified_email_expired === true || addressExpired) && (
                  <AddressExpired open="share" typed={email.trim() !== ""} locale={locale} />
                )}
                {now.verified_email_expired === true ? null : !now.can_add ? (
                  <p className="wv-hint-text">{t.cannotAdd}</p>
                ) : (
                  now.blocked === undefined && (
                    <form
                      noValidate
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
                          className="wv-btn wv-btn-primary"
                          disabled={busy || email.trim() === ""}
                        >
                          {sending === "add" ? t.adding : t.add}
                        </button>
                      </div>
                    </form>
                  )
                )}
                {now.blocked === undefined && (
                  <p className="wv-share-see">
                    {now.can_add && <>{t.shownAs(now.shown_as)} </>}
                    <button
                      type="button"
                      className="wv-btn wv-btn-sm"
                      onClick={() => setStep({ kind: "preview" })}
                    >
                      {t.preview}
                    </button>
                  </p>
                )}
                {changed && now.gives !== undefined && (
                  <div className="wv-banner wv-banner-neutral wv-share-changed" role="alert">
                    <span>{t.changedSince(t.preview)}</span>
                    <Gives gives={now.gives} blocks={p.blocks} t={t} open />
                  </div>
                )}
                {now.can_add && now.blocked === undefined && <Notes of={t.sharedWhat} />}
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
                {seen?.paused && (
                  <div className="wv-banner wv-banner-neutral">
                    <span>{t.paused(!seen.anyone && seen.people === 0)}</span>
                    <button
                      type="button"
                      className="wv-btn wv-btn-sm"
                      onClick={() => setStep({ kind: "resume" })}
                    >
                      {t.seeChanges}
                    </button>
                  </div>
                )}

                <section>
                  <h3 id={`${id}people`}>{t.people}</h3>
                  <ul className="wv-share-people" aria-labelledby={`${id}people`}>
                    <li className="wv-share-person">
                      <span className="wv-share-who">
                        <b>{t.you}</b>
                      </span>
                    </li>
                    {now.shares.map((x) => (
                      <Person
                        key={x.share}
                        share={x}
                        locale={locale}
                        disabled={busy}
                        onRemove={() => setStep({ kind: "remove", share: x })}
                      />
                    ))}
                  </ul>
                </section>

                <fieldset className="wv-fieldset wv-share-access" disabled={busy}>
                  <legend>
                    <h3>{t.access}</h3>
                  </legend>
                  <label>
                    <input
                      type="radio"
                      name={`${id}access`}
                      checked={now.access === "added"}
                      onChange={unpublish}
                    />
                    <span>{t.accessAdded}</span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={`${id}access`}
                      checked={now.access === "anyone"}
                      disabled={now.access === "added" && now.acceptance === undefined}
                      onChange={() => setStep({ kind: "publish" })}
                    />
                    <span>
                      {t.accessAnyone}
                      <small>{t.accessAnyoneWhat}</small>
                    </span>
                  </label>
                  {now.public !== undefined && (
                    <p className="wv-hint-text">
                      {t.publicStates[now.public.state]}{" "}
                      {now.public.state === "restored" && (
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm"
                          onClick={() => setStep({ kind: "take_off_public" })}
                        >
                          {t.takeOff}
                        </button>
                      )}
                    </p>
                  )}
                </fieldset>
              </div>
              <div className="wv-drawer-foot">
                {link.lost ? (
                  <p className="wv-hint-text wv-share-link">{t.linkLost}</p>
                ) : link.failed ? (
                  <p className="wv-hint-text wv-share-link" role="alert">
                    {t.linkUnread}
                  </p>
                ) : (
                  <CopyText text={link.link} t={t}>
                    {t.copyLink}
                  </CopyText>
                )}
                <button
                  type="button"
                  className="wv-btn"
                  // Whether it is public, and its link, have to be known.
                  disabled={evaluation === null || shares.loading || link.waiting}
                  onClick={() => setStep({ kind: "picture" })}
                >
                  {s.picture.heading}
                </button>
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
      {step?.kind === "resume" && <ResumeDialog {...steps} />}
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
      {step?.kind === "picture" && evaluation !== null && (
        <PictureDialog
          title={p.title}
          blocks={p.blocks}
          evaluation={evaluation}
          // Only one that opens now: a paused one shows nothing to whoever scans its code.
          link={now?.public?.state === "active" ? (link.link ?? "unread") : undefined}
          chosen={chosen}
          theme={p.theme}
          locale={locale}
          onClose={() => setStep(undefined)}
        />
      )}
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
    waiting: got.link === undefined && got.link_lost !== true && got.failed !== true,
    take: (link: string) => setGot({ link }),
  };
}

function Person({
  share: x,
  locale,
  disabled,
  onRemove,
}: {
  readonly share: ArtifactShare;
  readonly locale: ViewerLocale;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}) {
  const t = getStrings(locale).shared;
  const name = nameOf(x, t);
  const off = unusable(x);
  return (
    <li className="wv-share-person">
      <span className="wv-share-who">
        <b>{name}</b>
        {x.email !== undefined && x.account !== undefined && ` ${x.account}`}
        <small>
          {t.shareStates[x.state]}
          {x.added_at !== undefined && (
            <span title={formatInstantFull(x.added_at, locale)}>
              {" · "}
              {t.addedAt(formatInstantShort(x.added_at, locale))}
            </span>
          )}
        </small>
      </span>
      <button
        type="button"
        className="wv-btn wv-btn-sm"
        aria-label={off ? `${t.takeOff}: ${name}` : t.removeWho(name)}
        disabled={disabled}
        onClick={onRemove}
      >
        {off ? t.takeOff : t.remove}
      </button>
    </li>
  );
}

// --- What is asked about first --------------------------------------------------------------------

interface StepProps
  extends Omit<Props, "shares" | "rev" | "seen" | "onSeen" | "evaluation" | "chosen"> {
  readonly now: ArtifactSharesResult | undefined;
  /** What it gives is not what was seen last. */
  readonly changed: boolean;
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

const Notes = ({ of }: { readonly of: readonly string[] }) => (
  <ul className="wv-share-notes">
    {of.map((x) => (
      <li key={x}>{x}</li>
    ))}
  </ul>
);

function PublishDialog({ client, artifactId, blocks, now, changed, onAgreed, ...p }: StepProps) {
  const t = getStrings(p.locale).shared;
  const acceptance = now?.acceptance;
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
      <Notes of={t.publishWhat} />
      {changed && <p className="wv-hint-text">{t.changedSince(t.preview)}</p>}
      {now?.gives !== undefined ? (
        // Whoever opens the link switches no parameter.
        <Gives gives={{ ...now.gives, params: undefined }} blocks={blocks} t={t} open={changed} />
      ) : (
        <p className="wv-hint-text">{t.whyNot(now?.blocked)}</p>
      )}
    </Ask>
  );
}

/** Everything paused, the public link among it, by what changed since each was agreed to. */
function pausedOf(now: ArtifactSharesResult, t: SharedStrings) {
  return [
    ...now.shares.map((x) => ({ ...x, who: nameOf(x, t), of: "share" as const })),
    ...(now.public !== undefined
      ? [{ ...now.public, who: t.accessAnyone, of: "public" as const }]
      : []),
  ].filter((x) => x.state === "paused");
}

function ResumeDialog({ client, artifactId, blocks, now, onAgreed, ...p }: StepProps) {
  const t = getStrings(p.locale).shared;
  const paused = now === undefined ? [] : pausedOf(now, t);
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
        <section key={key}>
          <p className="wv-hint-text">{t.resumeWho(list.map((x) => x.who).join(", "))}</p>
          {list[0]?.changes !== undefined && (
            <WhatChanged changes={list[0].changes} blocks={blocks} t={t} />
          )}
        </section>
      ))}
      <Notes of={t.sharedWhat} />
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
        <p className="wv-hint-text">{t.removeStillPublic}</p>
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
  return (
    <Overlay label={t.preview} centered onEscape={onClose} onBackdrop={onClose}>
      <div className="wv-modal wv-share wv-share-preview">
        <div className="wv-drawer-head">
          <h2>{t.previewIs}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>
        <div className="wv-drawer-body">
          <Fresh failed={failed} loading={value === undefined} locale={locale}>
            {value !== undefined && view !== undefined && (
              <>
                <h3>{text(view["title"])}</h3>
                {text(view["description"]) !== "" && <p>{text(view["description"])}</p>}
                <p className="wv-hint-text">
                  {value.from !== undefined ? t.from(value.from) : t.fromNone}
                </p>
                <ArtifactBlocks
                  rawBlocks={Array.isArray(view["blocks"]) ? view["blocks"] : []}
                  evaluation={value}
                  mode={theme}
                  locale={locale}
                  specVersion={view["spec_version"]}
                />
              </>
            )}
          </Fresh>
        </div>
      </div>
    </Overlay>
  );
}
