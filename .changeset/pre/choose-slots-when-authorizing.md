---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

The authorization page lets the user choose which slots an app can use: all, including ones created later, which is chosen beforehand, or only the slots ticked. Before, an app connected this way always got every slot, and its range could only be changed afterwards. When an app whose connection covers only some slots authorizes again, the page fills in those slots, so leaving it as it is does not give all; an app that comes with a new client ID is not recognized. If a slot chosen is gone before the app redeems its code, nothing is issued and the app starts again. Connections there are do not change. An authorization under way during the upgrade has to be started again.
