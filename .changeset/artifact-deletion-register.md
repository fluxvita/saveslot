---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

The Artifact deletion register: Artifacts deleted after a backup are not brought back by restoring it. In server mode it is two tables of the control database, which goes to format 5; the step from 4 adds them empty, and upgrading needs every process stopped, as before. In local mode it is `control/artifact-register.json`, beside the anchor and backed up with it. A file the service cannot read is refused, never rebuilt, and `saveslot doctor` checks it. When a tenant is opened, the register is reconciled with what the tenant holds, or, after a restore or an import, applied: what it lists is deleted again. `saveslot server restore` lists the Artifacts that came back, by ID and revision. Nothing deletes an Artifact yet.
