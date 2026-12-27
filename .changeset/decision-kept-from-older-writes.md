---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting a source no longer lets an older value take the place of the one a person chose in a conflict. Before, where a value written before the choice had been given no end and stopped at the deleted write, the deletion let it run on over the days of the choice, and the chosen value, or the previous value put back, was lost there without being listed. Now the choice keeps its days, and the older value goes on after them. A value already lost to a deletion that was carried out does not come back.
