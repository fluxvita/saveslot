---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-client": patch
"@fluxvita/saveslot": patch
---

`saveslot verify --covered` lists the periods where a deletion let a value chosen in a conflict stand over another value that was written, also for deletions carried out long ago. Versions up to 0.7.1 could do so on days where the later value should have stayed. None of the periods is wrong for being listed: each gives both values and the command that writes the other one again, and you decide. Once a deletion was carried out, it can no longer be told for some days whether they read so before; those are listed apart. `saveslot verify` by itself mentions only periods that are certain, which are those of deletions still in their grace period: if you deleted something earlier, run it with `--covered` once. Nothing is changed.
