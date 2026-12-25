---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

The request handlers now read a request's path and query the way the listener reads its target. A path that begins `//` stays a path, and what follows it is never read as a host. On the local socket, a request such as `//anything/v1/catalog` used to be served as `/v1/catalog`; it is now not found, as it already was on the HTTP listeners.
