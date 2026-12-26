---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A result of one row is counted as "1 row", not "1 rows", in the MCP tools and on the command line. The refusal of a derived rule of a form not taken yet says so once, as in "JOIN in a derived rule is not implemented", for `slot_create` and `slot_change` alike.
