---
"@fluxvita/saveslot-skills": patch
---

The Health Log skill (`fitness-log`) makes one Artifact page for a goal once the goal has at least two values to compare, from a connected source's history or from what the person said: a trend for one goal or an overview of several, made without asking and given by the link its result returns. With a single value it records it and says the page comes with the next one. It first looks for the Slot's existing pages with `artifact_list` and changes one that covers the goal rather than make another.
