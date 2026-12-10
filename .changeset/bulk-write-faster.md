---
"@fluxvita/saveslot-kernel": patch
---

Bulk writes are faster. A write inserts the log's rows and each change's rows in one statement a batch instead of one a row. It applies the rows it creates without reading them, and reads its receipt's versions and the premises in force once instead of once a row. In local mode, a 1,000-row write sends 7 statements a row instead of 58 and takes 1.63 ms a row instead of 5.41; importing 31,356 rows takes 56 s instead of 166 s. What a write records and answers is unchanged.
