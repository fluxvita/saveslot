---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a privacy deletion is refused as `not_in_this_version` (kind `items_restored`), with nothing written, when it would put an item back open while another pending deletion lists one of the entries that item uses: a candidate, a previous or current value, or its impact. Carried out, that other deletion would clear the entry and leave the open item without it. Cancelling the other deletion first lets this cancellation go through.
