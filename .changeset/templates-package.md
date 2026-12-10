---
"@fluxvita/saveslot-templates": minor
---

The official Slot templates are published as a package of their own, `@fluxvita/saveslot-templates`, so that every host (a hosted console, Agent plugins, later the CLI) reads one copy of them. Each template is an Agent Skill package under `skills/<id>/`: `SKILL.md`, the table references under `references/table-schemas/`, the recommended data sources and the display text in English and Chinese (`console.json`). `console.json` may name the regions a template is offered in (`regions`, of `global` and `cn`; all of them when absent); the two templates for recording children name `global` alone.

The package also holds the Skill package format and its checks (`checkSkillPackage`), the built-in templates' table definitions (`BUILTIN_TEMPLATES`, also as `@fluxvita/saveslot-templates/schemas`), the catalog entry types and the types a host's own build on (`@fluxvita/saveslot-templates/catalog`, which needs no Node API), and a builder that checks every package and writes the catalog (`skills/index.json`) and the Skill files into a folder the caller names (`buildStatic`, `buildOfficialStatic`; `catalogOf` and `officialCatalog` give the catalog without writing).
