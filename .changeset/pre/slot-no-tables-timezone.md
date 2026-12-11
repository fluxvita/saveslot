---
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-server": minor
---

A schema document may leave `timezone` out: the time zone is then unknown and `schema_draft` refuses it with `validation_failed` / `timezone_unknown`, so a caller that knows the person's zone can fill it in and submit again (before, a missing key was `invalid_argument`). A slot may also start with no tables and have them added later; a slot with derived tables still needs a base table. The `saveslot_schema_draft` parameter text says so.
