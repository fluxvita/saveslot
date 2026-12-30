---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot-service": patch
---

Server mode: 0.7.1 upgrades the control database's tables (the control plane's, the external login's and the web viewer's), so every server process has to be stopped once for the upgrade. To go back to 0.7.0 without putting a backup back, stop every process and run `saveslot server downgrade` with 0.7.1: it says what would be lost (every link to an Artifact, what is public, the shares nobody has opened yet, and the email addresses), and asks before it does anything.
