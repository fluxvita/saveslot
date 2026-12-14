---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-contract": minor
---

A privacy deletion's preview and its receipt list the Artifacts that reference the slot (`affected_artifacts`, their ID and title): their Specs are not in the cascade, and old revisions keep the original text. The receipt reads them again at the confirmation. When the application-layer storage cannot be used, the list is left out and `affected_artifacts_unlisted` is logged.
