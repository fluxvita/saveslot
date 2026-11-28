---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The CLI writes each warning and notice as a sentence with what it carries, instead of its code and `key=value` fields, and a notice ends with the command that shows more: `saveslot pending list --slot <slot>` for pending items, `saveslot slot show <slot>` for a schema update, `saveslot pending show <item>` for a migration's progress, `saveslot status` for an overdue deletion. A code this CLI does not know is still written as its fields.
