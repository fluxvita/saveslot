---
"@fluxvita/saveslot-kernel": patch
---

On the write side, a deletion confirmation or cancellation counts as a change of a row or entity only where its results list the row with an outcome other than `sources_changed`. A `ver` read before a deletion that only swapped a value's giver (another source corroborated the same value), or only restated it as it was, is now the current version: the write is judged as one that saw the current state, recorded with `ver.current`, and no longer refused as `not_in_this_version` (`not_implemented`). A deletion with any other outcome counts as before: a `ver` read before it is not current, and a write with it is still refused until the row is read again. Reads keep giving the deletion's operation as the row's `ver` wherever it opened or closed a cell.
