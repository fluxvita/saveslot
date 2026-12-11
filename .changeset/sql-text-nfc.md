---
"@fluxvita/saveslot-kernel": patch
---

`sql` puts the text of a statement into Unicode NFC before it runs, string literals (`LIKE` patterns included) and text parameters alike, as stored text and the comparison values of `query` already are. A text given in another form (NFD, as macOS file names are) matched nothing, or too much with `<>`, with no warning. A derived table's rule has its string literals put into NFC when it is compiled; a rule recorded before keeps its text until it is compiled again.
