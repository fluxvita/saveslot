---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`saveslot setup` (both local and `--profile` server mode) now lists target host rule and skill paths on its consent screen and automatically injects the `## saveslot` section into `~/.claude/CLAUDE.md` (Claude Code) and `$CODEX_HOME/AGENTS.md` / `~/.codex/AGENTS.md` (Codex) along with `skills/saveslot/SKILL.md` in the host's skill directories (`~/.claude/skills/saveslot/SKILL.md`, `$CODEX_HOME/skills/saveslot/SKILL.md`, and `~/.agents/skills/saveslot/SKILL.md`). Existing user rules outside `## saveslot` are preserved verbatim via atomic writes, symlinks stay intact, and the proactive read/write trigger wording in `saveslot snippet` and `SKILL.md` instructs agents to check `saveslot_catalog` when the user asks about their own records, and to automatically archive new facts, decisions, progress, or corrections with `saveslot_write` without waiting for human reminders.
