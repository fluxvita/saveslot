---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

An Artifact that ran out of time or had a failed query can recover on its next automatic check, even when nobody has changed the data. Refreshing the page by hand gets the missing results too; before, it was told that nothing had changed.
