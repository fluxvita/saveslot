# @fluxvita/saveslot-ui

## 0.6.0

### Minor Changes

- 596507a: The theme's custom properties are renamed from `--ss-*` to `--ssui-*`, so a host page's own properties of the old names (a console's `--ss-row` or `--ss-ink`) and the components' no longer override each other. A host that overrides the theme renames its overrides the same way (`--ss-ink` becomes `--ssui-ink`). The types the components' properties take (`ArtifactEvaluation`, `ParamValue`, `ParamDecl`, `ArtifactPatchOp`) are exported from the package's root entry.
- 5c697e1: `@fluxvita/saveslot-ui`, the Artifact components the web viewer renders with, is published, in the fixed group at saveslot's version, so a deployer's console can render Artifacts with the same components. It ships ESM only, with its declarations and `styles.css`; React and react-dom are peer dependencies, and ECharts is a dependency at the exact version the browser tests ran on. Unlike the other packages besides `@fluxvita/saveslot`, it is not internal: its components' properties and events may change with the fixed group's minor versions before 1.0, written in a changeset, and follow semantic versioning from 1.0.

### Patch Changes

- e5462c8: Artifact tables now freeze the first column only when the table scrolls horizontally, using opaque `--ssui-bg` and `--ssui-row-hover` surfaces with a subtle edge divider so scrolled columns never bleed through on desktop or mobile. The stage width (`--ssui-stage-max`) also widens responsively to `min(1360px, 92vw)` on desktop viewports while keeping prose blocks within a comfortable reading line width (`76ch`).
- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [0824d6e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [4a6bd37]
- Updated dependencies [3d896d8]
- Updated dependencies [485a7ba]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8027344]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7af4cf7]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
- Updated dependencies [c74ea3d]
- Updated dependencies [15d3c43]
  - @fluxvita/saveslot-contract@0.6.0
  - @fluxvita/saveslot-artifact@0.6.0

## 0.6.0-rc.0

### Minor Changes

- 5c697e1: `@fluxvita/saveslot-ui`, the Artifact components the web viewer renders with, is published, in the fixed group at saveslot's version, so a deployer's console can render Artifacts with the same components. It ships ESM only, with its declarations and `styles.css`; React and react-dom are peer dependencies, and ECharts is a dependency at the exact version the browser tests ran on. Unlike the other packages besides `@fluxvita/saveslot`, it is not internal: its components' properties and events may change with the fixed group's minor versions before 1.0, written in a changeset, and follow semantic versioning from 1.0.

### Patch Changes

- e5462c8: Artifact tables now freeze the first column only when the table scrolls horizontally, using opaque `--ss-bg` and `--ss-row-hover` surfaces with a subtle edge divider so scrolled columns never bleed through on desktop or mobile. The stage width (`--ss-stage-max`) also widens responsively to `min(1360px, 92vw)` on desktop viewports while keeping prose blocks within a comfortable reading line width (`76ch`).
- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [0824d6e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [4a6bd37]
- Updated dependencies [3d896d8]
- Updated dependencies [485a7ba]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8027344]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7af4cf7]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
- Updated dependencies [c74ea3d]
- Updated dependencies [15d3c43]
  - @fluxvita/saveslot-contract@0.6.0-rc.0
  - @fluxvita/saveslot-artifact@0.6.0-rc.0
