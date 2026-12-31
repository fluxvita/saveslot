// What an open page says when its sign-in ended and it does not go to sign in by itself
// (docs/spec/13-web-viewer/02-sessions.md §2.3).

import { createContext, useContext, useEffect, useState } from "react";
import type { ViewerLocale } from "../i18n.ts";
import { againStrings } from "../i18n-again.ts";
import { Overlay } from "./Overlay.tsx";

/** Over the page, and over a dialog that is open: what was typed stays where it is. */
export function ExpiredDialog({
  path,
  locale,
  onHere,
  onClose,
}: {
  /** What the new tab opens: this page. */
  readonly path: string;
  readonly locale: ViewerLocale;
  readonly onHere: () => void;
  readonly onClose: () => void;
}) {
  const t = againStrings(locale);
  return (
    <Overlay label={t.title} centered onEscape={onClose}>
      <div className="wv-modal wv-again">
        <div className="wv-drawer-head">
          <h2>{t.title}</h2>
        </div>
        <div className="wv-drawer-body">
          <p>{t.kept}</p>
          <p className="wv-hint-text">{t.hereLoses}</p>
        </div>
        <div className="wv-drawer-foot">
          <button type="button" className="wv-btn" onClick={onClose}>
            {t.later}
          </button>
          <button type="button" className="wv-btn" onClick={onHere}>
            {t.here}
          </button>
          <a className="wv-btn wv-btn-primary" href={path} target="_blank" rel="noopener">
            {t.elsewhere}
          </a>
        </div>
      </div>
    </Overlay>
  );
}

/** Goes to sign in again with a session that is good: by itself when it may, or for the person. */
export interface RenewAddress {
  /**
   * True when the page is leaving; `open`: what it opens once it is back, by its fragment. In the
   * background it does not: when the page is seen, its session is read again, and it goes if that
   * is still good.
   */
  readonly byItself: (open?: string) => boolean;
  /** What needed the address is gone from the page. */
  readonly notNeeded: () => void;
  readonly forPerson: (open?: string) => void;
  /** An operation waits for confirmation: signing in again voids it (§2.3). */
  readonly waits: () => boolean;
}

/** Absent where nothing can be renewed: local mode, a service that gives no address to sign in at. */
export const Renew = createContext<RenewAddress | undefined>(undefined);

/**
 * Said where the session's verified address is needed and counts no more; the page signs in again
 * by itself when it may, and this is then not seen for long.
 */
export function AddressExpired({
  open,
  typed,
  locale,
}: {
  /** The fragment of what this is said in, to be open again after signing in. */
  readonly open?: string;
  /** Something is typed there, which signing in loses. */
  readonly typed?: boolean;
  readonly locale: ViewerLocale;
}) {
  const t = againStrings(locale);
  const renew = useContext(Renew);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (renew?.byItself(open) === true) setLeaving(true);
    return renew?.notNeeded;
  }, [renew, open]);
  return (
    <div className="wv-banner wv-banner-neutral" role="status">
      <span>
        {t.address}
        {renew !== undefined && typed === true && ` ${t.typeAgain}`}
        {renew?.waits() === true && ` ${t.voids}`}
      </span>
      {renew !== undefined && (
        <button
          type="button"
          className="wv-btn wv-btn-sm"
          disabled={leaving}
          onClick={() => renew.forPerson(open)}
        >
          {t.signIn}
        </button>
      )}
    </div>
  );
}
