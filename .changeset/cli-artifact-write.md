---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
---

The command line changes Artifacts: `saveslot artifact create <slot> <file>`, `artifact update --id <ar_…> --base-rev <token> <file> | --patch <file>`, `artifact restore --id <ar_…> --base-rev <token> --to <revision>` and `artifact delete --id <ar_…> --base-rev <token> [--yes]`. A Spec's file goes as it is written, so the service stores the file's text (the client takes it as a `JsonText`); the output of `artifact get --json` is taken too. `--base-rev` is required and sent as given, never filled in from the Artifact as it is now. Deleting shows the Artifact, its revisions and that the slot's data is not touched, and asks y/N, as `slot remove` does. `slot remove` lists the Artifacts that reference the slot before it asks, and a deletion's preview and receipt list them with what happens to them.
