---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

MCP: `pending_list` and `pending_show` name `pending_resolve` only to a connection that can take the step. Without the scope, an item blocked by a pending deletion and a deletion item say "this connection cannot cancel it (needs saveslot.delete)" instead of the cancel calls, and a schema change no longer asks a connection without `saveslot.schema` to confirm it.
