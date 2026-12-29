---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

After `saveslot verify --repair`, a conflict with a write that saw the row before the repair shows the value put right as the one `take_previous` goes back to. It showed the wrong value of before, though the decision itself wrote the right one.
