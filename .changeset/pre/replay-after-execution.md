---
"@fluxvita/saveslot-kernel": patch
---

A tenant whose privacy deletion has been carried out replays from empty, and its export imports, also where the deletion took away or restated an item the row's other fields rested on (for one, the existence a `take_candidate` write-back restored over a revoke). In such a replay, the item a cleared block gave is absent before the deletion's confirmation, and what the row rested on it for may be taken over after it by another item; the confirmation still checked the row before against the row after, and `apply` stopped (`inconsistent`), so the import was refused with `import_rejected` (`replay_failed`). A row with a contribution block cleared ahead, or held as an import's placeholder, is now checked against the stretches, gaps and outcome the confirmation recorded only, as a row with an earlier restatement cleared ahead already was; the tables it settles to are the live ones. An export taken while a deletion is pending imports the same way.
