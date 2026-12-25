---
"@fluxvita/saveslot-server": patch
---

`record_sql` cut at the result budget says to read the latest first with `ORDER BY` a time column `DESC`, not "the date", which a table may not have.
