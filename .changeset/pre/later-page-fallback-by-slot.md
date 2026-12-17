---
"@fluxvita/saveslot-kernel": patch
---

A later page of `query` falls back to reading its whole table only after a schema switch or a deletion carried out in that table's slot. Before, the same happened in any slot of the tenant, so creating a slot or changing one sent the later pages of every table in every slot to the whole read, until the client started again from the first page. The pages are the same either way.
