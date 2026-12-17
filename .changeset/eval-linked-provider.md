---
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-service": minor
---

**An evaluation run can give the local service a provider of linked tables.** `saveslot start --eval-clock <moment> --eval-linked-provider <address> --eval-linked-key-file <file>` (`--foreground` likewise) gives that run a provider named `channels`, so that evals whose fixture has a connected source can list `channel_list` and `channel_tables` and add linked tables. The two options go together and only with `--eval-clock`; the address and the key file are taken as server mode takes `SAVESLOT_LINKED_PROVIDER_URL` and `SAVESLOT_LINKED_PROVIDER_KEY_FILE`, and a service given ones it cannot use does not start (`eval_linked_invalid`, `eval_linked_refused`). Like `--eval-clock`, they are not in `--help`, read no environment variable and no `config.toml`, and the automatic start of `saveslot mcp` never carries them. Local mode has no provider otherwise. `localCallers` takes the providers (`linked`).
