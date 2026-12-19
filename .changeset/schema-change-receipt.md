---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A schema change's receipt says what the result carries, over MCP and on the command line:

- A draft that superseded one still awaiting confirmation says so: "Superseded the unconfirmed draft d_…; its item is closed".
- A change taken as on a table never written to says that a write to that table before confirming outdates the draft.
- Over MCP, a change awaiting confirmation says where to read the document it would make (`slot_definition` with `draft`), as 05 §6 says.
- `saveslot slot change` now says, as MCP does, whether each change loses data and whether writes in the earlier version are still taken, which derived tables change, the item's version and the boards the change affects.
- Over MCP, a receipt shortened to fit the result budget keeps the version it was written on in its first line.
