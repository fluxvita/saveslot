---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A log replays, and its export can be imported, after a source was deleted from a row that `saveslot verify --repair` had put right and a schema change had filled a constant into. The replay stopped at the repair, or gave the version table an empty version the store did not have. A log that stopped there replays now as it is. No released version makes such a log, as they refuse the deletion; 0.7.3 and earlier can still stop at one made by this version.
