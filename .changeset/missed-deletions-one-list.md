---
"@fluxvita/saveslot-kernel": patch
---

A write refused because it missed deletions (`not_in_this_version`, `reason` `not_implemented`, 07-scope-v1 §3.4) now names the same deletions in `deletions` in every case of the refusal: every deletion with a confirmation or a cancellation after the version seen whose per-row results list the row, a deletion that changed no value included, by operation number. One case used to name only the deletions that changed the row, and another only the deletion of the one event whose change could no longer be told.
