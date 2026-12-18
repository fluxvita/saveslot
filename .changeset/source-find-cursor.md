---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot source find` now ends a page that has another after it with `next page: the same command with --cursor <handle>`, as the other list commands do. It used to say only "(more on the next page)", so the next page could not be fetched without `--json`.
