---
"@fluxvita/saveslot": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

A web session may now ask to issue a connection, widen a connection's slot range, change a slot's policy and export. None of them is carried out for the page: the server records the operation with its parameters and answers 403 `reverification_required`, and the person confirms that record on the command line with `saveslot approve`, in local mode and in server mode. The result (a token, the exported file) goes to the command line and never to the page. One not confirmed within 10 minutes expires, and signing out of the viewer voids what that session asked for. In server mode the control database gets the table `pending_operations`, in the same upgrade of remote authorization 5 to 6 as the sign-in instants. `saveslot server web revoke-all` also voids every operation that waits, and says how many.
