---
"@fluxvita/saveslot-kernel": patch
---

Reading the past during a deletion's grace period withholds what a deleted revoke left behind also where the revoke was written back: by resolving a conflict, by being confirmed, or by undoing a later change to whether the row exists there. Before, a field the revoke had emptied was still shown without a value over its dates, and could still be cut at them.
