---
"@fluxvita/saveslot-web": patch
---

The deletion dialog now gives every reason a source cannot be deleted in this version because of a premise: a record it produced is referenced as a premise by another record, or declared one itself, or the date of a premise came from the source. It named only the first, which was wrong for the other two.
