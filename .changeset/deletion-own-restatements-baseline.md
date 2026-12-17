---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A deletion no longer lists blocks it has nothing to do with after a cancellation made while another deletion was pending on the same row. Before, such a later deletion took that cancellation's restatements for its own, listed blocks of other writes and deletion events, and carrying it out erased the row's point-in-time history back to them: `history` as of a moment before the deleted write returned no rows. Current values were not affected. Deletions already carried out are not undone; a deletion confirmed before this release keeps the list its confirmation recorded, so cancel it and confirm it again before it is carried out to get the right list.
