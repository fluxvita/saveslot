---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

An Artifact whose slot is frozen by a whole slot's deletion or removed while a call is under way is answered as such: a health check or evaluation that read the slot before it went and then failed on it stores `source_removed`, as the freezing or removal wrote, not `broken`, and answers as a call a moment later would (`source_removed` to the user session, `not_found` (`artifact`) to a connection); a connection that sends again a request it made on the Artifact before its slot went gets `not_found` (`artifact`), as every read of it does, not the Artifact back; and a create, update or restore whose slot is frozen or removed after its trial run saves nothing, answered `not_found` (`slot` for a create, `artifact` otherwise), so no revision is added on a frozen slot, while a request sent twice at once still gets one answer; and a connection's delete whose slot goes meanwhile deletes nothing and answers `not_found` (`artifact`), the user session's still deletes.
