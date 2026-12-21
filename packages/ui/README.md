# @fluxvita/saveslot-ui

The Artifact components of saveslot. The web viewer renders Artifacts with them, and so can a deployer's console.

- `ArtifactView`: the parameter bar with the data's time and its refresh, then the blocks; `ArtifactBlocks`, the blocks alone.
- `ParamsBar` and `Freshness`, with `paramsShown` and `currentParams` (the parameters shown and their current values).
- `LayoutEditor`: the display part of a Spec only; it emits the `artifact.update` to send.
- `getStrings`, `buildEChartsTheme`, `isParamDecl`.
- Entry points besides the root: `./i18n` (texts and value formatting), `./chart-theme`, `./icons`, `./layout-patch` (the editor's JSON Patch builders), and `./styles.css`.

They take contract data (an Artifact's Spec and its evaluation) as properties and emit events. They do not fetch, hold no credential, have no router, and read or write no storage; the host fetches with its own credentials over `/v1`.

Not published yet: the package is private while it is split out of the viewer.
