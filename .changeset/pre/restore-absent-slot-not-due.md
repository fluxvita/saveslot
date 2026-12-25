---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A whole slot's deletion is no longer carried out before its grace period ends when a tenant is restored twice: a restore from a backup older than the slot marks the deletion as not really carried out and keeps its due time, and a later restore that brings the slot back has it pending again until then, frozen and open to cancellation.
