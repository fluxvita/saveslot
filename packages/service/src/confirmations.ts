// The tokens of the confirmation page for the user in person (docs/spec/05-surfaces.md
// «Confirmation page for the user in person»; 02-architecture `confirmations`). Server mode only.
//
// A token is 128 bits, valid for 10 minutes and once, bound to the account, the kind, the object
// and its version, and to the principal that was shown it. The control database keeps only its
// SHA-256 (`confirmations.hash`), as it does every token. A connection has at most one live token
// for an object at its current version: showing the object again gives the same token back. So the
// token has to be found again from its row, and it is worked out, never stored: the token is the
// first 16 bytes of an HMAC-SHA256, under a key derived from the handle key file (02-architecture
// §5 "The handle signing key"), of the row's random `id`. The row records which key, so a token is
// worked out again only while the key file holds that key; one whose key went is made void and a
// new one issued. The database alone (its rows, a dump) gives no token, as with a hash; a process
// of the deployment gives the same token as another, since they share the key file.
//
// The way back after a login is worked out the same way from `id` (`return.` instead of
// `token.`), and the row keeps its SHA-256 (`return_hash`): the login page's `return_to` carries
// only it, never the token (05-surfaces «Confirmation page for the user in person»: "The token
// enters no record outside `confirmations`"), and the page it leads to finds the row by it.

import { createHmac, randomBytes } from "node:crypto";
import type { TenantId, UserId } from "./control-plane.ts";
import type { DerivedKeys } from "./cursor.ts";
import type { ConfirmationEntry, OAuthStore } from "./oauth-store.ts";
import { tokenHash } from "./tokens.ts";

/** The handle keys' purpose the confirmation page's keys are derived for (`CursorKeys.derive`). */
export const CONFIRM_KEY_PURPOSE = "confirmation-page";
/** How long a confirmation is good for. */
export const CONFIRM_SECONDS = 10 * 60;
/** The page's path, followed by the token. */
export const CONFIRM_PATH = "/confirm/";
/**
 * The way back after a login, followed by the return handle: under `/oauth/`, where a login may
 * return (`safeReturnTo`).
 */
export const CONFIRM_RETURN_PATH = "/oauth/confirm/";
/**
 * How long after the page was shown a submission is first taken (05-surfaces «Confirmation page
 * for the user in person»: "Against a click obtained by deception").
 */
export const CONFIRM_CLICK_DELAY_MS = 1000;

/** A token or a return handle as written: 16 bytes in base64url. */
const SHAPE = /^[A-Za-z0-9_-]{22}$/;

/** The kinds this version has (05-surfaces «Confirmation page for the user in person»). */
export const CONFIRMATION_KINDS = ["pending_item", "operation"] as const;
export type ConfirmationKind = (typeof CONFIRMATION_KINDS)[number];

/** What a confirmation is issued for. */
export interface ConfirmationSubject {
  readonly tenant: TenantId;
  /** The tenant's owner: whose account the page accepts. */
  readonly account: UserId;
  readonly kind: ConfirmationKind;
  readonly object: string;
  readonly version: string;
  /**
   * Who was shown it: a connection instance, a user session's user, or the web viewer
   * (`WEB_ISSUER`).
   */
  readonly issuer: string;
}

/**
 * The issuer a confirmation shown to the web viewer's session records: the viewer, with no
 * connection, one issuer for all of the user's web sessions, so that reading the details again
 * gives the same address back (13-web-viewer/02-sessions §3); the page says it was issued from the
 * viewer. Not of a principal ID's form, so never taken for one.
 */
export const WEB_ISSUER = "web";

export class Confirmations {
  readonly #store: OAuthStore;
  readonly #keys: DerivedKeys;
  readonly #external: string;

  constructor(o: {
    readonly store: OAuthStore;
    /** The handle keys' `derive(CONFIRM_KEY_PURPOSE)`. */
    readonly keys: DerivedKeys;
    /** The service's public address: the page's address starts with it. */
    readonly external: string;
  }) {
    if (!o.keys.byId.has(o.keys.current)) {
      throw new TypeError("the confirmation keys have no key of their current ID");
    }
    this.#store = o.store;
    this.#keys = o.keys;
    this.#external = o.external.replace(/\/+$/, "");
  }

  #mac(
    what: "token" | "return" | "again",
    e: Pick<ConfirmationEntry, "id" | "keyId">,
  ): string | undefined {
    const key = this.#keys.byId.get(e.keyId);
    if (key === undefined) return undefined;
    return createHmac("sha256", key)
      .update(`${what}.${e.id}`)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
  }

  /** The token of a row, while the key file holds its key. */
  tokenOf(e: Pick<ConfirmationEntry, "id" | "keyId">): string | undefined {
    return this.#mac("token", e);
  }

  /** The way back after a login to a row's page, while the key file holds its key. */
  returnOf(e: Pick<ConfirmationEntry, "id" | "keyId">): string | undefined {
    return this.#mac("return", e);
  }

  /** The mark of a way back from signing in again for a row's page, which only this service makes. */
  againOf(e: Pick<ConfirmationEntry, "id" | "keyId">): string | undefined {
    return this.#mac("again", e);
  }

  /** The page's address for a token. */
  urlOf(token: string): string {
    return `${this.#external}${CONFIRM_PATH}${token}`;
  }

  /**
   * The live token for `s` (the same while it is live), or a new one, the issuer's earlier ones for
   * the object made void (`OAuthStore.issueConfirmation`); its page's address.
   */
  async issue(s: ConfirmationSubject, now: string): Promise<string> {
    return this.urlOf(this.tokenOf(await this.issueEntry(s, now)) as string);
  }

  /** As `issue`, the row. */
  issueEntry(s: ConfirmationSubject, now: string): Promise<ConfirmationEntry> {
    return this.#store.issueConfirmation(
      { ...s, now },
      (live) => this.tokenOf(live) !== undefined,
      () => {
        const fresh = { id: randomBytes(16).toString("base64url"), keyId: this.#keys.current };
        return {
          ...fresh,
          hash: tokenHash(this.tokenOf(fresh) as string),
          returnHash: tokenHash(this.returnOf(fresh) as string),
          account: s.account,
          tenant: s.tenant,
          kind: s.kind,
          object: s.object,
          version: s.version,
          issuer: s.issuer,
          issuedAt: now,
          expiresAt: new Date(Date.parse(now) + CONFIRM_SECONDS * 1000).toISOString(),
        };
      },
    );
  }

  /** The row of a token as the address gives it; none for one not of a token's shape. */
  async byToken(token: string): Promise<ConfirmationEntry | undefined> {
    if (!SHAPE.test(token)) return undefined;
    const e = await this.#store.confirmation({ hash: tokenHash(token) });
    // A row whose key went no longer has this token.
    return e !== undefined && this.tokenOf(e) === token ? e : undefined;
  }

  /** The row of a way back after a login. */
  async byReturn(handle: string): Promise<ConfirmationEntry | undefined> {
    if (!SHAPE.test(handle)) return undefined;
    const e = await this.#store.confirmation({ return: tokenHash(handle) });
    return e !== undefined && this.returnOf(e) === handle ? e : undefined;
  }

  /** Records that the page of a live row was shown at `at`; whether it is live. */
  show(e: ConfirmationEntry, at: string): Promise<boolean> {
    return this.#store.showConfirmation(e.hash, at);
  }

  /**
   * Uses a row once, at `now`, only while it is live and its page was shown at least
   * `CONFIRM_CLICK_DELAY_MS` before; undefined when it was not used now, and nothing changed.
   */
  use(e: ConfirmationEntry, now: string): Promise<ConfirmationEntry | undefined> {
    const shownBy = new Date(Date.parse(now) - CONFIRM_CLICK_DELAY_MS).toISOString();
    return this.#store.useConfirmation(e.hash, now, shownBy);
  }
}

/** Whether a row is live at `now`: neither used nor void, and not expired. */
export function confirmationLive(e: ConfirmationEntry, now: string): boolean {
  return e.usedAt === undefined && e.voidedAt === undefined && e.expiresAt > now;
}
