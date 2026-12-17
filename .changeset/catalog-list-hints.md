---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`catalog` at the `list` level gives each slot `hints`, worked out when read from its data: `common`, its common values (at most 8, from the latest 1,000 rows of each visible base table: every `enum` field, and a `text` field whose values repeat, such as a payee or a place); `latest`, the latest record not after today; and `rows_about`, the order of magnitude of its rows. Nothing is stored and no row version is read. The hints of a page total at most 6,000 characters, and `hints_omitted` counts the slots past that. MCP `slot_list` and `saveslot slot list` show them on a line under each slot; `slot_list`'s description says so.

`lookup` matches words against the values of those counted `text` fields too (`text_value`): a value matches when it appears whole in `about`, and gives a condition as an `enum` value does. A payee or a place the user names now finds the table it is in.
