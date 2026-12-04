---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-pglite": minor
"@fluxvita/saveslot-store-postgres": minor
---

A storage format upgrade step (`UpgradeStep`) is a function given the step's transaction and the backend it runs on, `{ from, run(tx, ctx) }`, instead of a script of statements. A statement the step sends that controls the transaction is refused when it is sent, rolling the step back (`upgrade_failed`), instead of the step list being refused when a store is opened. The backends' test option `formatUpgrade.steps` takes steps of statements (`SqlUpgradeStep`), made steps by `sqlStep`.
