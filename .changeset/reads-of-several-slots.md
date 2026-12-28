---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

The `slot` filter of `reads.list`, which the web viewer's page of reads uses, now finds the lists of items to confirm, and the lists and searches of sources, that were made over several slots at once: such a read records which slots it looked in, and is listed under each. A search of sources gives excerpts of what was said, so until now "who read this slot" was not fully answered. When a slot is deleted whole, it is taken out of these records too.

Reads of this kind made before the upgrade did not record their slots, and cannot be completed: they are listed without the filter only.
