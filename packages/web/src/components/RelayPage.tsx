// The relay page (`/shared/open`, docs/spec/12-artifacts/07-public-links.md «8. The sandboxed page,
// the relay page and the endpoints»; 06-sharing.md «Opening»): asks, with the visitor's session,
// whether what was opened is shared with this account, and goes to the sandboxed page with a
// credential for it. It shows nothing of what is shared, its title neither, and goes only to
// addresses it makes itself.

import { useCallback, useEffect, useState } from "react";
import type { WebClient } from "../client.ts";
import type { ViewerLocale } from "../i18n.ts";
import { artifactPath } from "../routes.ts";
import { type Opened, readFragment, sandboxAddress } from "../sandbox/address.ts";
import { sandboxStrings } from "../sandbox/i18n.ts";
import { useViewerTitle } from "../viewer-title.ts";
import { WebError } from "../web-error.ts";
import { AddressExpired } from "./SignInAgain.tsx";

/** The link from the start: it may have been made public since. Only when the person asks. */
export const openAgain = (opened: Opened) => window.location.assign(sandboxAddress({ opened }));

export function RelayPage({
  client,
  share,
  account,
  locale,
  onOtherAccount,
  onUnauthorized,
}: {
  readonly client: Pick<WebClient, "openShared">;
  /** Of the earlier address `/shared/{share_id}`; else what the fragment names. */
  readonly share?: string;
  readonly account: string;
  readonly locale: ViewerLocale;
  readonly onOtherAccount: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = sandboxStrings(locale);
  const [failed, setFailed] = useState<unknown>(undefined);
  const { opened: named, chosen } = readFragment(window.location.hash);
  const opened: Opened | undefined = share !== undefined ? { share } : named;
  const key = JSON.stringify([opened, chosen]);

  const open = useCallback(
    async (live: () => boolean) => {
      const [what, choice] = JSON.parse(key) as [Opened | null, typeof chosen | null];
      if (what === null) return;
      setFailed(undefined);
      try {
        const r = await client.openShared(what);
        if (!live()) return;
        window.location.replace(
          "own" in r
            ? artifactPath(r.own)
            : sandboxAddress({
                view: r.view,
                ...(choice ? { chosen: choice } : {}),
              }),
        );
      } catch (e) {
        if (!live()) return;
        if (e instanceof WebError && e.status === 401) onUnauthorized(e.login, e.reason);
        else setFailed(e);
      }
    },
    [client, key, onUnauthorized],
  );
  useEffect(() => {
    let live = true;
    void open(() => live);
    return () => {
      live = false;
    };
  }, [open]);

  const refused = failed instanceof WebError && failed.code === "not_found" ? failed : undefined;
  const title =
    opened === undefined
      ? s.noLink
      : refused !== undefined
        ? s.notYours
        : failed !== undefined
          ? s.unreadTitle
          : s.opening;
  useViewerTitle(locale, title);
  if (opened !== undefined && failed === undefined)
    return (
      <section className="wv-center-stage wv-relay-stage" role="status">
        <h1>{s.opening}</h1>
      </section>
    );
  const verify = refused?.body?.error["verify_email_url"];
  const verifyUrl =
    typeof verify === "string" && verify.startsWith("https://") ? verify : undefined;
  return (
    <section className="wv-center-stage wv-relay-stage" role="status">
      <h1>{title}</h1>
      {opened === undefined ? (
        <p>{s.noLinkWhat}</p>
      ) : refused === undefined ? (
        <p>{s.unread}</p>
      ) : (
        <>
          <div className="wv-relay-account">
            <span className="wv-relay-account-label">{s.signedInLabel}</span>
            <strong className="wv-relay-account-name">{account}</strong>
          </div>
          {refused.body?.error["verified_email_expired"] === true && (
            <AddressExpired locale={locale} />
          )}
          {refused.body?.error["no_verified_email"] === true && (
            <div className="wv-relay-verify">
              <p>{s.noEmail}</p>
              {verifyUrl !== undefined && (
                <a
                  className="wv-btn wv-btn-sm wv-relay-verify-link"
                  href={verifyUrl}
                  title={verifyUrl}
                  rel="noreferrer"
                >
                  {s.verifyEmail} ↗
                </a>
              )}
            </div>
          )}
        </>
      )}
      <div className="wv-center-actions">
        {refused !== undefined ? (
          <>
            <button type="button" className="wv-btn wv-btn-primary" onClick={onOtherAccount}>
              {s.otherAccount}
            </button>
            {opened !== undefined && "token" in opened && (
              <button type="button" className="wv-btn" onClick={() => openAgain(opened)}>
                {s.tryLinkAgain}
              </button>
            )}
          </>
        ) : (
          opened !== undefined && (
            <button
              type="button"
              className="wv-btn wv-btn-primary"
              onClick={() => void open(() => true)}
            >
              {s.again}
            </button>
          )
        )}
      </div>
    </section>
  );
}
