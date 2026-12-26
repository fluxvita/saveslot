---
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot-artifact": minor
"@fluxvita/saveslot": minor
---

In an Artifact's table, a `text` cell that `tone_column` colors is now shown as a tag, with a dot before it, the way an enum value is. It was bold text in that color. So a state the query words with `CASE` ("Overdue") looks like one read from an enum field. This changes saved pages, and pages of others that use `@fluxvita/saveslot-ui`. The same as before: a cell without a tone, an empty cell, a cell of any other type, and the first column when `bar_column` draws a bar behind it. A tag too long for its cell now ends in an ellipsis.

The writing guidance an agent reads (`artifact_blocks`) changes where following it made a page worse: the width of a calendar goes by its number of weeks; the first N rows are asked for with `LIMIT` in the SQL, not with `max_rows`, which marks the block as showing only a part; `tone_column` takes `good`, `warn` and `bad` only, and color is not to be the only sign of a state. New in it: how to put numbers from several sources in one `stats`, and what a funnel counts.
