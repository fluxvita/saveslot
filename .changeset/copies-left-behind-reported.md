---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

`saveslot verify` and `saveslot doctor` now say when deletions already carried out left copies of the deleted value in the log, as deletions made by earlier versions could. `doctor` gives how many; `verify` lists where each one is and what kind of copy it is, never what it holds. These copies still go into exports and backups. Where a field's unit or precision was changed since, a copy whose value can no longer be compared is listed apart. They are not counted as problems, and this version does not remove them.
