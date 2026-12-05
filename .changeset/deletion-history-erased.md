---
"@fluxvita/saveslot-kernel": minor
---

A privacy deletion's preview and receipt list the rows that will lose a stretch of record history when it is carried out (`history_erased`, at most 50, with `history_erased_total` and the count per table in `history_erased_tables`): each row with the start of its stretch (`from`), and in the receipt its end (`to`, the receipt's `seq`). A row whose values are certain not to change, only its history going, is marked `values_unchanged`. The receipt of an idempotent replay gives the same rows and stretches without that mark, `rows` being in `omitted`.
