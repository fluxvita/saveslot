---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-artifact": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot": minor
---

Application-layer storage has a table for the shares of Artifacts, and its format is now 2: a tenant's storage is upgraded when it is first opened, with nothing to do. A version before this one refuses Artifacts on a tenant opened by this one.
