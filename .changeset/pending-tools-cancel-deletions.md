---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`pending_list` says that deletions that can still be cancelled are among what it lists, and `pending_resolve` that cancelling one needs `saveslot.delete` and restores what the deletion removed. Both did so already. `saveslot pending resolve --help` says that a deletion is cancelled with `saveslot deletion cancel`.
