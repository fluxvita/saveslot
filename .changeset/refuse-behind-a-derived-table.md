---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Where a schema change filled a constant `backfill` into a field that a stored derived table reads, the derived table is not computed again and stays as it was. A deletion by source on the base table then left a log that could not be replayed, and an export that could not be imported, until the deletion was cancelled; nothing deleted was left readable. Such a deletion is now refused, with nothing deleted (`not_in_this_version`, `kind` `schema_const`, `table` the derived table), until `saveslot verify --repair` has put the derived table right. Cancelling a deletion confirmed before is not refused for this.
