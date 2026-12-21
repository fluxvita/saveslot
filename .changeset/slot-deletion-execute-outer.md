---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

The outer layer of carrying out a whole slot's deletion, behind the switch that keeps whole-slot deletion out of this version: `saveslot slot delete <slot>` shows the slot's deletion preview and asks for the slot's name to confirm it, `--now` with no grace period (`immediate`), `--preview` for the preview and its handle only; `saveslot deletion apply <dc_…>` asks for the slot's name for a whole slot's handle and takes `--now`; the receipt says whether it was deleted and executed, or confirmed with its execution left to due execution. The local service gives the deletions overdue for physical erasure in `/health`, read in the service process after each due-time run, and `saveslot status` and `saveslot doctor` show them, each its kind, its ID, its due time and how long past it. In this version these answer `not_in_this_version` or are not shown, as before.
