---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Where a required field was made optional, a deletion could stop with an internal error. One could not be cancelled when another deletion on the same row was pending too and the two together had taken every value of the field. And a write that shows nowhere, being covered by another or waiting as a candidate, could not be deleted, or its deletion not be cancelled, on a row with an undone write. Both go through now, and a cancellation gives the row back as before the deletion.
