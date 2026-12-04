---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

An export taken with `include_pending_deletion` while a privacy deletion is pending now imports into an empty tenant: the deletion stays pending with its due time, and the import rebuilds its entry in the deletion registry from the log. It stopped with an internal error. An export that holds pending content as placeholders (the default) is still refused, now as `import_rejected` (`replay_failed`) at the deletion, until the import adds their tombstones.
