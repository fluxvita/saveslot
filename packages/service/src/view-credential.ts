// The view credential of the sandboxed page (12-artifacts/07-public-links «8. The sandboxed page,
// the relay page and the endpoints»): what lets a page without an origin or a session evaluate one
// share, for the account the relay page gave it to. Signed with a key of its own purpose, kept in
// no database, good for an hour. It is no proof that the share stands: whoever takes it asks that
// again each time, of the share, the account and the web session it names.
//
// The page's script holds it, so it names the web session by its hash, never by its token.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { DerivedKeys } from "./derived-keys.ts";

/** The purpose its key is derived from the handle key for. */
export const VIEW_CREDENTIAL_PURPOSE = "artifact.view_credential";
export const VIEW_CREDENTIAL_SECONDS = 60 * 60;

/** Longer is none: nothing is decoded of it. */
const MAX_CHARS = 1024;

export interface ViewCredential {
  readonly share: string;
  readonly user: string;
  /** The hash the web session is kept under. */
  readonly session: string;
  readonly expiresAt: string;
}

const mac = (key: Buffer, body: string) =>
  createHmac("sha256", key).update(`view.${body}`).digest();

/** The credential for `of`, from `now` for an hour. */
export function signView(
  keys: DerivedKeys,
  of: Omit<ViewCredential, "expiresAt">,
  now: string,
): { readonly view: string; readonly expires_at: string } {
  const key = keys.byId.get(keys.current);
  if (key === undefined) throw new Error("signView: no such key");
  const expiresAt = new Date(Date.parse(now) + VIEW_CREDENTIAL_SECONDS * 1000).toISOString();
  const body = `${keys.current}.${Buffer.from(
    JSON.stringify([of.share, of.user, of.session, expiresAt]),
  ).toString("base64url")}`;
  return { view: `${body}.${mac(key, body).toString("base64url")}`, expires_at: expiresAt };
}

/** What `view` is for; undefined once its hour is over, and when no key of now signed it. */
export function readView(
  keys: DerivedKeys,
  view: unknown,
  now: string,
): ViewCredential | undefined {
  if (typeof view !== "string" || view.length > MAX_CHARS) return undefined;
  const m = /^((k[0-9a-f]{16})\.([A-Za-z0-9_-]+))\.([A-Za-z0-9_-]{43})$/.exec(view);
  const key = m === null ? undefined : keys.byId.get(m[2] as string);
  if (m === null || key === undefined) return undefined;
  const want = mac(key, m[1] as string);
  const got = Buffer.from(m[4] as string, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
  // Signed here: of the form `signView` writes.
  const [share, user, session, expiresAt] = JSON.parse(
    Buffer.from(m[3] as string, "base64url").toString("utf8"),
  ) as [string, string, string, string];
  return Date.parse(now) < Date.parse(expiresAt) ? { share, user, session, expiresAt } : undefined;
}
