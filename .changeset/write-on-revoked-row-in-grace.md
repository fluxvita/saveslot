---
"@fluxvita/saveslot-kernel": patch
---

A write to a row or entity that no write creates any longer, because the writes that created it were deleted, while other items of it remain (a revoke, a candidate), is now judged as usual, whether those deletions are pending or carried out. It was refused as `not_found`. `not_found` stays for a row or entity that exists without the pending deletions but not with them (naming them), and for one of which no item remains.

- Such a write in the grace period is an operation on the row after the deletion: cancelling that deletion afterwards is refused as `not_implemented` (kind `ops_after_deletion`), where before the write was refused and the cancellation went through.
- Where a deletion already carried out cleared blocks of such a row that judging it reads, this version cannot decode it: the write is refused as `not_implemented` (kind `executed_deletion_on_row`), nothing written. While the deletion is pending, the refusal decoding gives is passed on as it is.
- After a deletion is carried out, the end c of each stretch it erased counts as a version of the row, also where no cell of the row is left at c, so a `ver` of c gets the same answer before and after the execution.
