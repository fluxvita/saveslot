---
"@fluxvita/saveslot-kernel": patch
---

A write to a row or entity that no write creates any longer, because the writes that created it were deleted, while other items of it remain (a revoke, a candidate), is now judged as usual, whether those deletions are pending or carried out. It was refused as `not_found`. `not_found` stays for a row or entity that exists without the pending deletions but not with them (naming them), and for one of which no item remains. Where a deletion carried out cleared blocks of such a row, this version cannot decode it, and the write is refused as `not_in_this_version` (kind `executed_deletion_on_row`), nothing written.
