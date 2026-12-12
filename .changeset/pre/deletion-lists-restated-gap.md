---
"@fluxvita/saveslot-kernel": patch
---

A privacy deletion's confirmation lists a state entity whose gap, after the deletion, is given by a write-back of no value the deletion restates (on a field that decides whether the entity has a value), with its gaps. It was left out when the gap was the same before and after; once the deletion was carried out, replaying the log from empty storage (a restore, an import, `log.reconcile`) stopped at that confirmation with "changes but the deletion does not list it".
