---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
---

Server mode: an Artifact is shared with people by their email address, in one step in the web viewer, and they see it once they open its link signed in with that address; nothing is accepted or confirmed elsewhere any more. This needs a sign-in service that verifies addresses, and `SAVESLOT_TRUST_VERIFIED_EMAIL=on`. Shares made before stay as they are; an invitation still open is withdrawn by the upgrade, and an operation that still waits for a confirmation can only be declined.
