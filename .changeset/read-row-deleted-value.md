---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

A row read by `history_as_of` or `record_read` (`saveslot history as-of`, `saveslot record read`) keeps each value under its own column when a deletion left another of its values out. Before, the column line named the fields of the first row only and each row wrote the values it had one after the other, so a row marked partly deleted showed its remaining values one column to the left (a note read as the amount). The columns are now the fields of all the rows shown, in the order they first come, and a field a row does not give is written `(deleted)` in its place, outside the untrusted boundary; on a terminal and with `--untrusted-tags never`, where a value follows its field's name, `field (deleted)`. `--json` and the HTTP result are unchanged.
