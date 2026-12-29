---
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot": minor
---

A chart of an Artifact whose horizontal axis is a date or an instant places the values by their real distance, so that a gap in the records can be seen. Before, `line`, `area`, `bar` and `stacked_bar` gave each row the same step, whether a day or a month lay between two of them.

What changes on saved pages, without a change to them:

- Dates that are not evenly spaced are no longer drawn so. Bars over dates are as wide as the smallest distance allows. Where they would be too thin to see, or two rows have the same date, they are evenly spaced as before, and a note below the chart says why. This is judged at the width the chart has, so it can differ between a phone and a wide screen. Bars over instants stay evenly spaced.
- A chart over time runs from the earliest to the latest, also when its query sorts the other way.
- A row without a date is not drawn, and a note says how many there are. When no row has one, the chart shows "No record yet".
- On an axis of instants the ticks are at midnights or whole hours in the slot's time zone, in a `scatter` too.
- A line over time with more than 60 rows shows its highlighted points, and those with no line on either side.
- The name of a reference band (`band`) is above the chart, beside a small swatch of its color, no longer in the chart, where it could cover a value. This is so for every chart, over time or not.
- Where several rows of a line have the same time, hovering lists each of them.

For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `chartUndatedRows` and `chartEvenBars` are new.
