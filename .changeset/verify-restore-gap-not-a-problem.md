---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot verify` no longer counts the `seq` gap a restore leaves as a problem: the gap is still listed, and the command ends with "no problems found" and exit code 0 when nothing else is wrong. A gap no restore explains is still reported as a broken chain, with exit code 9.
