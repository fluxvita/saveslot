---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot": minor
---

`saveslot activity list` and `saveslot activity tables <slot>` read `activity` from the command line: the operations after a position (who, when, which tables), and which of a slot's tables changed after one. `activity list --follow` reads on as operations come, with long polls; with `--json` it writes one NDJSON line per entry, carrying the position to read on from after a break. A position a restore or an import invalidated ends it with exit code 3, and an error that can be retried is waited out. `saveslot connection list` shows when a connection last called `activity`. The client has `activity` and `activityTables`.
