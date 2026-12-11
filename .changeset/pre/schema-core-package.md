---
"@fluxvita/saveslot-schema-core": patch
"@fluxvita/saveslot-kernel": patch
---

New internal package `@fluxvita/saveslot-schema-core`: reading schema documents and checking the values a write carries, moved out of the kernel so that a caller without the kernel and its storage can check by the same rules. The kernel imports them from there; nothing it accepts or refuses changes.
