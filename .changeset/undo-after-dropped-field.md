---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-web": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

After a schema change dropped a field, a write that had given it a value could not be undone: the undo failed with `internal`, and nothing was written. Going back to the state before a conflict about a whole record (`take_previous`), and confirming an undo that was waiting when the field was dropped, failed the same way, and the details of such an item could not be opened. The other fields are now written back, and the ones left out are named in a new optional member, `dropped_fields`, of the receipt, the item's details and the decision's receipt. A write whose only changes were on fields dropped since is refused as `undo_target`, with the reason and the fields. Undos that failed before can be sent again.
