---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

On PostgreSQL, `saveslot server restore` on a tenant whose database is missing or empty, as before the backup is put back, ended in an uncaught error. It now says to put back the backup first, with exit code 5, and, where a restore has begun, that it must be the same backup.
