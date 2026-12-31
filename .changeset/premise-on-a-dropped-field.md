---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A row whose premise named a field that a schema change has since dropped keeps its "premise changed". A later write or deletion of the row it names could take the mark off, as only the fields still there were compared. Marks that 0.7.2 and earlier took off are not put back.
