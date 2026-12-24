---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A deletion that took some of the fields of a conflict's candidate can be cancelled. On a table with a field group (`together`), deleting the words behind one field of an undecided candidate and not the others left a deletion whose cancellation always failed with an internal error, so the words were erased when its grace period ended. The candidate now comes back whole, also for a deletion that was already pending before the upgrade, and when several such deletions on the row are cancelled one after another.
