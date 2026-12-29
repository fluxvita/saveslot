---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot": minor
---

In server mode, an Artifact can be shared in the web viewer. Its menu has "Sharing": what the other account would see, the invitations and the shares, each with what can be done about it. Inviting, confirming and resuming are asked for there and confirmed outside the page. A line above the Artifact says when a share is paused, was ended by a restore, or waits for you, and the dialog that deletes the Artifact says with how many accounts it is shared.

"Shared with me", from the list of Artifacts, shows what others share with you. It checks every five minutes while it is in front, and takes away at once what you can no longer see.

`shared.evaluate` also gives `from`, the name the person who shares gave themselves. The web components take the evaluation of a shared Artifact as well as your own.
