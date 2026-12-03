---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

An event of a known type at a format version newer than this one knows now stops `apply` with `unknown_version`, as an unknown version string does, instead of `invalid`: it is a log a newer saveslot wrote, not a malformed one. `parseEvent` gives it as its own kind, and `headerCheck` tells the two apart for a header alone. An import refused as `unsupported_format` gives `kind` in its details: `newer_version` for a manifest, an event or a version string newer than this version knows, `unrecognized` otherwise.
