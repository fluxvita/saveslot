---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-pglite": minor
"@fluxvita/saveslot-store-postgres": minor
---

A storage format upgrade step (`UpgradeStep`) is a function given the step's transaction and the backend it runs on, `{ from, run(tx, ctx) }`, instead of a script of statements. Its transaction (`UpgradeTx`) sends one statement a call, by the extended query protocol; a statement controlling the transaction or the session is refused before it is sent (`refusedStatement`), and a change of transaction is found after each statement; either fails the step (`upgrade_failed`, with no SQLSTATE: `UpgradeStepError`). New exports: `UpgradeTx`, `UpgradeContext`, `UpgradeBackend`, `SqlUpgradeStep`, `sqlStep`, `runUpgradeStep`, `guardedTx`, `refusedStatement`, `UpgradeStepError`; `transactionControl` is removed. The backends' test option `formatUpgrade.steps` takes steps as lists of statements (`SqlUpgradeStep`). In local mode an upgrade failure carries a SQLSTATE only when the database refused the step.
