---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Cancelling a deletion no longer fails with an internal error when, on the same entity of a state table, another pending deletion took a revoke away and an earlier one had moved the revoke's end. Before, the deletion could not be cancelled and was carried out when its 24 hours were over, with the content the user wanted back.
