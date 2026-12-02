---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": patch
---

The control database's four groups of tables (the control plane's, the authorization server's, the local accounts' and the external login's) are now checked and upgraded the same way: only `saveslot server start` and `saveslot server init`, holding the server lock alone, upgrade an older format, every group in a fixed order once all of them have been read. Any other command, and either of those while another server runs, refuses an older format with exit code 5, names the group, and changes nothing; `saveslot server user …` and `saveslot server restore` now check all four groups first. The upgrade's log entries carry the group (`tables`), and a step's counts. No group's format changes here.
