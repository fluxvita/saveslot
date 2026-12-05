---
"@fluxvita/saveslot-kernel": minor
---

A replay from an empty storage after deletions are carried out gives the same tables in shapes it stopped on before: a write-back or a correction whose own blocks a later tombstone cleared, a deletion that lists only blocks an earlier one lists, a deletion confirmed before another one whose tombstone cleared what it reads, and a replay in batches. An item a deletion restates as having no value (`no_value` or `uncovered`) no longer keeps the value sources it was written with in the source table, live as well: `sources` no longer lists such a source as having produced it. Opening a store of format 5 whose deletions restated items so writes those items' source rows the same way in the step to format 6, leaving every other row as it is.
