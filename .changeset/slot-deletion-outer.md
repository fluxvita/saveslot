---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

The outer layer of cancelling, reading and listing a whole slot's deletion, behind the switch that keeps whole-slot deletion out of this version: `POST /v1/deletions/{id}/cancellation` (`slots.cancel_deletion`) and `GET /v1/deletions?kind=slot` (`slots.list_deletions`), user sessions only; `GET /v1/deletions/{id}` dispatched by the kind of the ID, a whole slot's for user sessions only (any other caller gets the answer of an ID that is no deletion); the client's `slots.cancelDeletion` and `slots.listDeletions`; and `saveslot deletion cancel`, `deletion status` and the new `deletion list` (a user session's), which dispatch by the kind the service gives the ID and name the slot and its ID when asking. `not_found` gains the reason `deletion`, with `use: "resolve_cancel"` when given a privacy deletion's ID. In this version these answer `not_in_this_version` (`operation`), as before. With the user session, `saveslot deletion cancel` now reads the deletion before asking, a privacy deletion's too; with a connection's token it reads nothing first, as before.
