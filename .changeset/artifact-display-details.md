---
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot": minor
---

Small corrections to how the blocks of an Artifact are shown. Saved pages change without a change to them:

- `calendar`: the first and the last date are written above it, and on a narrow screen a side with more weeks out of sight fades. Where the reader scrolled it stays when the width of the screen changes; it went back to the latest week.
- `insight`: the text folds after 11 lines, not 2, in a block that is not a whole row wide, and after 5 on a phone.
- `stats`: each item has its label, value and foot from top to bottom, whether it has a foot or not, and the values of a row are level. In a block of width `third` the second row starts where the first does.
- `chart` of kind `line` or `area`: when no series has two points with a value, the points are listed with their values and the reference band, under them "Not enough data for a trend". Before, it was an almost empty chart.
- `chart` of kind `area`: the fill is darker, so that it is told from a line chart.

For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `chartTooFew` and `chartBand` are new. The class names `is-plain`, `has-foot` and `ss-kpi-inner` are gone.
