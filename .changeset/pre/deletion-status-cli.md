---
"@fluxvita/saveslot-cli": minor
---

`saveslot deletion status <pi_…>` shows a deletion's detail: its item as `saveslot pending show` gives it, then one line for each place of its states (the place, its state and since when, when the next state is due, overdue, at the next start, not managed by saveslot, the grants missing). `--json` prints the contract's detail. An ID that is no deletion is not found (exit 4). `saveslot pending show` writes a deletion's states the same way, rather than as JSON.
