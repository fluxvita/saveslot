---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A slot with a derived table can be exported and imported again after a deletion. Before, once a deletion on a table the derived table reads was carried out, or with it still pending in the default export, an import could be refused (`replay_failed`), or succeed with wrong derived values: a group an entry had only passed through still counted it. The store the export was made from has the right values, and its log is whole; logs written by earlier versions import as they are.

If you imported an export of such a slot with an earlier version, its derived values may be wrong. Export it again from the original store and import that with this version.
