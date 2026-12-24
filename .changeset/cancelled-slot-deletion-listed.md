---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A cancelled deletion of a whole slot is still found after a backup older than it is restored and a later deletion of the slot was carried out: it is in `deletion list`, `deletion status` gives it without the instants the log does not have, and cancelling it again says it is already cancelled. It was missing from the list, and cancelling it again failed with `internal`.
