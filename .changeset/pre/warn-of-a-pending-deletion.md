---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Writing to a row that a deletion in its grace period affects, or naming such a row as a premise of another write, now says so. Such a write takes away the possibility to cancel the deletion, and nothing told the Agent or the user. The receipt carries a warning for each such deletion (`pending_deletion_on_target`), on the op that wrote to the row or named it: the deletion's ID, when it is due (`expires_at`, optional), and, in the text an Agent and the command line give, that it can no longer be cancelled. A row read is marked `pending_deletion`, with the deletion due last when there are several. Both were in the contract and never given. What can be written or cancelled does not change.
