---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

On the fixed client profile, `saveslot_write` asks for none of the user's words: instead of `evidence` it takes an optional `source` of at most 80 characters, recorded as the agent's note, and its ops have no `premises` or `evidence_refs`. `saveslot_catalog`'s `schema` level is called `document` there, and `saveslot_sql`'s description starts with its dialect and bounds. Other connections are unchanged.
