---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-client": patch
"@fluxvita/saveslot": patch
---

`saveslot verify --covered` lists the periods where a deletion let a value chosen in a conflict stand over another value that was written, also for deletions carried out long ago. Versions up to 0.7.1 could do so on days where the later value should have stayed. None of the periods is wrong for being listed: each gives both values, and you decide. Where it is certain that the deletion covered the other value, the command that writes it again is given too. Once a deletion was carried out that can no longer be told; those periods are listed apart, without a command. `saveslot verify` by itself mentions only periods that are certain, which are those of deletions still in their grace period: if you deleted something earlier, run it with `--covered` once. Nothing is changed.
