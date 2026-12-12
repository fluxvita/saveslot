---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
---

A linked table is no longer shown as a base table in the MCP text. A new slot's `saveslot_schema_draft` receipt marks it linked and read-only and lists its fields and time as compiled, which the receipt's document now holds, as catalog's document does; a slot of linked tables only is not told to write to its base tables. `saveslot_catalog`'s list marks it linked and read-only, where it said base.
