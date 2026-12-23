---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

Agents write `aliases` right the first time, and link only the tables of a source they need. `slot_create`'s description and the built-in guide `slot-document` say that `aliases` goes on tables and fields only, and show its shape, one list of strings for every language (`["runs", "跑步"]`), and a document whose `aliases` is not such a list is refused with that shape and the rules on its values, on MCP and on the command line alike; `aliases` on the slot itself, which takes none, is refused saying so. Over MCP these lines, and those on a derived table's rule, now show for a real call, whose parameter starts with `document/`. The instructions' "Connected sources" line links only the tables the goal needs from a source that fits a slot, more when asked, instead of the whole source; `channel_tables` says only that an entry per table in `slot_change` adds it; and `slot_change`'s precondition says plainly that a draft only adding linked tables is submitted and the user told after.
