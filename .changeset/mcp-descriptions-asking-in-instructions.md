---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Over MCP, the descriptions of `saveslot_write`, `saveslot_resolve` and `saveslot_schema_draft` say what the tool does and when it takes effect; when to show the user something and wait for their go-ahead is said once, in the server's instructions. Those now also say that changing a slot's tables or fields, and confirming a held schema change, wait for the user's agreement. The host instruction text from `saveslot snippet` gains the same line.
