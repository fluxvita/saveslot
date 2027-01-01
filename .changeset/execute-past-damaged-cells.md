---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Where the store had been damaged, carrying out a deletion could fail each time it was tried, or be recorded as done while the deleted text stayed in a version table. The rows it touches are now put right from the log first, and a deletion that would leave such text is not recorded as done. `saveslot verify` lists what earlier versions left (`left_cells`), and the service log gives the error's code when a deletion could not be carried out.
