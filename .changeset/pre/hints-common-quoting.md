---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

In the `common` line of a slot's hints (MCP `slot_list` and `saveslot slot list`), a value holding a comma or a double quote is written as a JSON string, such as `"Hema, Shanghai", rent`, so one value always reads as one item.
