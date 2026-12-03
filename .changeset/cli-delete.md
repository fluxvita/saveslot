---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot": minor
---

`saveslot delete --source <s_…>…` deletes source data with the CLI: it shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown; the receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts, and `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking; a handle outdated since its preview exits 3 and writes the new handle. Without a terminal and without `--yes`, and with `--source` and `--yes`, nothing is done (exit 8). Cancelling a deletion and `saveslot delete status` are not in this version. The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
