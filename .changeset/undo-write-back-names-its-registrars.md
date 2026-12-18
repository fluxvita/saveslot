---
"@fluxvita/saveslot-kernel": patch
---

Carrying out a deletion no longer leaves a deleted write's dates in an undo's own write-back. Where a revoke covering the undone write had been undone around a write that filled part of its gap, the undo's write-back stopped and started again at that write's dates, but recorded only the covering revoke as what it rested on. Deleting the filling write left its dates readable in the undo's write-back, in the log and in exports. A revert's write-back now also records the write-backs of the revert that bound the covering write's reach, and a deletion lists such write-backs written by earlier versions (0.4.0 to 0.5.0) by the same rule, worked out from the log.

On a log an earlier version wrote, the first deletion that touches such a row restates those write-backs once, since their sources now name more contributions: its receipt lists more restated items and positions, and an open undo on that row is refreshed once, with the same values.
