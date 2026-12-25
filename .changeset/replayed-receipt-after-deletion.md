---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A write sent again after a deletion took some of what its receipt referred to (another write's start its interval stopped at, the value its candidate was compared with, the old value an undo wrote back) is answered with its receipt, no longer with `internal`. Each part of a replayed receipt is as the first gave it, or is left out and `omitted` lists `deleted_content`: a stretch written back no longer disappears unsaid, `filled` and `next_change` are not worked out on what the deletion left, and `ver` is never another version. So in a replay that lists `deleted_content`, keys the types have as required (`item`, `effective`, `current_ver`, `previous`, `impact`, and `valid` on a state table's parts) may be absent, and so may a whole part of a field, or every one: check that a key is there before reading it (`part.valid.valid_from`, `part.previous.seq`). The list may also be there when nothing was left out. No exported type changes. `deleted_content` without `original_deleted` means the write itself still stands.
