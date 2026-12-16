---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-reference": patch
---

A write that missed a deletion event is no longer a candidate only because that deletion judged an item again, where the version it carries was current until that event: the item counts by what the event recorded on the stretches it gives, and elsewhere at its own operation number. A write whose evidence pointed at the same value that a deletion then made the giver (a corroboration) is applied where it was a candidate before. Writes with a default end, revokes, `undo` and field groups are judged as before, as is a write judged again by a later deletion's replay.
