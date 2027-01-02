---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Cancelling a deletion puts right a row whose current values or whose record of first being written were lost to damage of the database, where its history is whole. The cancellation went through before, but left the table's row count one too high, or the record still missing, and did not say so. It is now noted in the service log, as for other damaged rows.
