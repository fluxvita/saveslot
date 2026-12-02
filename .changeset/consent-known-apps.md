---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
---

The authorization page can show apps the deployment knows by their name and icon. A new setting, `SAVESLOT_KNOWN_APPS`, names a JSON file listing apps, each a name, an icon and its hosts. When a request comes from one of those hosts (a client document's address, or the `https` address a self-registered app returns to), the page says "**Cursor** wants access to your saveslot" with the icon, prefills that name for the connection, and no longer says "an app calling itself". Loopback and app-scheme returns are never matched. A file that cannot be read, or an entry out of rule, refuses to start the server. Without the setting the page is unchanged.
