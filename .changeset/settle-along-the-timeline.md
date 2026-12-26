---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A write to an entity already changed many times is faster: working out its current state no longer takes time with the square of its changes, during which the process answered nothing else. What is stored does not change.
