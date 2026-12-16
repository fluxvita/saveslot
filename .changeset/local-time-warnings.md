---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

Two warnings say how a local time without an offset was read when its zone's clock skips it or shows it twice: `local_time_shifted` (taken later by the length of the gap) and `local_time_ambiguous` (the earlier taken), each with `from`, the text as written, and `to`, the value taken. They are given for a `zoned_datetime` value written with a zone name only or with neither zone nor offset, for a write's time points (`valid_from`, `valid_to`, a premise's `valid_at` and `valid_during`), and for a query's time points and comparison values; on a table with day granularity a skipped time is said only when the shift moves it to another day. The rule itself is unchanged, and a time written with an offset gives neither. Over MCP and in the CLI each is a line of its own.
