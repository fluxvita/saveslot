---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Carrying out a deletion no longer leaves the deleted write's dates in an awaiting item's impact. Where a revoke or an undo would remove another principal's values, the item lists the stretches it would take away; a stretch cut by another write ended or started at that write's dates, and only the stretch's own writer was recorded as its source. Deleting the cutting write left those dates readable in the item's entries and in exports, though the item's details and the rows were clean.

The same held for an awaiting undo's range (`scope_valid`) where a later write stopped its write-back.

These entries and ranges now record every contribution their ends come from. A deletion also lists those written by earlier versions (0.4.0 to the 0.5.0 release candidates) when it takes away or restates the contribution one of their ends came from, worked out from the log, not from dates that match. An undo's gaps are now listed as one stretch where adjacent pieces are, as its values are; an item's `impact.filled_gaps` now name their `field`, one per field and stretch, and the agent's and the command line's item views name the field on each gap line.

Deletions already carried out are not undone: dates they left in these entries stay in the log.

After the upgrade, an open revoke or undo awaiting confirmation may be refreshed once, the next time it is judged again (a write to its row): its entries now name more sources, and an undo's gaps are merged. Every open revoke of another principal's values is refreshed this way, since its entries now name the revoke at its range's ends; an undo whose stretches nothing cut is not. A confirmation obtained before that refresh, the confirmation page included, is answered with `confirmation_mismatch`: look at the item again and confirm it.
