---
"@fluxvita/saveslot-ui": minor
---

`@fluxvita/saveslot-ui`, the Artifact components the web viewer renders with, is published, in the fixed group at saveslot's version, so a deployer's console can render Artifacts with the same components. It ships ESM only, with its declarations and `styles.css`; React and react-dom are peer dependencies, and ECharts is a dependency at the exact version the browser tests ran on. Unlike the other packages besides `@fluxvita/saveslot`, it is not internal: its components' properties and events may change with the fixed group's minor versions before 1.0, written in a changeset, and follow semantic versioning from 1.0.
