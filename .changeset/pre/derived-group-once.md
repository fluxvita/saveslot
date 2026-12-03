---
"@fluxvita/saveslot-kernel": patch
---

A write that reaches a derived table recomputes each affected group once instead of twice: applying the derived writes takes the groups the write just recomputed in the same transaction instead of reading the base table again. On a minute-level table of about 500,000 rows with a daily and a monthly derived table, a single-row write took about 232 ms and takes about 141 ms. Results are unchanged; a replay still recomputes every group.
