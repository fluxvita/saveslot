---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

`saveslot server tenant check-derived` tells the operator of a server in how many tenants a stored derived table is not what its rule gives, as an earlier version could leave one. It reads only and prints three numbers, with the IDs of the tenants it could not check and why; it goes one tenant at a time, with a pause and a time limit that can be set, and can be stopped and gone on with. Each user puts such a table right with `saveslot verify --repair`.
