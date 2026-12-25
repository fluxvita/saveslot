---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

An idle connection is now kept for 80 seconds instead of 5, by the server and by the local service. A request sent on a reused connection was lost with a connection reset when the process had been held up for more than 5 seconds, and could be when a proxy kept the connection for longer than saveslot did. The local service closes a connection answered while it stops at once, so stopping takes no longer. Set a proxy's own limit for idle connections to saveslot below 80 seconds.
