---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-store-postgres": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting a whole tenant in server mode:

- It drops nothing on a server the deployment no longer uses. With the instance moved to another server and the former one still up, a round that reached the former one again dropped the databases there and recorded the deletion as done, the copy in use left. It now waits with `other_server`.
- A cell that stops answering while a deletion is checked no longer holds the control database's connection until TCP gives up: the wait is a few seconds, and the next round tries again.
- The scratch database of a replay comparison under the tenant's own name is always among those dropped.
