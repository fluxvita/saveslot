---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

Rule R5 (revoking) now says when a record counts as named and confirmed, in the server's `instructions`, in the rules' source in the model's voice and in both user voices, and in the host text `saveslot snippet` prints. A record the user names and asks to remove in the same message is confirmed: the agent revokes it without asking again. A record the agent brought up (listed, or offered to revoke) counts as named only when the user refers to that record itself; a general "confirm" or "OK" to the agent's list does not. When the user's words fit more than one record, the agent asks which first, except when the user points out a duplicate and the records that fit are the same in content: then it revokes one of them without asking. Removing everything or many records at once is still refused. To keep `instructions` within 4,096 characters, R3 no longer repeats the kinds of pending item, which the glossary names, and R6 and the line on unconnected sources are a few words shorter; no combination of scopes, linked tables and slot visibility loses a routing entry or its Live boards line.
