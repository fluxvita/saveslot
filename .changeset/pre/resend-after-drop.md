---
"@fluxvita/saveslot-kernel": patch
---

A write sent again with the same `request_id` after a schema switch dropped a table it wrote is replayed with its first receipt, instead of being refused with `schema_incompatible`. The dropped table is judged visible by its table ID, as before the drop: a scoped range that does not list it still does not get the receipt.
