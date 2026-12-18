---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A deletion no longer lists blocks it has nothing to do with, and no longer misses blocks it must clear, after a cancellation made while another deletion was pending on the same row. Before, such a later deletion compared its own replay with blocks that cancellation gave, made with the other deletion in effect:
- carrying it out could erase the row's point-in-time history: `history` as of a moment before the deleted write returned no rows;
- in the mirror case it left blocks resting on what it deleted.

An awaiting item's proposal entries now name every contribution their value and interval ends come from, and a deletion lists them by that. Entries written by earlier versions name only the proposal itself: a deletion lists such an entry when any entry ever given for its item rests on what it deletes, including entries given under a deletion that was later cancelled. Before, an entry an earlier deletion had refreshed could keep a deleted value or interval end readable after the deletion was carried out.

Current values were not affected.

What this release cannot undo:
- **Deletions already carried out.** Their effects stay: point-in-time history they erased stays erased, and content they left in an item's entries stays in the log.
- **Deletions confirmed before this release.** A deletion confirmed in the 24 hours before the upgrade, on a row that had a cancellation while another deletion was pending, keeps the list of positions its confirmation recorded. To get the new list, cancel it and confirm it again. That restarts its 24-hour grace period, and its content is readable in between. The cancellation can be refused, and the recorded list is then carried out, when:
  - another deletion on the row was carried out;
  - the row was written or decided on during the grace period;
  - the grace period is over.
