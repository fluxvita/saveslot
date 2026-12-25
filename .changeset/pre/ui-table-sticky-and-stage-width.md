---
"@fluxvita/saveslot-ui": patch
---

Artifact tables now freeze the first column only when the table scrolls horizontally, using opaque `--ss-bg` and `--ss-row-hover` surfaces with a subtle edge divider so scrolled columns never bleed through on desktop or mobile. The stage width (`--ss-stage-max`) also widens responsively to `min(1360px, 92vw)` on desktop viewports while keeping prose blocks within a comfortable reading line width (`76ch`).
