---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A row no longer stops accepting changes for good after a deletion on it. When a deletion, or cancelling one, gave the row's conflict its candidates again (a deletion cancelled on a row whose conflict has two or more candidates; on a state table, the words deleted that set the end of a candidate's interval), or when a deletion left a write on the row awaiting confirmation in an item of its own, every later write to the row, decision on its pending item and revoke of it was refused with `not_in_this_version`. They are now judged as on any other row, and a row already in that state takes changes again after the upgrade, with nothing rewritten in its log.

A candidate taken after another had left its conflict is read back by its own index. Before, the next write to the row could be recorded in the log as the one that created it; the values were right.

A schema change that adds a required field with a constant for the existing rows now also goes through on a state table with such an entity; before, building the new version failed.
