---
"@fluxvita/saveslot-server": patch
---

A 401 from `/mcp` names the MCP endpoint's own protected resource metadata (`/.well-known/oauth-protected-resource/mcp`, whose `resource` is the `/mcp` address) instead of the root one, so a client that compares the metadata's `resource` with the address it was given, path included, goes on to authorize.
