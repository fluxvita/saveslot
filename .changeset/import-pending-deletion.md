---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

An export taken with `include_pending_deletion` while a privacy deletion is pending now imports into an empty tenant: the deletion stays pending with its due time, the import rebuilds its entry in the deletion registry from the log, and the import's result counts it under `pending_deletions.carried`. It stopped with an internal error. A file that holds pending content as placeholders (the default export) is still refused, now as `import_rejected` (`replay_failed`) at the deletion, until the import adds their tombstones; which content is a placeholder is read from the file's blocks, whatever its manifest says.
