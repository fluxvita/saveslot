---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-skills": patch
---

`saveslot skill install <host> --skill <id>` installs one of the official skills into the host's skill directory, and `saveslot skill uninstall <host> --skill <id>` removes it. The CLI bundles none: it reads the skill from the service through `skills`, its `SKILL.md` and list of files first, then each other file, and checks every path stays inside the skill's directory before writing anything. The directory is named after the id, beside saveslot's own skill, and is installed, replaced and removed as that one is: shown and agreed first, with a manifest, and only when unedited. A hidden or unknown id is `not_found` and writes nothing. The skills package's README says the CLI reads the skills from the service.
