---
"@fluxvita/saveslot-kernel": patch
---

A write made on an old version of an entity with many changes since is judged faster: the time no longer grows with the square of those changes. In server mode every tenant of the process waited meanwhile, also when a deletion on that entity was previewed, confirmed or cancelled. What such a write conflicts with is the same as before.
