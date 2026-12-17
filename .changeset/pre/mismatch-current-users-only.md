---
"@fluxvita/saveslot-kernel": patch
---

The item `confirmation_mismatch` gives as it is now (`current`) is read as the pending detail reads it: a connection's `decisions` no longer list a decision only the user may take, and `user_session_only` lists it, as in the detail. It listed `confirm` among a connection's decisions and left out `user_session_only`.
