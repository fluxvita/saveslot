// The web viewer's local access (13-web-viewer/03-local-access §2): one-time codes and short-lived
// tokens, only in the service process's memory, lost when it stops. A code is issued by
// `POST /v1/web/open` to the user session, lasts 60 seconds and is redeemed once for a token that
// lasts 12 hours; a second redemption is refused and voids the token the first gave. Both are
// random numbers of 256 bits, kept by their hash only: looked up by it, never compared by value,
// and never written to a log, an error or a fingerprint.

import { createHash, randomBytes } from "node:crypto";
import { WEB_CODE_SECONDS, WebCodeError } from "./web-sessions.ts";

/** A token's lifetime, from its redemption; not renewed (03-local-access §2). */
export const LOCAL_WEB_SESSION_SECONDS = 12 * 60 * 60;

const hash = (secret: string): string => createHash("sha256").update(secret).digest("hex");
const secret = (): string => randomBytes(32).toString("base64url");
const plus = (now: string, seconds: number): string =>
  new Date(Date.parse(now) + seconds * 1000).toISOString();

interface Code {
  readonly expiresAt: string;
  /** The hash of the user session that asked for it. */
  readonly session: string;
  /** The hash of the token its redemption gave; undefined while it is not redeemed. */
  token?: string;
}

/** A short-lived token as authentication finds it. */
export interface LocalWebToken {
  readonly expiresAt: string;
  /**
   * The hash of the user session its code was issued to: it lasts no longer than that session
   * (03-local-access §3).
   */
  readonly session: string;
}

export class LocalWebSessions {
  readonly #codes = new Map<string, Code>();
  readonly #tokens = new Map<string, LocalWebToken>();

  /** A one-time code for the user session of hash `session`, shown this once; valid 60 seconds. */
  issueCode(now: string, session: string): { readonly code: string; readonly expiresAt: string } {
    this.#sweep(now);
    const code = secret();
    const expiresAt = plus(now, WEB_CODE_SECONDS);
    this.#codes.set(hash(code), { expiresAt, session });
    return { code, expiresAt };
  }

  /**
   * Redeems a code for a token, once (03-local-access §2 step 2): unknown or expired is
   * `code_invalid`; redeemed already is `code_used`, and the token the first redemption gave is
   * voided, since someone else on this machine may have redeemed it first.
   */
  redeem(code: string, now: string): { readonly token: string; readonly expiresAt: string } {
    const h = hash(code);
    const c = this.#codes.get(h);
    if (c === undefined) throw new WebCodeError("code_invalid", "unknown");
    if (c.token !== undefined) {
      this.#tokens.delete(c.token);
      throw new WebCodeError("code_used");
    }
    if (c.expiresAt <= now) throw new WebCodeError("code_invalid", "expired");
    const token = secret();
    const expiresAt = plus(now, LOCAL_WEB_SESSION_SECONDS);
    c.token = hash(token);
    this.#tokens.set(c.token, { expiresAt, session: c.session });
    return { token, expiresAt };
  }

  /**
   * Forgets every code, redeemed or not, and every token, as a restart does: when an import has
   * replaced the tenant's data (03-local-access §3). A code redeemed after it is `unknown`.
   */
  clear(): void {
    this.#codes.clear();
    this.#tokens.clear();
  }

  /** Voids a token (local `POST /web/logout`, 03-local-access §3); unknown, nothing happens. */
  void(token: string): void {
    this.#tokens.delete(hash(token));
  }

  /** Whether the token of this hash is still good (what waits for confirmation keeps the hash). */
  live(tokenHash: string, now: string): boolean {
    const t = this.#tokens.get(tokenHash);
    return t !== undefined && t.expiresAt > now;
  }

  /** The token's session: current, `expired`, or undefined when there is none. */
  tokenState(token: string, now: string): LocalWebToken | "expired" | undefined {
    const t = this.#tokens.get(hash(token));
    if (t === undefined) return undefined;
    return t.expiresAt <= now ? "expired" : t;
  }

  /**
   * What has expired is forgotten: tokens past their 12 hours; codes 12 hours past their own 60
   * seconds. Until then a code's hash is kept, redeemed or not, so that a late redemption is told
   * `expired` or `code_used` (the warning about other users on this machine), never `unknown`.
   */
  #sweep(now: string): void {
    for (const [k, t] of this.#tokens) if (t.expiresAt <= now) this.#tokens.delete(k);
    for (const [k, c] of this.#codes) {
      if (plus(c.expiresAt, LOCAL_WEB_SESSION_SECONDS) <= now) this.#codes.delete(k);
    }
  }
}
