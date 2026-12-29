---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
---

The storage no longer keeps the column `base_sources.corroboration_ends`: nothing read it, and it came back empty after a deletion was cancelled. The upgrade to storage format 9 drops it. No value changes. In server mode, stop every process of the previous version before upgrading to this release.
