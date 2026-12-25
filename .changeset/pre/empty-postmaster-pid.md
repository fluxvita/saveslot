---
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

In local mode, a service killed, or a machine that lost power, in the first moments of a start could leave an empty `postmaster.pid` in the data directory, and no start succeeded after that (`the saveslot service did not start (internal)`). No data was lost. The service now removes this file when it is empty, before the database starts and with the data directory's lock held, and records `empty_lock_file_removed` in its log. A file with content is not touched.
