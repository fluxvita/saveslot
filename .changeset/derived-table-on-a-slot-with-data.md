---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot": minor
---

A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
