---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The preview of a deletion, and its receipt, now name the values that are not deleted themselves but will be read on fewer days after it, or on none: which values, on which days, and why. This happens when a value was written without an end and now ends earlier, when a field the row needs has no value there any more, when another write or a revoke now reaches those days, or when an undo that waited takes effect with the deletion. The command line, the text given to agents and the confirmation in the web viewer all show it before you confirm. Where a row is kept and some of its fields are left without any value, the preview now says which fields.
