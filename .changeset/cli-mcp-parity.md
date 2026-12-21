---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The command line says facts its MCP twin says: `saveslot pending resolve` gives the item's kind after its ID.

`saveslot history show` says how each version came about (an undo of `#n`, resolving an item and with which decision, a whole-slot deletion, a schema switch), and `saveslot source find` / `source get` give a source pending deletion or removed by its state in place of its content, as MCP does.
