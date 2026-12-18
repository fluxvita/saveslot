---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Carrying out a deletion no longer leaves the deleted write's dates in an awaiting item's impact. Where a revoke or an undo would remove another principal's values, the item lists the stretches it would take away; a stretch cut by another write ended or started at that write's dates, and only the stretch's own writer was recorded as its source. Deleting the cutting write left those dates readable in the item's entries and in exports, though the item's details and the rows were clean.

The same held for an awaiting undo's range (`scope_valid`) where a later write stopped its write-back.

These entries and ranges now record every contribution their ends come from. A deletion also lists those written by earlier versions (0.4.0 to the 0.5.0 release candidates) when it takes away or restates the contribution one of their ends came from, worked out from the log, not from dates that match. An undo's gaps are now listed as one stretch where adjacent pieces are, as its values are.

Deletions already carried out are not undone: dates they left in these entries stay in the log. An open item whose entries are judged again after the upgrade may be refreshed once, as its entries now carry more sources.
