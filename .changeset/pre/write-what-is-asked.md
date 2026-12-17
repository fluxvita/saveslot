---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

An agent does what the user clearly asks for and tells them afterwards. Asked for a slot, or to keep records of a kind of thing no slot fits (an empty slot, one from a template or one the agent drafts), it creates the slot and then says what it created: the slot, its tables and its fields with their units, so the user can ask for changes. When the user states something to record and no table fits, it adds the table in the same turn and records it there. A structural change the user asks for that loses no data, such as a rename, it submits and confirms itself, then says so. It asks first only for a change of its own, for dropping a table that has records (saying which table and how many records it has, which then no longer appear in current reads), and when the user asks to see a plan first; a remark, a question or a supposition creates no slot and no table. A source the user has connected that fits a slot goes in at once, in a draft that only adds linked tables (it holds no data, and dropping it loses none), and the user is told afterwards what was added.

R2 and R3 of the server's `instructions`, the `Precondition:` of `slot_create` and `slot_change`, the line for a user with no slots, the receipt and the detail of a schema change that waits, the help of `saveslot slot create` and `saveslot slot change`, the `## saveslot` host text and saveslot's skill say so.
