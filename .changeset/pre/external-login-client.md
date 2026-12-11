---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

External login: the platform can learn which OAuth client started a login. A login begun by an authorization request keeps that request's client with its state; one begun by the device verification page keeps the CLI's client ID, the only client a device authorization accepts. The platform's server asks with `POST /oauth/identity/client`, a form with exactly one `client_token`: a token signed with the platform keys the server already trusts, of `purpose` `client`, whose `nonce` is the login's state. Its `jti` is used once; the state is not taken. The answer is `{"client_id": "…"}`, or `{}` when the state is unknown, expired or kept no client, so it says nothing about other logins; a token that does not check is 400 `invalid_request`. Any authorization request can name a public client (the code still goes only to that client's redirect URI), so the answer says which client was named, not that the client itself asked. A dynamically registered client's ID carries a name its registrant chose and does not identify an application; its format is internal, not for the platform to decode. The platform should look the client up as soon as its login page receives the state, and keep the answer.

The external login's tables move to format 3 (the step 2 → 3 adds `external_states.client_id`, empty in the states already kept). A version before this one refuses a control database of external format 3. `IdentityProvider.beginLogin` takes an optional `{ client }`; `verifyClientToken` is added.
