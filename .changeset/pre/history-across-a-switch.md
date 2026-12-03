---
"@fluxvita/saveslot-kernel": patch
---

After a schema switch that rebuilds a table, `history` answers in the current version: a `timeline` entry's values written before the switch are converted (a unit, a precision) like its earlier values, a field the switch dropped is left out instead of being named by its ID, and the entry says so with `dropped_fields: true`. `changes` gives its `sv`, and lists the write that made a row even when every field it wrote was dropped since.
