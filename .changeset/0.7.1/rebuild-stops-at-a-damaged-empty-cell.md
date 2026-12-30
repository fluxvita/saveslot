---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

After a required field was made optional, changing the table again could pass over a damaged entry of the version history without a word, when the last thing to touch the row was a deletion that changed only where its values come from, or a repair of its values. The change of the table now stops there, as it does for other rows, and the table stays as it was. A deletion that touches such a row and changes nothing of it stops there too, and deletes nothing.
