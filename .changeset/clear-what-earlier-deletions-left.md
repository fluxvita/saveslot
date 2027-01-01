---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

Content that deletions carried out by earlier versions left in the log can now be found and cleared: group keys of derived tables (the deleted text itself), and hashes of what a person confirmed, from which something short, such as a number or a date, could be guessed. `saveslot verify` lists where it is, never the content; `saveslot verify --repair` shows the list, asks, and clears it, which cannot be undone. On a server, `saveslot server tenant check-left` counts the tenants that have some and `saveslot server tenant clear-left` clears one. Backups and export files made before still have it. A log that was cleared can still be read by 0.7.2, but a backup from before the clearing can then only be restored with this version or a later one, which clears it again; 0.7.2 and earlier refuse it. In rare histories no version can restore it, so make a new backup right after clearing. Where a restored backup has content that was never cleared, `saveslot server restore` says so and names the command.
