---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot": minor
---

A `sql` result column that is a declared field taken as it is now carries that field's display name, `columns[].label`, and so does an Artifact query's outcome: a plain reference under the field's own name, a column of `*`, or one passed out of a subquery or CTE unchanged. Expressions, aggregates, renamed columns, set operations, system columns and linked tables' fields have none.
