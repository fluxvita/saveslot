---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-client": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-ui": patch
---

An Artifact is shared in one dialog of the web viewer, and what is done there takes effect at once: add a person by email address, or let anyone with the link see it; copy the link or reset it; remove a person; see what changed when it is paused, and resume it. Nobody accepts an invitation any more, and nothing has to be confirmed a second time. The page of an Artifact says who can see it, the list marks the public ones, and `/artifacts/{id}#share` opens the dialog.

On the command line, `saveslot artifact share` now opens that dialog instead of making an invitation: an agent can run a command too, so a command gives access to nobody. It takes `--print` in place of `--yes`, and exits with 4 on a server without the web viewer. `saveslot artifact unpublish` is new, `saveslot artifact unshare` takes a share only, and `saveslot artifact share-confirm` is gone. The client has `artifacts.unpublish`.
