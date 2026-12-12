---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

The rows `saveslot_query` reads and the rows of `saveslot_history`'s `as_of` put one untrusted boundary around each row's values instead of one around each string: the cells are written as JSON, as in `saveslot_sql`'s table (strings quoted, `null`, numbers and `true` / `false` as they are, a quantity as `"5 km"`), so a bar or a line end in a value cannot make a cell or a row, and an empty value and the string `"—"` are told apart. The row's ID, `ver`, a state table's interval and saveslot's flags stay outside the boundary; an untrusted fragment of a flag (a proposed value, the name after `last changed by`) has a boundary of its own beside the row's; a value shown in part has its note after the row's closing tag, naming the column. Boundary numbers are 64-bit (16 hex digits), still one per result. The CLI's piped output follows the same rules for `saveslot query` and `saveslot history --as-of`, with a line naming the columns; its terminal output is unchanged.
