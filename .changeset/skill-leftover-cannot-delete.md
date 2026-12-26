---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot skill install` and `uninstall` no longer fail when a temporary skill directory a crashed run left cannot be deleted (another user's, say): it is left, and the next run tries again.
