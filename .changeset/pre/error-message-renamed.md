---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-contract": patch
---

When a refusal's parameter is renamed to the tool's own name (over MCP, and in `saveslot record write`, `record undo` and `record upsert`), its message is no longer left out: the old name in it is written as the tool's, and the rest of what it says stays.
