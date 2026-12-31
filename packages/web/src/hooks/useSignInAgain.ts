// The page's side of ../sign-in-again.ts: what the browser says of the page, and the going.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSettled } from "../asked.ts";
import { viewerPath } from "../boot.ts";
import type { WebClient } from "../client.ts";
import type { RenewAddress } from "../components/SignInAgain.tsx";
import { keepLeft, leftLately, nextFor } from "../sign-in-again.ts";
import { beginSignIn } from "../signin.ts";

/**
 * Where something is being asked for or edited, whatever was typed: a dialog that asks (but for the
 * one of sharing, where only what is typed is not saved yet), and what says so itself.
 */
const BUSY = ".wv-modal:not(.wv-share, .wv-again), [data-unsaved]";
const TYPED = "input, textarea";
/** What only chooses what is shown: the parameters, the filters, the search, a link to copy. */
const SHOWS_ONLY =
  ".wv-controls-strip *, .wv-filters *, .wv-filter-bar *, .wv-filter-panel *, [readonly]";
const NOT_TEXT = new Set(["checkbox", "radio", "button", "submit", "hidden"]);

/** Whether the page holds something the person would lose by leaving it. */
function holdsUnsaved(page: ParentNode): boolean {
  if (page.querySelector(BUSY) !== null) return true;
  return [...page.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TYPED)].some(
    (x) => !NOT_TEXT.has(x.type) && x.value.trim() !== "" && !x.matches(SHOWS_ONLY),
  );
}

export interface SignInAgain {
  /** A request was refused with a 401: every page tells it here. */
  readonly refused: (login: string | undefined, reason: string | undefined) => void;
  /** The session was read and is good. */
  readonly back: () => void;
  /** The session is to be read again once the page is seen. */
  readonly pending: () => boolean;
  /** The login entry, while the page says that its sign-in expired. */
  readonly asking: string | undefined;
  readonly goNow: (login: string) => void;
  readonly dismiss: () => void;
  /** The person signs out: whatever is refused from now on, the page does not sign in by itself. */
  readonly signingOut: () => void;
  readonly renew: RenewAddress | undefined;
  /** Changes when the page is to be read anew: its session came back, and nothing is lost by it. */
  readonly epoch: number;
}

export function useSignInAgain(
  client: WebClient,
  o: {
    readonly onSignedOut: (login: string | undefined) => void;
    readonly onLeaving: () => void;
  },
): SignInAgain {
  const told = useRef(o);
  const current = useRef(client);
  useEffect(() => {
    told.current = o;
    current.current = client;
  });
  /** Expired, and this page still shows what it had: waiting to be seen, or for the person. */
  const expired = useRef(false);
  /** Its session came back while something was not saved: what it stopped is still stopped. */
  const stale = useRef(false);
  const leaving = useRef(false);
  const signedOut = useRef(false);
  const [asking, setAsking] = useState<string>();
  const [epoch, setEpoch] = useState(0);

  // Another client: another user's page, or a session begun again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the client's change is what counts.
  useEffect(() => {
    expired.current = false;
    stale.current = false;
    signedOut.current = false;
    setAsking(undefined);
  }, [client]);

  const waits = useCallback(() => current.current.asked.list().some((x) => !isSettled(x)), []);
  const unsaved = useCallback(() => holdsUnsaved(document) || waits(), [waits]);
  const next = useCallback(
    () =>
      nextFor({
        hidden: document.visibilityState === "hidden",
        unsaved: unsaved(),
        lately: leftLately(window.sessionStorage, Date.now()),
      }),
    [unsaved],
  );

  const goNow = useCallback((login: string, open?: string) => {
    if (leaving.current) return;
    leaving.current = true;
    const { pathname, search, hash } = window.location;
    const kept = hash.slice(1).split("&");
    const path = viewerPath({
      pathname,
      search,
      hash: open === undefined || kept.includes(open) ? hash : `#${[open, ...kept].join("&")}`,
    });
    beginSignIn(window.sessionStorage, login, path).then(
      (url) => {
        told.current.onLeaving();
        window.location.assign(url);
      },
      () => {
        leaving.current = false;
        expired.current = false;
        setAsking(undefined);
        told.current.onSignedOut(login);
      },
    );
  }, []);

  const refused = useCallback(
    (login: string | undefined, reason: string | undefined) => {
      if (leaving.current) return;
      const what =
        login === undefined || reason !== "expired" || signedOut.current ? "stop" : next();
      if (what === "wait") {
        expired.current = true;
        return;
      }
      if (what === "ask") {
        expired.current = true;
        setAsking(login);
        return;
      }
      if (what === "leave" && login !== undefined && keepLeft(window.sessionStorage, Date.now())) {
        goNow(login);
        return;
      }
      expired.current = false;
      setAsking(undefined);
      told.current.onSignedOut(login);
    },
    [next, goNow],
  );

  const back = useCallback(() => {
    if (!expired.current && !stale.current) return;
    expired.current = false;
    setAsking(undefined);
    // What was refused meanwhile stopped (the long poll, a page's refresh): read anew, unless that
    // would lose something; then the next time the page is seen.
    stale.current = unsaved();
    if (!stale.current) setEpoch((n) => n + 1);
  }, [unsaved]);

  const pending = useCallback(() => expired.current || stale.current, []);
  const dismiss = useCallback(() => setAsking(undefined), []);
  const signingOut = useCallback(() => {
    signedOut.current = true;
  }, []);

  const login = client.session?.login;
  const renew = useMemo<RenewAddress | undefined>(
    () =>
      login === undefined
        ? undefined
        : {
            byItself: (open) => {
              if (leaving.current) return true;
              if (next() !== "leave" || !keepLeft(window.sessionStorage, Date.now())) return false;
              goNow(login, open);
              return true;
            },
            forPerson: (open) => goNow(login, open),
            waits,
          },
    [login, next, goNow, waits],
  );

  return { refused, back, pending, asking, goNow, dismiss, signingOut, renew, epoch };
}
