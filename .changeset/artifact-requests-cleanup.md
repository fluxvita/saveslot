---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": patch
---

Expired Artifact idempotency records are physically deleted: every hour in a tenant that is open, when a tenant is opened and before it is closed. A tenant that is closed keeps them until it is opened again. A clean-up that fails is logged (`artifact_requests_cleanup_failed`) and does not stop the opening, the close or the service.
