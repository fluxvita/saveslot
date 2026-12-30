---
"@fluxvita/saveslot": patch
---

An export imports again, and a log replays, where `saveslot verify --repair` put values right in a table one of whose required fields was made optional, and the write that gave that field was deleted after the repair. A file exported by a version that could not import it imports as well.
