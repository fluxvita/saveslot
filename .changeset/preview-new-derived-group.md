---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Confirming a privacy deletion is no longer refused with `preview_outdated` when nothing has changed since the preview. It happened when the deletion moved a row into a group of a derived table that did not exist yet. A deletion previewed before the upgrade and confirmed after it may have to be previewed once more.
