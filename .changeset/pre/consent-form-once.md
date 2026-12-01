---
"@fluxvita/saveslot-server": patch
---

The authorization page and the device code's verification page answer once per click: the first click marks the form sent and shows that the answer is in progress, and a second click while it is on its way sends nothing. After 10 seconds the mark is dropped, so a page left in place by a callback to an app (its own scheme) can be answered again. A form that expired or was already sent shows the page again with a new form and its defaults, instead of an error page that only sends the user back to the app. The browser no longer fills back what was ticked before, so the page always opens with its defaults.
