---
"@fluxvita/saveslot-kernel": patch
---

A draft changing several fields of a table never written, each read by a derived rule, reports a rule that no longer compiles at the key that changed a field that rule reads, instead of at the first changed field of the table.
