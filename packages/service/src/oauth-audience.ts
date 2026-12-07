// The audience of a token issued by an authorization (docs/zh-CN/spec/05-surfaces.md §15 «远程授权»;
// RFC 8707): it is good only for the address it was issued for, the external address configured
// then. Checked once a credential is found and not expired, before its tenant is opened. A grant
// voided is no grant: a token of it that a write in flight let through is refused here.
// Credentials issued without an authorization (static tokens) have no audience to check. A grant
// that passes gives the client profile it was issued with (05-surfaces §15 «客户端配置»), read in
// the same lookup.

import type { OAuthStore } from "./oauth-store.ts";
import type { CheckCredential } from "./server-auth.ts";

/**
 * The audience check of the server mode: a credential of a grant is `invalid` when the grant is
 * gone or voided, or was issued for another address than `external`; else its grant's profile,
 * when it has one other than `default`.
 */
export function checkAudience(oauth: OAuthStore, external: string): CheckCredential {
  return async (credential) => {
    if (credential.grant === undefined) return "ok";
    const grant = await oauth.grant(credential.grant);
    if (grant === undefined || grant.voidedAt !== undefined || grant.resource !== external)
      return "invalid";
    return grant.profile === undefined ? "ok" : { profile: grant.profile };
  };
}
