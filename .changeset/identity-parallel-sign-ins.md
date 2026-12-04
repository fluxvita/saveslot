---
"@fluxvita/saveslot-service": patch
---

External login: two sign-ins begun in the same browser at once (two tabs, or two agents connecting) no longer break each other. Each sign-in's state is now bound by a cookie of its own, named for that state, so the one that returns last is no longer refused with 400 because the other one had replaced or cleared the cookie. A refusal clears only its own sign-in's cookie.
