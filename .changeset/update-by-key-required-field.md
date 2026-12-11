---
"@fluxvita/saveslot-kernel": patch
---

An `update` or `correct` by `external_key` that creates the row (no row holds the key) and leaves out a required field is now refused as an `insert` leaving it out is: `validation_failed` with a `required_missing` detail naming the op, the table and the field, nothing recorded. It was answered with `internal`. Hitting a row that holds the key, the op is an update and need not give the field, as before.
