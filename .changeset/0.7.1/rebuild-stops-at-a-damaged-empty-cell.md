---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

After a required field was made optional, changing the table again could pass over a damaged entry of the version history without a word, when the last thing to touch the row was a deletion that changed only where its values come from, or a repair of its values. The change of the table now stops there, as it does for other rows, and the table stays as it was. A deletion that touches such a row and changes nothing of it stops there too, and deletes nothing. Two ways out: write to that row again, if no deletion of something on it is waiting to be carried out (after such a write the deletion can no longer be cancelled); or export the data and import it.
