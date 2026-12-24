---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Where a tenant's storage was put back without the restore procedure while the tenant was open, cancelling a deletion the deletion register has as carried out is refused and changes nothing. It used to be accepted, and the register then said the deletion was cancelled. A confirmation or a cancellation refused for the register now writes `deletion_registry_mismatch` to the service log, with the deletions by ID; the remedy is the restore procedure.
