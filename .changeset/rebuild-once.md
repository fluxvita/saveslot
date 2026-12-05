---
"@fluxvita/saveslot-kernel": patch
---

A migration that rebuilds a table builds it once: the rows are converted before the switch and the switch takes the built tables over, where it used to build them on trial, roll back and build them again. The tenant waits about half as long, and `impact.estimated_seconds` is about half what it was. A replay from empty builds the tables at the switch as before, by the same function, so the tables and the switch's checks are the same.
