---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting what was said now also removes the dates it gave from three more places in the log and in exports: the values a write recorded as overwritten when it was sent with `acknowledge`, and what an open or closed item says is in effect now, was before, and would be changed. Before, such a date could stay there after the deletion was carried out, without the words or the value. A deletion made from this version on also covers what earlier versions wrote. One confirmed before the upgrade and not yet carried out still removes only what it listed then, so such a date can stay; what a deletion already carried out left behind is not removed.

Upgrading does not refresh any item. An open item whose entries now name more of the writes their dates came from is refreshed once, the next time its row is written to or a deletion touches it, even though what it shows is the same. A confirmation prepared before that refresh is then refused as changed and has to be asked for again, once.
