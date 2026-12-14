---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-contract": minor
---

A privacy deletion's preview and its receipt list the Artifacts that reference the slot (`affected_artifacts`, their ID and title): their Specs are not in the cascade, and old revisions keep the original text. The receipt reads them after the confirmation commits, and again when the confirmation is sent again. These lists, and those of `slots.remove` and `schema_draft`, only inform: when the application-layer storage cannot be used or reading a list fails, the connection lost included, the list is left out and `affected_artifacts_unlisted` is logged (`reason: failed` with the error's code for a failed read), and the answer is otherwise the same. A committed deletion is never answered as if nothing was committed: once an operation's write has returned, a lost connection on any read for its answer is `internal`, not `unavailable`.
