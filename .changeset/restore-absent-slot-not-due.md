---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A restore from a backup older than a slot whose deletion is pending marks the deletion in the register as not really carried out, and keeps its due time, so that a later restore that brings the slot back can tell it from one carried out.
