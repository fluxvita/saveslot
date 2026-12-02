---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
---

Server mode: when a client starts OAuth without a `scope` parameter (as ChatGPT does), the authorization page now offers all four scopes, `saveslot.read`, `saveslot.write`, `saveslot.schema` and `saveslot.delete`, all ticked, instead of reading and writing only; the user can still untick any but reading. A connection authorized this way can make slots (`saveslot_schema_draft`). Making slots and deleting stay marked as the ones to think twice about, and deleting takes effect only once deletion is available. A client that asks for scopes is offered those, as before.
