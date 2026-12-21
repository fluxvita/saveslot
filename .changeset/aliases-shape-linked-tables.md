---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-skills": patch
---

Agents write `aliases` and linked tables right the first time. `slot_create`'s description and the built-in guide `slot-document` show the shape of `aliases`, one list of strings for every language (`["runs", "跑步"]`), and a document whose `aliases` is not such a list is refused with that shape and the rules on its values, on MCP and on the command line alike. `channel_tables` says to link only the tables the goal needs, more when asked, in one `slot_change` without asking, and to tell the user after; `slot_change`'s precondition says the same of a draft that only adds linked tables. The `fitness-log` skill adds only the tables the person's goals need, not every table a source offers.
