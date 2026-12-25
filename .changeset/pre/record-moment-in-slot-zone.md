---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

A moment of record time written without an offset (`2026-11-03T21:05:00`) is now read in the slot's time zone, as writes read one, with a `timezone_assumed` notice: in `history`'s `as_of`, `since` and `until` (`history_as_of`, `history_changes` over MCP; `saveslot history` on the CLI), and in `sources`' `from` and `to` when `slot` is given (`source_find`, `saveslot source find`). Before, such a moment was refused as `malformed`. `sources` without `slot` has no time zone to read it in and still refuses it.
