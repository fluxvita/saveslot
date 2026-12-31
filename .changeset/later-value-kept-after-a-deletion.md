---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

On a table with periods of time, deleting a source could replace a value written later with an older one: where a value had been accepted from a conflict, another had been written over part of its period, and the deleted source gave the day the accepted value stopped at. If a write still there had stated that day too, but another write had cut it in two, the day was not seen, and the accepted value ran on over the later one. The accepted value now stops there. A deletion confirmed by an earlier version keeps the result it gave. While it can still be cancelled, cancelling brings the later value back; otherwise write the value again for that period. `saveslot verify` does not report it, since the log and the tables agree.
