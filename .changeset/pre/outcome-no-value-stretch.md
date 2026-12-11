---
"@fluxvita/saveslot-kernel": patch
---

A deletion that only takes away an item of no value from a state-table row, where the row exists and the field has no value either way, is now recorded with the outcome `sources_changed`, not `resegmented`. Before, such a deletion counted as one of the row's versions, so a write that saw the version before it was taken as stale.
