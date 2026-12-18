---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot": minor
---

A new read operation, `activity`, tells which operations happened after a position, by whom and touching which tables, without reading any row or value: its `feed` mode reads on from a position that never expires (`{seq, restore_count}`), and its `tables` mode lists which tables of one slot changed after a position. A connection sees only the slots in its range and its own range changes; a whole slot's deletion and a removed slot show as the contract says. It needs `saveslot.read` and is not recorded in the read records. `catalog` at the list level now says who the caller is (`caller`), and `connections.list` gives each connection's `last_activity_at`, the moment it last called `activity`. The storage format goes to 8: a store is upgraded in place when it is opened, filling the new tables from the log. Waiting for new operations (`wait_ms` above 0) and the HTTP endpoints come later.
