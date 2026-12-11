---
"@fluxvita/saveslot-kernel": patch
---

Whether a pending item once held `other_writer` (only a user session may confirm it) is recorded on the item: an `item.refreshed` with `target.other_writer` sets `pending_items.other_writer`, which nothing clears, and writes and resolution requests read it there instead of from the row's item events. A replay from empty gives the same column. A deletion's replay still reads the log, as of each moment it replays.
