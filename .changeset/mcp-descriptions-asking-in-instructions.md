---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Over MCP, the descriptions of `saveslot_write` and `saveslot_resolve` say what the tool does and when it takes effect; when to show the user something and wait for their go-ahead is said in the server's instructions. Those now also say that changing a slot's tables or fields, and confirming a held schema change, wait for the user's agreement. `saveslot_schema_draft` keeps its sentence on showing the user the draft first, now covering changes that take effect at once as well as new slots, because nothing asks the user to confirm them afterwards. The host instruction text from `saveslot snippet` asks before a slot's tables or fields change as well as before a slot is created.
