---
"@fluxvita/saveslot-kernel": minor
---

A source cannot be deleted in this version when a write rests a premise on a date that source gave: the deletion is refused as a whole (`not_in_this_version`, `kind: "premise"`), and `sources` in the refusal names the source, so the others can be deleted without it. Until now such a deletion could go through, but the date stayed in the log and in exports after it was carried out. Clearing the date means judging the premise again, which a later version will do.
