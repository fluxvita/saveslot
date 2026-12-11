---
"@fluxvita/saveslot-server": patch
---

The `saveslot_write` description and its `ops` parameter no longer say that a request is all or nothing. They say what the specification defines: an error refuses the whole request, while the part of an op that becomes a conflict candidate or has to wait for confirmation is held back and everything else takes effect, the receipt giving each field's result. The description also says to read that receipt rather than send the op again, and that taking back what took effect is one `revert` per row or entity written, which does not settle the items left open. No change in behavior.
