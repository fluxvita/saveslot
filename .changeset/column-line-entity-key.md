---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The line of column names of a read says that an entity's key comes after its ID and `ver` on a state table that has one ("Columns after the row's ID, ver and entity key"). `saveslot record read` and `saveslot history as-of` now write that key after `ver` too, as `record_read` does; they left it out.
