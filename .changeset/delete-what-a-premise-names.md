---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A source can now be deleted when another write named one of the rows it gave as a premise, or when it gave the date of a premise; such a deletion was refused as a whole (`not_in_this_version`, `kind: "premise"`). The preview, the receipt and the receipt of a cancellation list the rows whose premises change (`premise_affected`). Those rows are not deleted: they carry "premise changed", and cancelling the deletion puts each mark back to what it would be without it. Where that can no longer be told, because another deletion has erased what it goes by or a schema change has dropped the field, the cancellation goes through all the same, and the row may be left marked as changed since the cancellation though its premise is as it was. The date of a premise the source gave is erased with it. Naming a row as a premise in the grace period no longer stops the deletion from being cancelled, so a write that only does so is not warned of it. A row whose premise named a field a schema change has since dropped keeps its "premise changed": a later write or deletion of the row it names could take it off. A premise declared after a deletion was cancelled is no longer marked as changed since that deletion, but since the change that still counts.
