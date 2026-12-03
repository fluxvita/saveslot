---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
---

The event format knows each event type's format versions (`FORMAT_VERSIONS`): every type at 1, and `slot.policy_set` also at 2, a change of a slot's policy as a head event by a user. A `v` not listed for its type is refused where the event is parsed, so apply stops on it. The kernel's `policySet` changes a slot's `auto_apply` (the whole set after the change; the other policy keys cannot be changed), not retroactively: an open `schema_change` item stays pending, and drafts submitted after it are judged by the new policy. The same set as now records nothing. It is not reachable over HTTP or the command line yet.
