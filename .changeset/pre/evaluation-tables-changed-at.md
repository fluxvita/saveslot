---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot": minor
---

An Artifact says when the tables it uses last changed, beside the time it was queried: "Tables used last changed Dec 26, 21:04". The evaluation (`ArtifactEvaluation`) carries it as `tables_changed_at`. It is optional: absent when the Artifact reads linked tables only, whose changes SaveSlot does not record. A change of the tables gives a new `etag` also where the results are the same.

For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `tablesChanged` is new.
