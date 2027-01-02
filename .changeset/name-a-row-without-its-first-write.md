---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A row whose first write was deleted, and which later writes still give, can be named by other writes again: as the value of a `ref` field, and as a premise. Both were refused, as if the row were not there (`ref_not_found`, `not_found`), although it could be read and written to. A row that is gone is still refused, with the same answer as before.
