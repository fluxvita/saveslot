---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A deletion no longer lists a high-impact write's entries because of a write that merely ends on the same day. The stretches a write awaiting confirmation would overwrite named, at an end that is not the write's edge, every write giving a stop point there: another field's ending on the same date, or an earlier write long covered on the field. Deleting such a write cleared the entry, for good on a closed item, though nothing in it came from that write. The ends are now worked out by what lies beyond them, by the rule removal entries use. Entries written by earlier releases are still listed that way.
