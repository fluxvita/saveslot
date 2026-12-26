---
"@fluxvita/saveslot-ui": minor
"@fluxvita/saveslot": minor
---

The instants in an Artifact's blocks, and in the records, history and pending items of the web viewer, are now shown in the time zone of the slot the data is in. Before, a block showed them in the time zone of the reader's device, so the same Artifact read differently on two devices, and a time line could put an entry on another day than the one the data counts it in. When the two time zones are not the same, a line before the content names both. Dates are not converted, as before, and what is not the slot's content (when an item was opened, a deadline, when a source was recorded, the moment of the evaluation) stays in the device's time zone; a deadline then names it.

A value whose text names its time zone (`2026-12-12T11:10:00+01:00[Europe/Paris]`, as the service gives a `zoned_datetime` field) was shown with the hour of the time zone it was written in. It is now converted like any other.

For a page that embeds `@fluxvita/saveslot-ui`: the time zone is the `timezone` of the evaluation it passes. An evaluation without one, from an earlier version of the service, is shown in the device's time zone, as before.
