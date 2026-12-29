---
"@fluxvita/saveslot": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

In server mode, an operation a web session asked for can also be confirmed on a page of the service: the answer 403 `reverification_required` carries its address, `confirm_url`. The page shows what was recorded and what follows from it, and carries it out only under a sign-in made after the operation was asked for; one sign-in carries out one operation. Refusing needs no new sign-in. A new token is shown there once and does not reach the viewer. An export is still carried out on the command line only. The table `pending_operations` gets two columns for this in the same upgrade of remote authorization 5 to 6.
