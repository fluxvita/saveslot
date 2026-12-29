---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-web": minor
---

A deletion's preview and receipt say which value each field goes back to and which write gave it, stretch by stretch on a state table (`reverted_to`, now a list for each field; no version gave it before), and in which intervals an entity has a value again, for example where a revoke no longer applies (`gaps_closed`). They also list the rows that lose a stretch of their history when the deletion is carried out, and whether a row's values stay as they are (`history_erased`). The command line, MCP and the web viewer show all three.
