---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

`saveslot verify` and `log.verify` now report the blocks that deletions carried out before 0.5.0 left in awaiting items' entries: a value or a date the deletion should have cleared, still readable and exported. They are listed by position and item, never by content, in two kinds:
- **to clear**: the original the entry copied was cleared. The deletion that cleared it is named. This release cannot tell the entries that will not be clearable, so the count is an upper bound on what a later release clears.
- **inconsistent**: the log cannot tell. Reported only, never cleared.

They are not problems: `verify`'s exit code does not change. In local mode `saveslot doctor` reminds you of how many there are. The service works the count out in the background after it starts and after due deletions run, and skips this check until it is done. In server mode, `log.verify` gives the list per tenant.

Nothing is cleared in this release. Exports made before a deletion was carried out still hold what it deleted; discard them.
