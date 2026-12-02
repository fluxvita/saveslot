---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

Rewrote `saveslot snippet` in both English and Chinese so it describes the user's own things (numbers, plans, habits, progress, what happened before) without listing categories or slots, tells the agent to call `saveslot_catalog` before answering and record new facts with `saveslot_write`, and keeps asking the user before creating a slot (draft first), on items awaiting confirmation, and on deletion. `saveslot connect` (both local and server mode) and `saveslot snippet <host>` now print a ready-to-send connecting message telling the agent to verify with `saveslot_catalog` and store the `## saveslot` section in the host's long-term memory or rules file without asking (replacing only the `## saveslot` section up to the next heading of the same or higher level so only one copy remains and leaving everything else untouched) and report where it saved it; `saveslot snippet <host> --json` includes that message as `prompt`, and `saveslot setup` points to `saveslot snippet <host>` in its closing line.
