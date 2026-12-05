---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
---

A deletion's receipt gives each place's state (`states`), as things stand when it is given (a receipt sent again too): the store `logically_deleted` from the confirmation, `due` its expiry and `overdue` once past it and not carried out, then `physically_deleted` from its tombstone; the backups `retained` from the confirmation, `managed: false` and no `due`, as saveslot does not know the backups' retention; the residue only while there is residue to clean up, or from the confirmation where the deployment cannot clean up in place. A cancelled deletion lists no place. In local mode the preview and the receipt carry `local_deferred`, and the store's state `deferred_to_next_start`: if the service is not running when the deletion falls due, the erasure is carried out at the next start. `previewDeletion`, `repreviewDeletion` and `confirmDeletion` take `local`, which the service passes for the local mode's tenant (`ServedTenant.local`).
