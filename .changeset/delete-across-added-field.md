---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A source can now be deleted when it wrote to a row before optional fields were added to that row's table. Before, adding one optional field was enough for every such deletion to be refused, for good. This also holds for stores that already had fields added by an earlier version: nothing has to be done after the upgrade. A deletion confirmed first can still be cancelled after an optional field is added.

Other changes that rebuild a table still have such deletions refused: a required field, a field with a `backfill`, a change of unit or a lower precision, a dropped field.
