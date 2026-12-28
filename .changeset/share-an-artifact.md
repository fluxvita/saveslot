---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

In server mode, you can share one Artifact with another account of the same deployment. `saveslot artifact share` shows which columns that account would see and gives an invitation link, once. When the person has accepted it, `saveslot artifact share-confirm` shows who it is, with a short code to compare with theirs, and shares it. They see live results and never the SQL, the slot or any other Artifact. `saveslot artifact shares` lists what is shared, and `saveslot artifact unshare` ends it at once.

- A share is paused when what it covers changes: a query, a parameter, a bound column, or the definition of a table it reads. `share-confirm` shows the change, with the SQL before and after, and resumes it.
- One asked for in the web viewer or in the deployer's front end waits until you confirm it on the confirmation page or with `saveslot approve`.
- What the other account views is in your read records, marked with the share. It does not count as read by you.
- The preview and the receipt of a deletion say with how many accounts an Artifact that reads the slot is shared.

The operations are `artifact.share_invite`, `artifact.shares`, `artifact.share_confirm`, `artifact.unshare`, `shared.list` and `shared.evaluate`, for user sessions and web sessions only: a connection cannot share. In local mode they answer `not_in_this_version`. The web viewer has no page for them yet.
