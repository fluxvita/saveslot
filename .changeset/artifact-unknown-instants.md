---
"@fluxvita/saveslot-ui": patch
"@fluxvita/saveslot": patch
---

A time read from a `zoned_datetime` field is shown as a time in an Artifact's tables, cards, lists, timelines, boards and texts: in the time zone of the reader's device, with its year (`Dec 18, 2026, 14:59`). Before, these blocks showed its UTC text (`2026-12-18T06:59:04.000Z`), which reads as the local time. Hovering over it in a table or on a board gives it to the second, with the time zone. Dates are calendar days and do not change with the reader. The query's result is unchanged: the column's type is still `unknown`, and the zone the value was written with is not in it.
