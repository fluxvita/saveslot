---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

Saving an Artifact (`artifact.create`, `update`, `restore`) while its slot is being deleted whole no longer says that a correct Spec is wrong. A slot deleted before the trial run's queries is answered `not_found`, as when it goes later; when the deletion was cancelled meanwhile, the trial run is done again and the Artifact is saved.
