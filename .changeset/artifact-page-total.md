---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-client": patch
"@fluxvita/saveslot-cli": patch
---

`artifact.get` gives `total`, the revisions the Artifact keeps, and `artifact.list` gives `total`, the Artifacts the caller lists, as every page's result does. `saveslot artifact delete` without `--yes` no longer fails before its question on a running service. The client refuses a `JsonText` with a lone surrogate, or for anything but `spec`; the command line refuses a Spec or patch file that is not well-formed UTF-8.
