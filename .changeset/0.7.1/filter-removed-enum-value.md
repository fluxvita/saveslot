---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A `where` on an enum field takes a value a schema change took out of the field, so the rows that still hold it can be found. Until now it was refused as `malformed`. A value the field never had is refused as before, and a write takes only the values the field has now.
