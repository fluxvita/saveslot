---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": minor
---

Letting a table be referred to for the first time (a `ref` field naming it) no longer limits deletions of what was written before. A deletion by source that puts an earlier revoke on such a table into effect is judged by whether the table could be referred to when the revoke was written, not in any version of the slot: before the first reference no row referred to the revoked one. So such a source can still be deleted after the change, and the change itself is no longer refused (`pending_deletion_target`) while a deletion that affects the table is pending; that deletion can still be cancelled after it. A revoke written once the table can be referred to is judged as before.
