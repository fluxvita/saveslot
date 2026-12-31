// The page's side of ../sign-in-again.ts: what the browser says of the page, and the going.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSettled } from "../asked.ts";
import { viewerPath } from "../boot.ts";
import type { WebClient } from "../client.ts";
import type { RenewAddress } from "../components/SignInAgain.tsx";
import { forgetLeftAs, keepLeftAs, type PageAsLeft } from "../left-as.ts";
import { keepLeft, leftLately, nextFor } from "../sign-in-again.ts";
import { forgetSignedOut, hasSignedOut, keepSignedOut } from "../signed-out.ts";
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
  /** The person chose to sign in on this page. */
  readonly goNow: (login: string) => void;
  readonly dismiss: () => void;
  /** The person signs out: whatever is refused from now on, the page does not sign in by itself. */
  readonly signingOut: () => void;
  /** It failed: the session is still there, and the page goes on. */
  readonly notSignedOut: () => void;
  readonly renew: RenewAddress | undefined;
  /** Changes when the page is to be read anew: its session came back, and nothing is lost by it. */
  readonly epoch: number;
}

export function useSignInAgain(
  client: WebClient,
  o: {
    readonly onSignedOut: (login: string | undefined) => void;
    readonly onLeaving: () => void;
    /** The IDs of the blocks opened on the page. */
    readonly opened: () => PageAsLeft["opened"];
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
  /**
   * Said in the background that the address counts no more: what to open after signing in, and the
   * session it was said of. Read again first when the page is seen, as for one that expired.
   */
  const address = useRef<{ open: string | undefined; csrf: string | undefined }>(undefined);
  const leaving = useRef(false);
  const signedOut = useRef(false);
  const [asking, setAsking] = useState<string>();
  const [epoch, setEpoch] = useState(0);

  // Another client: another user's page, or a session begun again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the client's change is what counts.
  useEffect(() => {
    expired.current = false;
    stale.current = false;
    address.current = undefined;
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
    const user = current.current.session?.user.id;
    if (user !== undefined)
      keepLeftAs(window.sessionStorage, {
        at: Date.now(),
        user,
        path,
        state: window.history.state,
        scroll: window.scrollY,
        opened: told.current.opened(),
      });
    beginSignIn(window.sessionStorage, login, path).then(
      (url) => {
        told.current.onLeaving();
        window.location.assign(url);
      },
      () => {
        forgetLeftAs(window.sessionStorage);
        leaving.current = false;
        expired.current = false;
        setAsking(undefined);
        told.current.onSignedOut(login);
      },
    );
  }, []);

  const forPerson = useCallback(
    (login: string, open?: string) => {
      forgetSignedOut();
      goNow(login, open);
    },
    [goNow],
  );

  const refused = useCallback(
    (login: string | undefined, reason: string | undefined) => {
      if (leaving.current) return;
      const mends = login !== undefined && reason === "expired" && !signedOut.current;
      const would = mends ? next() : "stop";
      // Signing out failed earlier, and the page was used on: what is not saved is still asked about.
      const what = would !== "ask" && hasSignedOut() ? "stop" : would;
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
        goNow(login, address.current?.open);
        return;
      }
      expired.current = false;
      address.current = undefined;
      setAsking(undefined);
      told.current.onSignedOut(login);
    },
    [next, goNow],
  );

  const renewAddress = useCallback(
    (open: string | undefined) => {
      if (leaving.current) return true;
      address.current = undefined;
      const session = current.current.session;
      if (session?.login === undefined || signedOut.current || hasSignedOut()) return false;
      const what = next();
      if (what === "wait") address.current = { open, csrf: session.csrf };
      if (what !== "leave" || !keepLeft(window.sessionStorage, Date.now())) return false;
      goNow(session.login, open);
      return true;
    },
    [next, goNow],
  );

  const back = useCallback(() => {
    const said = address.current;
    address.current = undefined;
    if (said !== undefined && said.csrf === current.current.session?.csrf) {
      renewAddress(said.open);
      return;
    }
    // Another session of the same person's has a newer address: the page is read anew with it.
    if (said === undefined && !expired.current && !stale.current) return;
    expired.current = false;
    setAsking(undefined);
    // What was refused meanwhile stopped (the long poll, a page's refresh): read anew, unless that
    // would lose something; then the next time the page is seen.
    stale.current = unsaved();
    if (!stale.current) setEpoch((n) => n + 1);
  }, [unsaved, renewAddress]);

  const pending = useCallback(
    () => expired.current || stale.current || address.current !== undefined,
    [],
  );
  const dismiss = useCallback(() => setAsking(undefined), []);
  const signingOut = useCallback(() => {
    signedOut.current = true;
    // Before the service is told: a reload meanwhile, or another tab, does not sign in again.
    keepSignedOut();
    forgetLeftAs(window.sessionStorage);
  }, []);
  const notSignedOut = useCallback(() => {
    signedOut.current = false;
  }, []);

  const login = client.session?.login;
  const renew = useMemo<RenewAddress | undefined>(
    () =>
      login === undefined
        ? undefined
        : {
            byItself: renewAddress,
            notNeeded: () => {
              address.current = undefined;
            },
            forPerson: (open) => forPerson(login, open),
            waits,
          },
    [login, renewAddress, forPerson, waits],
  );

  return {
    refused,
    back,
    pending,
    asking,
    goNow: forPerson,
    dismiss,
    signingOut,
    notSignedOut,
    renew,
    epoch,
  };
}
