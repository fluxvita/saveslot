---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

Where several deletions touched one row, cancelling one of them could fail with an internal error, and the deletion was then carried out when due, though it was to be kept. It happened when what that deletion removed had been undone before, and the value it went back to had been given twice. It can now be cancelled, also where the deletions were confirmed with an earlier version and are still in their grace period.

When a cancellation does not go through, for whatever reason, the error now says that the deletion is still pending and when what it deletes is erased (`uncancelled`). Where cancelling another deletion of the same row first may help, it names them and says until when this can be tried.
