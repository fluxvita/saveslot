---
"@fluxvita/saveslot-kernel": patch
---

A privacy deletion no longer leaves a deleted value as the key of an empty group of a derived table. It could happen when two deletions waited at once and the first was cancelled, and when the group's key had been registered again since, by a change of the derived rule or a row written while a deletion waited. The value also stayed until every deletion that overlapped was carried out; now the first one that has to clears it. Keys an earlier version left are cleared by `saveslot verify --repair`.
