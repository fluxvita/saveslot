---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A source that wrote to a row a schema change filled a constant `backfill` into still cannot be deleted by source in this version: the deletion is refused whole (`not_in_this_version`, `kind` `schema_const`) and nothing changes. What is to go has to be deleted before such a change is confirmed; the draft says which tables it concerns (`source_deletion_lost`).
