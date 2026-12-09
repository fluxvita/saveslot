---
"@fluxvita/saveslot-server": minor
---

`saveslot_schema_draft`, the `instructions` paragraph on creating a slot and the line for a user with no slots now say what counts as the user's agreement to a new slot: an empty slot they ask for outright, and a template they picked and saw the tables of where they picked it, are created at once, and the user is told what was created. A draft the agent wrote, a template it chose or inferred, a template the user only named, and any change to an existing slot are shown first, as before. To make room, the slot list in `instructions` is at most 460 characters (was 660), so fewer slot names are listed before the count of the rest.
