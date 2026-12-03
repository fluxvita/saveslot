---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

An MCP tool result is at most 36,000 bytes of UTF-8, down from 100,000 characters, so that a host puts it in the model's context whole instead of saving it to a file or cutting it. A page cut at the limit says so, and the descriptions of `saveslot_query`, `saveslot_sql`, `saveslot_history` and `saveslot_sources` state the limit and ask for a period first on a long table.
