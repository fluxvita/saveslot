---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot": minor
---

A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. Changing a derived table's rule or fields on such a slot is still not provided.
