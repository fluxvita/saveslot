---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

`saveslot <command> --help` prints that command's own usage lines and the options, instead of every command; `saveslot --help` still prints them all, and now lists the `server …` commands too. `saveslot config set` of a key this version does not use (such as `http.loopback`) says it cannot be set and names the keys that can, instead of telling you to remove it from the file; `saveslot config --help` names every key `config set` takes, now including `upgrade.backup` and `service.low_memory`.
