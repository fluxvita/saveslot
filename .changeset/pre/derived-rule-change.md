---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot": minor
---

On a slot with data, a schema draft may now change a derived table's rule or fields, its group key and a cached table made computed at read time or back included (`change_rule`, to be confirmed). Confirmed, the switch fills the table under the new rule; a group whose key it had before keeps its partition, so read records of that group still match. A field a derived rule reads, changed on a table never written, recompiles the rule and refills its table in the switch. Still `not_in_this_version`: the unit or precision of a field a rule reads changed on a table written, and a base table a rule reads made derived.
