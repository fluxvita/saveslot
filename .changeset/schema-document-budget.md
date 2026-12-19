---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": minor
---

A schema draft whose document would not fit `slot_definition`'s result over MCP is refused with `too_large` (`schema_document`, with `limit_bytes` and `actual_bytes`), from every entry alike, when it is also larger than the slot's document now: an Agent with only MCP could not read such a slot's document back, nor change it. A slot already past the budget can still be trimmed. The measure is the document as MCP writes it plus a fixed allowance for the lines around it, never less than the text MCP gives. The writing of JSON as written moved from the MCP server to contract-core, unchanged.
