---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-skills": patch
---

A new slot's time zone is the user's local one as the agent's environment gives it. `slot_create`'s `document` note and the skills now tell the agent to use the local time zone (or current local time) its environment gives it, and to ask the user only when it has none; it is still not taken from the language, and a server's clock (often UTC) is not the user's time zone. Before, the agent asked whenever it was not told, and was not to take the time zone from its own computer. The kernel is unchanged: `timezone` is still required, and a document without one is still refused as `timezone_unknown`.
