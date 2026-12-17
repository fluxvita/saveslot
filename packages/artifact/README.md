# @fluxvita/saveslot-artifact

**Internal package of saveslot.** It is published only because `@fluxvita/saveslot` depends on it, at the same
version. Its interface is not promised to be stable on its own and may change in any release. To use saveslot,
install `@fluxvita/saveslot`.

The Artifact Spec (`docs/spec/12-artifacts/`): its structure, defined once with Zod; the block catalog, with
each block's JSON Schema and a minimal example exported from that definition; and the checks a Spec passes
before anything runs (the structure and the references, steps 1 and 2 of the validation), the JSON Patch
subset that changes one, and the save-time warnings that need no query result. Pure functions and types; no
kernel, no storage, no restricted SQL.
