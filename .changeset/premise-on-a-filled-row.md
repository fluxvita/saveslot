---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

On a row a schema change filled a constant `backfill` into, a write that declared premises, stated them again or cleared them was refused as an internal error (`the write could not be applied`) while the field still showed the constant. It now goes through. Nothing wrong was stored. With an earlier version, give that field a value of its own first, then declare the premises.
