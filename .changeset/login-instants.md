---
"@fluxvita/saveslot": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-service": minor
---

Server mode: a login now records when it was established and when the person last signed in, for the operations that will ask for a fresh sign-in; nothing asks for one yet. An identity assertion may carry `auth_time`, the person's last interactive sign-in in whole seconds; an assertion whose `auth_time` is not whole seconds, is negative or is later than its `iat` is refused. The control database is upgraded in place (remote authorization 5 to 6, local accounts 1 to 2, external login 3 to 4): stop every process first. No row is deleted, and nobody signs in again.
