---
"@fluxvita/saveslot-kernel": patch
---

A restore no longer crashes with "restricted SQL is not loaded" when it carries out again a privacy deletion on a table a derived rule reads. The restore, the import and the reconciliation of the log load the restricted SQL parser themselves, as a host runs them without opening the tenant to serve first; before, the restore stopped halfway and the tenant could not be opened (`log_behind_high_water`) until it was run again with the fix.
