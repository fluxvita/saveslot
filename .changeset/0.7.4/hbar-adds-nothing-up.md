---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-ui": patch
---

A horizontal bar chart (`hbar`) of more than 6 rows no longer adds up the ones it leaves out. It drew them as one more bar, "Other (n)", whose number was their sum, which for an average, a rate or a price is true of nothing. It now draws the 6 largest and says below how many there are.
