---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-artifact": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-kernel": patch
---

When an Artifact is refused because one of its queries is, the refusal now says of the query what `sql` says of the same SQL, such as which function is not accepted and why (`sql_message` of a `query_failed` detail), and gives the fix when there is one (`suggestion`). It used to give the kind of refusal and the line only.

The fix given for a function whose result the data does not determine is now that function's own: `||` for `concat`, saying that it takes text only, and none for `random`. Every one of them used to be told to use `saveslot_now()`.
