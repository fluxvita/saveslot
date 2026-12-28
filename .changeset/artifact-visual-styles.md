---
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

Artifact pages in the web viewer now include a top-right style selector with four visual presets — Default (unchanged), Montra, Keepsake Stub, and Neo-Brutalist — each paired with light and dark palettes and saved per Artifact in browser storage without modifying the Artifact Spec. The default viewer header actions and style menu also use borderless frosted-glass styling. `@fluxvita/saveslot-ui` exposes the same presets via an optional `artifactStyle` property on `ArtifactView` and `ArtifactBlocks` (defaulting to `"default"`) along with `ARTIFACT_STYLES`, `isArtifactStyle`, `normalizeArtifactStyle`, and `ArtifactStyle`.
