---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

Deleting a source now also clears what a write that cites it says besides values. When a write refers to a message recorded earlier and none of its values rest on it (it changes nothing, or its values are pointed at other evidence), its task label, request key or idempotency key, temporary names and, where the message was its evidence, the interval as written used to stay in the log and in exports. The write now records which earlier sources it cites, so a later deletion finds it.

Writes made before this version did not record it: deleting the source does not find them. An export of a slot where such a write changed nothing says `event_format` 5, which 0.6 does not import.

A deletion refused because of a premise (`not_in_this_version`, `kind: "premise"`) now names in `ops` the writes that declared the premises, and in `sources` which of the sources asked for meet one, so the others can be deleted without them. In `sources` of an error, `state` is now optional.
