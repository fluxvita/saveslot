---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

An Artifact is no longer marked as needing repair because a provider of linked tables could not be reached for a moment: its health stays what it was, and the health check says to check again later. A problem of the health check now also carries `reason` and `retry_after` when a query was `unavailable`.
