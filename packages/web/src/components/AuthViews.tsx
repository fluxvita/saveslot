// Authentication, expired-session, local-open failure, and error views
// (docs/spec/13-web-viewer/02-sessions.md §2.1, §5; 03-local-access.md §2).

import { useState } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { isDeepViewerPath } from "../routes.ts";
import { sandboxStrings } from "../sandbox/i18n.ts";
import { forgetSignedOut, hasSignedOut } from "../signed-out.ts";
import { beginSignIn } from "../signin.ts";

export function SignedOutView({
  login,
  currentPath,
  asked = false,
  locale,
  onRetry,
}: {
  readonly login: string | undefined;
  readonly currentPath: string;
  /** To see what someone shared, not because a session ended. */
  readonly asked?: boolean;
  readonly locale: ViewerLocale;
  readonly onRetry: () => void;
}) {
  const s = getStrings(locale);
  const opening = sandboxStrings(locale);
  const [byPerson] = useState(() => hasSignedOut());
  const [redirecting, setRedirecting] = useState(false);

  const handleServerSignIn = async () => {
    if (login === undefined || redirecting) return;
    setRedirecting(true);
    forgetSignedOut();
    try {
      const target = await beginSignIn(window.sessionStorage, login, currentPath);
      window.location.assign(target);
    } catch {
      setRedirecting(false);
    }
  };

  if (login !== undefined) {
    return (
      <section className="wv-center-stage">
        <h1>{asked ? opening.signIn : byPerson ? s.youSignedOut : s.signedOutTitle}</h1>
        {asked ? (
          <p>{opening.signInWhat}</p>
        ) : (
          <p>{byPerson ? s.youSignedOutNote : s.sessionExpiredNote}</p>
        )}
        <div className="wv-center-actions">
          <button
            type="button"
            className="wv-btn wv-btn-primary"
            disabled={redirecting}
            onClick={() => void handleServerSignIn()}
          >
            {redirecting ? s.signingInRedirect : s.signInBtn}
          </button>
          <button type="button" className="wv-btn" onClick={onRetry}>
            {s.retry}
          </button>
        </div>
      </section>
    );
  }

  const openCmd = isDeepViewerPath(currentPath)
    ? `${s.localOpenCmd} ${currentPath}`
    : s.localOpenCmd;

  return (
    <section className="wv-center-stage">
      <h1>{s.signedOutTitle}</h1>
      <p>{s.localSignedOutDesc}</p>
      <div className="wv-code-box">{openCmd}</div>
      <div className="wv-center-actions">
        <button type="button" className="wv-btn" onClick={onRetry}>
          {s.retry}
        </button>
      </div>
    </section>
  );
}

export function CodeFailedView({
  code,
  login,
  currentPath,
  locale,
  onRetry,
}: {
  readonly code: string;
  readonly login: string | undefined;
  readonly currentPath: string;
  readonly locale: ViewerLocale;
  readonly onRetry: () => void;
}) {
  const s = getStrings(locale);
  const [redirecting, setRedirecting] = useState(false);
  const isUsed = code === "code_used";
  const isServer = login !== undefined;
  const openCmd = isDeepViewerPath(currentPath)
    ? `${s.localOpenCmd} ${currentPath}`
    : s.localOpenCmd;

  const handleAction = async () => {
    if (login !== undefined) {
      if (redirecting) return;
      setRedirecting(true);
      forgetSignedOut();
      try {
        const target = await beginSignIn(window.sessionStorage, login, currentPath);
        window.location.assign(target);
      } catch {
        setRedirecting(false);
      }
      return;
    }
    onRetry();
  };

  return (
    <section className="wv-center-stage">
      <h1>{isUsed ? s.codeUsedTitle : s.codeInvalidTitle}</h1>
      <p>
        {isUsed
          ? isServer
            ? s.codeUsedServerDesc
            : s.codeUsedLocalDesc
          : s.codeInvalidDesc(undefined)}
      </p>
      {!isServer && <div className="wv-code-box">{openCmd}</div>}
      <div className="wv-center-actions">
        <button
          type="button"
          className="wv-btn wv-btn-primary"
          disabled={redirecting}
          onClick={() => void handleAction()}
        >
          {redirecting ? s.signingInRedirect : isServer ? s.restartSignIn : s.retry}
        </button>
      </div>
    </section>
  );
}

export function FatalErrorView({
  code,
  locale,
  onRetry,
}: {
  readonly code: string;
  readonly locale: ViewerLocale;
  readonly onRetry: () => void;
}) {
  const s = getStrings(locale);
  const isOriginErr = code === "origin_mismatch" || code === "misdirected";
  return (
    <section className="wv-center-stage">
      <h1>{isOriginErr ? s.originErrorTitle : s.genericErrorTitle}</h1>
      <p>{isOriginErr ? s.originErrorDesc : code}</p>
      <div className="wv-center-actions">
        <button type="button" className="wv-btn" onClick={onRetry}>
          {s.retry}
        </button>
      </div>
    </section>
  );
}
