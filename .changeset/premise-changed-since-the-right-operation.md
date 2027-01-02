---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

After a deletion is cancelled, a premise declared during its grace period names the right operation as the one it is changed since. It could name another deletion, still in effect, that changed nothing of the row once the cancelled one is left out, or only another field of it. That the premise is changed, and why, was right. 0.7.2 and earlier do not have this mistake.
