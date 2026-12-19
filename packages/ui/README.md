# @fluxvita/saveslot-ui

The Artifact components of saveslot: the blocks, and (to come) the parameter bar and the layout editor. The web viewer renders Artifacts with them, and so can a deployer's console.

They take contract data (an Artifact's Spec and its evaluation) as properties and emit events. They do not fetch, hold no credential, have no router, and read or write no storage; the host fetches with its own credentials over `/v1`.

Not published yet: the package is private while it is split out of the viewer.
