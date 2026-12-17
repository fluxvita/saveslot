---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`saveslot help agent` and `saveslot skill` print their output between a first and an end line (`[saveslot:start] <name> <version>: …` and `[saveslot:end] <name> <version>`), so an agent whose host cut the output to a preview knows it read only part and reads the whole again. The lines are not in `--json` output or in the skill's files. `saveslot skill --out <dir> [--host <host>]` writes the files `skill install` installs, without the manifest, into a directory that does not exist or is empty, for plugin repositories to take in their build.
