---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot": minor
---

`saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.

`saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.

Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). Cancelling a deletion and `saveslot delete status` are not in this version.

The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
