---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A read of many rows records the versions it read with one statement per 1000 rows, no longer one per row. A query of 50 rows sends 51 statements to the database as one, so it is answered sooner when the database is not close by. What is recorded is the same.
