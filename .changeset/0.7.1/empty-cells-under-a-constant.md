---
"@fluxvita/saveslot-kernel": patch
---

A log replayed from empty gives the same version table as the live storage in one more case: two deletions on a row a schema change filled a constant into, the first pending since before that change, the second changing nothing of the row, and the first carried out. Only the version mark differed, not the values read. No released version is affected: they refuse the second deletion.
