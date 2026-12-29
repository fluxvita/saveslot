// The drawer of an Artifact's sharing (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own
// Artifact»): what sharing gives now or why it cannot be shared, its invitations and its shares.

import type { ArtifactInvitation, ArtifactShare } from "@fluxvita/saveslot-contract";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Asked } from "../asked.ts";
import type { WebClient } from "../client.ts";
import { isExecuting } from "../hooks/useAsked.ts";
import type { Shares } from "../hooks/useShares.ts";
import { formatInstantFull, formatInstantShort, getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { Overlay } from "./Overlay.tsx";
import { Gives, ShareDialog, type ShareStep, WithdrawDialog } from "./ShareDialogs.tsx";

type Open =
  | ShareStep
  | { readonly kind: "withdraw"; readonly id: string; readonly share?: ArtifactShare };

export function ShareDrawer({
  client,
  artifactId,
  title,
  blocks,
  shares,
  asks,
  place,
  locale,
  onReload,
  onClose,
  onAsked,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly title: string;
  /** The Artifact's, to name its queries by. */
  readonly blocks: readonly unknown[];
  readonly shares: Shares;
  /** What was asked for from this page. */
  readonly asks: readonly Asked[];
  readonly place: string;
  readonly locale: ViewerLocale;
  readonly onReload: () => void;
  readonly onClose: () => void;
  /** Something was recorded, and waits: the page behind says so. */
  readonly onAsked: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const t = s.shared;
  const [open, setOpen] = useState<Open>();
  const [told, setTold] = useState("");
  const toldRef = useRef<HTMLParagraphElement>(null);
  const now = shares.failed === undefined ? shares.value : undefined;
  const start = (x: Open) => {
    setTold("");
    setOpen(x);
  };
  const confirming = (target: string) => isExecuting(asks, "artifact.share_confirm", target);

  // A dialog is beside the drawer, not inside it: what is below an open one is inert.
  return (
    <>
      <Overlay label={t.sharing} onEscape={onClose}>
        <div className="wv-drawer">
          <div className="wv-drawer-head">
            <h2>{t.sharing}</h2>
            <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
              {s.close}
            </button>
          </div>
          <div className="wv-drawer-body">
            <p ref={toldRef} tabIndex={-1} role="status" className="wv-told">
              {told}
            </p>
            {shares.failed !== undefined && (
              <div className="wv-banner wv-banner-bad" role="alert">
                <span>
                  {t.sharesUnread} {formatError(shares.failed)}
                </span>
                <button
                  type="button"
                  className="wv-btn wv-btn-sm"
                  disabled={shares.loading}
                  onClick={onReload}
                >
                  {s.retry}
                </button>
              </div>
            )}
            {shares.failed === undefined && now === undefined && (
              <div className="ss-empty-compact">{s.loading}</div>
            )}
            {now !== undefined && (
              <>
                {now.gives === undefined ? (
                  <p className="wv-hint-text">{t.whyNot(now.blocked)}</p>
                ) : (
                  <>
                    <Gives gives={now.gives} blocks={blocks} t={t} />
                    <div>
                      <button
                        type="button"
                        className="wv-btn wv-btn-primary"
                        disabled={isExecuting(asks, "artifact.share_invite", artifactId)}
                        onClick={() => start({ kind: "invite" })}
                      >
                        {t.invite}
                      </button>
                    </div>
                  </>
                )}
                <section>
                  <h3 className="wv-share-heading">{t.invitations}</h3>
                  {now.invitations.length === 0 && (
                    <p className="wv-hint-text">{t.noInvitations}</p>
                  )}
                  {now.invitations.map((x) => (
                    <Entry
                      key={x.id}
                      name={x.account ?? t.nobodyYet}
                      code={x.code}
                      state={invitationState(x, locale)}
                      at={x.created_at}
                      atWords={t.madeAt}
                      locale={locale}
                    >
                      {x.acceptance !== undefined && (
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm wv-btn-primary"
                          disabled={confirming(x.id)}
                          onClick={() => start({ kind: "confirm", id: x.id })}
                        >
                          {t.confirm}
                        </button>
                      )}
                      <button
                        type="button"
                        className="wv-btn wv-btn-sm"
                        onClick={() => start({ kind: "withdraw", id: x.id })}
                      >
                        {t.withdraw}
                      </button>
                    </Entry>
                  ))}
                </section>
                <section>
                  <h3 className="wv-share-heading">{t.shares}</h3>
                  {now.shares.length === 0 && <p className="wv-hint-text">{t.noShares}</p>}
                  {now.shares.map((x) => (
                    <Entry
                      key={x.share}
                      name={x.account ?? t.accountUnknown}
                      state={
                        x.blocked === undefined
                          ? t.shareStates[x.state]
                          : `${t.shareStates[x.state]} ${t.whyNotResume(x.blocked)}`
                      }
                      at={x.confirmed_at}
                      atWords={t.confirmedAt}
                      locale={locale}
                    >
                      {x.acceptance !== undefined && (
                        <button
                          type="button"
                          className="wv-btn wv-btn-sm wv-btn-primary"
                          disabled={confirming(x.share)}
                          onClick={() => start({ kind: "resume", id: x.share })}
                        >
                          {t.resume}
                        </button>
                      )}
                      <button
                        type="button"
                        className="wv-btn wv-btn-sm"
                        onClick={() => start({ kind: "withdraw", id: x.share, share: x })}
                      >
                        {unusable(x) ? t.takeOff : t.withdraw}
                      </button>
                    </Entry>
                  ))}
                </section>
              </>
            )}
          </div>
        </div>
      </Overlay>
      {open !== undefined && open.kind !== "withdraw" && (
        <ShareDialog
          client={client}
          artifactId={artifactId}
          title={title}
          blocks={blocks}
          step={open}
          place={place}
          locale={locale}
          onClose={() => setOpen(undefined)}
          onDone={onAsked}
          onUnauthorized={onUnauthorized}
        />
      )}
      {open?.kind === "withdraw" && (
        <WithdrawDialog
          title={open.share !== undefined && unusable(open.share) ? t.takeOff : t.withdraw}
          confirm={open.share !== undefined && unusable(open.share) ? t.takeOff : t.withdraw}
          locale={locale}
          onClose={() => setOpen(undefined)}
          onUnauthorized={onUnauthorized}
          run={async () => {
            await client.unshare(artifactId, open.id);
            // The entry it was started from goes: the focus moves to what says so.
            flushSync(() => {
              setOpen(undefined);
              setTold(open.share !== undefined && unusable(open.share) ? t.takenOff : t.withdrawn);
            });
            toldRef.current?.focus();
            onReload();
          }}
        >
          {open.share === undefined
            ? t.withdrawInvitation
            : unusable(open.share)
              ? t.takeOffWhat
              : t.withdrawShare(open.share.account ?? "")}
        </WithdrawDialog>
      )}
    </>
  );
}

/** Nobody can use it any more: there is nothing to withdraw. */
const unusable = (x: ArtifactShare) => x.state === "restored" || x.state === "account_unknown";

function invitationState(x: ArtifactInvitation, locale: ViewerLocale): string {
  const t = getStrings(locale).shared;
  if (x.status === "waiting") return t.invitationWaiting(formatInstantShort(x.expires_at, locale));
  if (x.status === "accepted")
    return x.acceptance === undefined ? t.acceptedBlocked : t.invitationAccepted;
  if (x.status === "stalled")
    return x.acceptance === undefined ? t.acceptedBlocked : t.invitationStalled;
  return t.invitationExpired;
}

function Entry({
  name,
  code,
  state,
  at,
  atWords,
  locale,
  children,
}: {
  readonly name: string;
  /** The code to tell the person by, of an invitation someone accepted. */
  readonly code?: string | undefined;
  readonly state: string;
  readonly at: string | undefined;
  readonly atWords: (at: string) => string;
  readonly locale: ViewerLocale;
  readonly children: ReactNode;
}) {
  return (
    <article className="wv-share-entry">
      <h4>
        {name}
        {code !== undefined && (
          <span className="wv-share-code num">{getStrings(locale).shared.codeIs(code)}</span>
        )}
      </h4>
      <p>{state}</p>
      {at !== undefined && (
        <p className="wv-hint-text num" title={formatInstantFull(at, locale)}>
          {atWords(formatInstantShort(at, locale))}
        </p>
      )}
      <div className="wv-center-actions">{children}</div>
    </article>
  );
}
