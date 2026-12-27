---
"@fluxvita/saveslot": patch
---

A privacy deletion on a row changed many times no longer holds up everyone else a server serves. Previewing, confirming or cancelling it, or writing to the row while it is pending, now lets other requests go on about every 20 milliseconds, and in server mode for as long as there are any being worked on, up to half of the time. A deletion on such a row takes up to about twice as long while a server is busy; one on a row with few changes takes as long as before. Before, on a row changed 1,000 times, a request of another tenant waited up to about a second in our measurements, and longer the more changes. What a deletion takes away and gives back is unchanged.
