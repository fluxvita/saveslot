---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A source can now be deleted when another write named one of the rows it gave as a premise, or when it gave the date of a premise; such a deletion was refused as a whole (`not_in_this_version`, `kind: "premise"`). The preview, the receipt and the receipt of a cancellation list the rows whose premises change (`premise_affected`). Those rows are not deleted: they carry "premise changed", and cancelling the deletion puts each mark back to what it would be without it. The date of a premise the source gave is erased with it. Naming a row as a premise in the grace period no longer stops the deletion from being cancelled, so a write that only does so is not warned of it. A cancellation is still refused with `kind: "premise"` where what the premise would be cannot be told for certain: the row's records cannot be replayed, a deletion carried out since erased the values needed, a schema change since rounded the declared field, changed its unit or dropped a field of a row declared whole, whether or not a value changed by it, and a deletion carried out has touched the row, or a schema change dropped the declared field or table after the row was also written or deleted from otherwise. A premise declared after a deletion was cancelled is no longer marked as changed since that deletion, but since the change that still counts.
