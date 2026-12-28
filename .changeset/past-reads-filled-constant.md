---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

On a row a schema change filled a constant `backfill` into, `history` with `as_of` or `changes`, and the later pages of a query, could show the field as empty where the constant was in effect, and `changes` could miss the fill or put it on a later write. They now give the constant. Nothing stored was wrong, and nothing has to be repaired.
