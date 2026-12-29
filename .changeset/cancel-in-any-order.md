---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": patch
---

A deletion can be cancelled while a later deletion of the same record is still in its grace period, in cases that were refused before (`not_in_this_version`, `kind: "items_restored"`). The conflict or confirmation the cancellation brings back shows what holds after the cancellation, and keeps it when the later deletion is carried out. One that stayed open all along is brought up to date as well: a competing value could keep an end date that a deletion since cancelled had given it. And where one write competed in several conflicts, cancelling a deletion no longer leaves empty confirmations open. Cancelling is still refused where it would have to open a new item (`cancellation_opens_item`).
