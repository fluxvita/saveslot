---
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A server that refuses to start because `SAVESLOT_APP_ROLE`, `SAVESLOT_SQL_ROLE` or `SAVESLOT_TENANT_DELETION_GRACE` differs from the other processes' now names that setting. The error had nothing where the name belongs.
