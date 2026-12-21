---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`record_undo`, and `saveslot record undo` with it, take the write's number as the history tools do: `#41` or `41` as well as 41. An undo's receipt gives the stretch of each part it left as it was on a state table; on the command line it now lists those parts and the later writes undone with it, as MCP does.
