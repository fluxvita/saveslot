---
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot-artifact": minor
"@fluxvita/saveslot": minor
---

A `goals` block of an Artifact can show a value that is to come down to a target, such as a weight or a debt: `polarity_column` takes `down_to` for such a row, and the new optional `start_column` gives the value when the goal was set. The row says how much is left ("0.7 kg to go") or "Reached", and with a start its bar shows how much of the way is done. Before, a weight goal could only be written as `down_good`, which means a ceiling: it showed a full bar and "Over 101%" until the goal was reached. A page that has a goal written that way stays as it is until its query says `down_to`; the page cannot tell which of the two was meant.

What changes on saved pages:

- A ceiling that is passed says by how much ("Over by ¥65"), not as a share of the ceiling ("Over 119%"). With a ceiling of 0 it now says so too; before, it said nothing.
- A row whose progress cannot be computed (no current value, no target, a target of 0) has no bar. It had an empty one, which reads as no progress yet.

For a page that embeds `@fluxvita/saveslot-ui`: upgrade the package before a page uses `down_to`. An older one draws such a row as a share of the target. In the exported type `UiStrings`, `goalOver` takes the amount as text instead of a number of percent, and `goalLeft`, `goalReached` and `percentagePoints` are new.
