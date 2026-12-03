---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": minor
---

A refresh retried within 60 seconds no longer ends the connection: presenting the previous refresh token again, while the new one is unused, gives the same new refresh token and a new access token instead of being taken as a replay. Two exchanges of one refresh token at once now both succeed with the same refresh token. Any other reuse is still a replay and revokes the connection. The new refresh token is derived from the old one with a key from the handle key file.
