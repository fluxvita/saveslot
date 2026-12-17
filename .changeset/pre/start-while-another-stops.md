---
"@fluxvita/saveslot-daemon": patch
---

`saveslot server start` refused for settings that differ, or for the control database's upgrade, now says that a server still stopping is one of the causes: it holds the server lock until it has exited, after `SAVESLOT_SHUTDOWN_DRAIN` and its closing, so a start meanwhile is refused; wait for it to exit, then start. Before, the error named only a server running and another start at the same moment, though no other server seemed to run.
