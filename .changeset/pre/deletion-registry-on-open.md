---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
---

Opening a tenant reconciles the deletion registry with the log, in both modes (the control plane's registry in the server mode): an entry a crash left behind the log is corrected, and one the log lacks is added. A registry in a state the log cannot have reached (the storage went back without the restore flow) stops the tenant as `log_behind_deletion_registry`, naming each deletion with the registry's state and the log's; the local service writes them on its `failed` line.
