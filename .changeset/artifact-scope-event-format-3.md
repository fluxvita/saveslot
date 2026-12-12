---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
---

Event format version 3, for connections with the scope `saveslot.artifact`. Its registration is written at `v` = 2 and a change of its range at `v` = 3, so a kernel that does not know the scope stops on the version instead of taking the event as invalid. A connection without the scope is written as before. An export holding such an event says `event_format` 3, and 0.4 refuses it at the manifest. This version does not issue the scope: issuing a connection with it is refused as an unknown scope, through the service and the command line alike, until the operations it grants are there. A log that holds such events is read, replayed and exported.
