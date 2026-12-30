---
"@fluxvita/saveslot-kernel": minor
---

A source that gave the date of a premise cannot be deleted in this version. A premise is a row a write names as what it rests on, and it can give the date that row was read for (`valid_at`). If that date came from the source, whether the source was given with the write or cited by it, the deletion is refused as a whole (`not_in_this_version`, `kind: "premise"`). `sources` in the refusal names every such source, so the others can be deleted without it.

Before 0.7.0 such a deletion went through when the source had given only the date, but the date stayed in the log and in exports after it was carried out. For writes made before 0.7.0 this is still so: their log does not say which source gave the date, so the deletion is not refused, and the date stays. A source that also gave a value of the row that rests on the premise was refused before 0.7.0 too, and still is. This version does not clear the date of a premise in any of these cases.
