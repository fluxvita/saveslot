---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-contract": patch
---

`saveslot slot describe` writes what MCP's `slot_describe` writes: "derived · read-only" and "linked · read-only · …" as a table's kind, an event table's range as "from to to", and the line on what dropping a base table with records does. Both write "1 row" for a table with one row, and the `slot_describe` description says that `2dp` is two decimal places.
