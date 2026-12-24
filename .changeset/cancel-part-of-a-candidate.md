---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A deletion that took some of the fields of a conflict's candidate can be cancelled. On a table with a field group (`together`), deleting the words behind one field of an undecided candidate and not the others left a deletion whose cancellation always failed with an internal error, so the words were erased when its grace period ended. The candidate now comes back whole, also for a deletion that was already pending before the upgrade, and when several such deletions on the row are cancelled one after another.

A candidate deleted whole also comes back when a later deletion closed its conflict and the two are cancelled in the order they were made. Before, both cancellations succeeded and the candidate was left in no conflict. A candidate an earlier version left so is not put back by the upgrade.

As before in this version, once a cancellation has put a candidate back, writes to that row and decisions on its conflict are refused.
