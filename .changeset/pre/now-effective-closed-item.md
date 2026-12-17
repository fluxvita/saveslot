---
"@fluxvita/saveslot-kernel": patch
---

A deletion's preview and receipt list in `now_effective` a write the deletion puts in effect whose item was closed before for another reason than a deletion (a later write that read the item, `overwritten`), with `item_becomes` `"superseded"`; they used to leave it out. A confirmation sent again counts it in `now_effective_total`.
