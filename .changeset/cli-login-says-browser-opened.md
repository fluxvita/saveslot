---
"@fluxvita/saveslot-cli": patch
---

`saveslot login`: when it has opened a browser, the prompt now says so and asks for the printed address only if no browser opened. It used to say "open this address in a browser" even after opening one, so the same sign-in was often opened a second time, and the two sign-ins in one browser could refuse each other.
