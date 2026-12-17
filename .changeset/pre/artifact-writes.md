---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-daemon": patch
---

Artifacts can be created, changed, restored and deleted. The service answers `artifact.create`, `artifact.update` (a whole Spec or a JSON Patch), `artifact.restore` and `artifact.delete`, which need `saveslot.artifact`; a user session has it, and a connection has it when it is issued with it. Saving validates the structure and the references, runs every query as the caller on the slot with the parameters' defaults, and checks the bindings against the columns that run gives; any error leaves the existing revision as it was, and the trial run's reads name the revision made, or 0. A change carries `base_rev`, a revision token, checked under the Artifact's row lock (`artifact_outdated`). Each Artifact keeps its latest 100 revisions; a tenant holds at most 200 Artifacts. Requests are idempotent: a retry within the window is replayed, with no text kept, also after the Artifact was deleted. A deletion is registered in the Artifact deletion register before it commits. An insight's baseline is computed at save when it or its queries changed, and copied otherwise. The kernel's `sql` can hand a read to its caller to keep later (`deferKeep`).
