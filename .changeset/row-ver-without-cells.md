---
"@fluxvita/saveslot-kernel": patch
---

A row whose cells give no version (only cells a schema switch's constant opened), changed by a deletion confirmation or cancellation, now has that operation as its `ver` in `query`'s rows, in a read at a moment and on a deletion's side, as it has in `history` and in a write's receipt. These paths gave it no `ver` (a `query` refused it as having no version). No operation in this version makes such a row: a deletion is refused on a row holding a schema constant or written before a switch that rebuilt its table.
