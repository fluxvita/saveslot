---
"@fluxvita/saveslot-cli": patch
---

`saveslot skill install --skill` refuses a skill whose file list holds two paths that differ only in case or Unicode normalization, which would be one file on a file system that ignores them (the macOS default), and says so.
