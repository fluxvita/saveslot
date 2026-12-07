---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-schema-core": patch
---

The unit vocabulary `units@1` (`unitOf`, `unitCodes`, `defaultScale`, `unitCandidates`, `CURRENCY_MINOR_UNITS`) is in `@fluxvita/saveslot-contract-core`, so that the linked provider's conformance kit checks a quantity's unit against the same list as the kernel. `@fluxvita/saveslot-schema-core` still exports the same names.
