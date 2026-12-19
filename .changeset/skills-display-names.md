---
"@fluxvita/saveslot-skills": minor
---

The official skills write display names. Every table reference, and each of its fields, carries a display name (`label`) in Chinese and English, and so do the built-in tables `tablesOf` gives; a host's skill page lists a skill's tables by them. Where a skill guides writing or changing tables, it says what a display name is and is not (a name for people; requests use `name`, and a word the person uses goes in `aliases`), its limits, that changing a table hands `label` back as `slot_definition` gave it, and how to fix a `label_invalid` refusal, as the built-in guide `slot-document` does. saveslot 0.5 refuses `label`, so this starts the 0.3 line, which goes with saveslot 0.6.
