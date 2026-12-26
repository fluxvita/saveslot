---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

The `## saveslot` section and the skill, after connecting: two hosts whose instruction files link to one file now see its section as SaveSlot's (the record of what SaveSlot wrote is kept by the file's resolved path); temporary files and skill directories a crashed write left are removed by the next write or install; a new instruction file takes the permissions the umask leaves instead of 0644; a blank line ends a block quote when finding the section's end; an installed package no longer takes `node_modules/skills/saveslot` for its skill; `saveslot doctor` gives the hosts' lines, an older skill among them, before the home is set up; and a relative `CODEX_HOME`, which is ignored, is said where Codex's files are written or removed, and by `doctor`.
