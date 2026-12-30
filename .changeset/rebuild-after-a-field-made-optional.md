---
"@fluxvita/saveslot": patch
---

Where one of several required fields was made optional, an export could not be imported, nor a log replayed, once the table had been rebuilt (a unit or a type changed) and a write on days with an undone write was deleted. And such a rebuild did not take effect where the undone write had left days without a value. Both work now, and files exported by 0.7.0 import.
