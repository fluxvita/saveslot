---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`history_show`, `saveslot history show` and the viewer's record history say whether a change revoked a record or restored it, in the words `history_changes` has. They said only "whether it exists", and the intent could not tell, since an undo keeps the intent of the write it undoes. In the contract, a `"*"` item of a timeline has the optional `exists`: `false` for a revoke, `true` for a record brought back.

One result changes for readers: a revoke of a stretch of time, when what gave that stretch has been deleted, is now `removed` in a timeline ("removed by a deletion"), without its interval; it was still given as `applied`. When that deletion is cancelled, it is `applied` again, with its interval.
