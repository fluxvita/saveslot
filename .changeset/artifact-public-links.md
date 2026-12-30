---
"@fluxvita/saveslot-artifact": patch
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
---

The server keeps one link for each Artifact, and its owner can make the Artifact public and stop. New operations: `artifact.link`, `artifact.reset_link`, `artifact.publish` (all three from the web viewer only; another user session is answered `insufficient_scope` with `required_scope: "web_session"` and the address of the sharing dialog) and `artifact.unpublish`. `artifact.shares` also gives the link, who can open it and how the public one stands.
