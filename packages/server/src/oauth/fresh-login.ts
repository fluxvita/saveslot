// Whether a sign-in is newer than an operation waiting to be confirmed (docs/spec/13-web-viewer/
// 08-reverification.md «The confirmation page»): a page that injected script opened with the
// sign-in there already is must not be able to have it carried out.

import type { CurrentUser } from "@fluxvita/saveslot-service";

/** How far the platform's clock, which dates `authenticatedAt`, may be behind this service's. */
export const PLATFORM_CLOCK_SECONDS = 30;

/**
 * The login was made after the operation was asked for, and the person signed in for it, rather
 * than a platform session they had reused. One that does not say when is not newer.
 */
export function signedInSince(
  who: Pick<CurrentUser, "createdAt" | "authenticatedAt">,
  askedAt: string,
): boolean {
  if (who.createdAt === undefined || who.authenticatedAt === undefined) return false;
  const asked = Date.parse(askedAt);
  return (
    Date.parse(who.createdAt) > asked &&
    Date.parse(who.authenticatedAt) >= asked - PLATFORM_CLOCK_SECONDS * 1000
  );
}
