---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
---

`writeChangeForTests` is no longer exported from `@fluxvita/saveslot-kernel`, nor `creationForTests` from `@fluxvita/saveslot-service`. Both were made for the tests of this repository alone: the first writes a change past the log, the second replaces how long creating a tenant waits.
