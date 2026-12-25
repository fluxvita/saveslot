---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Server mode with more than one process: when removing a slot and a read of the same slot wait for each other, and PostgreSQL ends one of them for the deadlock, that call is now answered `unavailable` (`busy`, try again after 1 second) instead of `internal`. Nothing was changed by it, and sending it again works. A whole slot's deletion that falls due and is ended this way stays pending and is tried again. The service log has a new event for such a call, `deadlock`.
