---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

The service checks sources together when listing pages and showing affected pages. An owner refreshing an unchanged multi-source page can skip its data queries when all results depend only on stored writes. Time-dependent and linked reads still run on every check.
