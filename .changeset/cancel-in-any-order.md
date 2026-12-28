---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": patch
---

A deletion can be cancelled while a later deletion of the same record is still in its grace period, in cases that were refused before (`not_in_this_version`, `kind: "items_restored"`). The conflict or confirmation the cancellation brings back shows what it would have shown if the cancelled deletion had never been confirmed, and keeps it when the later deletion is carried out. Cancelling is still refused where it would have to open a new item (`cancellation_opens_item`).
