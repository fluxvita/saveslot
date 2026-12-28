---
"@fluxvita/saveslot-kernel": patch
---

Reading the past during a deletion's grace period withholds what a deleted revoke left behind also where the revoke was written back: by resolving a conflict, by being confirmed, or by undoing the write that had filled its dates. Before, a field the revoke had emptied was still shown without a value over its dates, and could still be cut at them.
