---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: client profiles. `SAVESLOT_CLIENT_PROFILES` names a JSON file listing the OAuth clients served a profile other than the default: a client document's ID by its host and path prefix, or a dynamically registered client whose every redirect URI is `https` on a listed host. A code takes its client's profile when it is issued, and the grant keeps it: a change to the setting applies to authorizations made afterwards. The authorization server's tables upgrade to format 5 at `server start` or `server init` (a profile column on codes and grants; no row changes, existing grants keep the default profile). A file that cannot be read or used refuses the start.

The one profile besides the default is `fixed`, for hosts that keep the tool list and `instructions` they were given at registration for every user: on `/mcp` its `instructions` are the same for every account and credential (no slot list, written for every tool), its tool and parameter texts are written for every tool, and its input schemas use only what a function declaration's OpenAPI subset takes (no `additionalProperties`, `prefixItems`, lists of types or `oneOf`). Its tool list is still the credential's, and the server checks arguments as it does for the default profile. Other clients are served as before.
